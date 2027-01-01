use crate::receiver::Issue;
use std::future::{Future, IntoFuture};
use std::pin::Pin;
use std::time::Duration;
use tokio::sync::{mpsc, watch};
use tokio::time::timeout;
use windows::{
    core::{w, Error, IInspectable, Interface, HSTRING},
    Devices::{
        Bluetooth::BluetoothAdapter,
        Enumeration::{DeviceInformation, DeviceInformationUpdate, DeviceWatcher},
        Radios::RadioState,
    },
    Foundation::TypedEventHandler,
    Media::Audio::{
        AudioPlaybackConnection, AudioPlaybackConnectionOpenResultStatus as Status,
        AudioPlaybackConnectionState as State,
    },
    Win32::{
        System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    },
};
use windows_future::IAsyncInfo;

pub struct Apartment;

impl Apartment {
    pub fn init() -> windows::core::Result<Self> {
        // SAFETY: main runs on a single thread and pairs every successful init with uninit.
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}

impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() };
    }
}

pub fn open_settings() -> bool {
    // Only ever open this fixed system page. No URI or command comes from the worker.
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            w!("ms-settings:bluetooth"),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    result.0 as isize > 32
}

struct Pending(Option<IAsyncInfo>);

impl Drop for Pending {
    fn drop(&mut self) {
        if let Some(operation) = self.0.take() {
            let _ = operation.Cancel();
        }
    }
}

// Dropping the Rust future alone would leave its WinRT operation in flight.
async fn wait<T>(
    operation: impl Interface + IntoFuture<Output = windows::core::Result<T>>,
) -> windows::core::Result<T> {
    let mut pending = Pending(Some(operation.cast()?));
    let result = operation.await;
    pending.0 = None;
    result
}

fn problem(error: Error, fallback: Issue) -> Issue {
    match error.code().0 as u32 {
        0x80070005 => Issue::Denied,
        0x80040154 | 0x80004001 => Issue::Unsupported,
        0x800705B4 => Issue::Timeout,
        _ => fallback,
    }
}

// Reading adapter diagnostics is best-effort. Windows may permit the audio selector
// without granting access to the radio itself.
async fn adapter_problem() -> Option<Issue> {
    let adapter = match wait(BluetoothAdapter::GetDefaultAsync().ok()?).await {
        Ok(adapter) => adapter,
        Err(error) if error.code() == Error::empty().code() => return Some(Issue::NoAdapter),
        Err(_) => return None,
    };
    if adapter.IsClassicSupported() == Ok(false) {
        return Some(Issue::NoAdapter);
    }
    let radio = wait(adapter.GetRadioAsync().ok()?).await.ok()?;
    match radio.State().ok()? {
        RadioState::Off | RadioState::Disabled => Some(Issue::RadioOff),
        _ => None,
    }
}

pub async fn sources() -> Result<Vec<(String, String)>, Issue> {
    let selector =
        AudioPlaybackConnection::GetDeviceSelector().map_err(|e| problem(e, Issue::Unsupported))?;
    if let Ok(Some(issue)) = timeout(Duration::from_secs(2), adapter_problem()).await {
        return Err(issue);
    }
    let scan_failed = |e| problem(e, Issue::ScanFailed);
    let operation = DeviceInformation::FindAllAsyncAqsFilter(&selector).map_err(scan_failed)?;
    let devices = wait(operation).await.map_err(scan_failed)?;
    let mut sources = Vec::new();
    for index in 0..devices.Size().map_err(scan_failed)? {
        let device = devices.GetAt(index).map_err(scan_failed)?;
        sources.push((
            device.Id().map_err(scan_failed)?.to_string_lossy(),
            device.Name().unwrap_or_default().to_string_lossy(),
        ));
    }
    Ok(sources)
}

pub enum DeviceChange {
    Added(String),
    Removed(String),
}

pub struct SourceWatcher {
    watcher: DeviceWatcher,
    added: i64,
    removed: Option<i64>,
}

impl SourceWatcher {
    pub fn start(tx: mpsc::Sender<DeviceChange>) -> windows::core::Result<Self> {
        let selector = AudioPlaybackConnection::GetDeviceSelector()?;
        let watcher = DeviceInformation::CreateWatcherAqsFilter(&selector)?;
        let added_tx = tx.clone();
        let added = watcher.Added(&TypedEventHandler::<DeviceWatcher, DeviceInformation>::new(
            move |_, device| {
                let id = device.ok()?.Id()?.to_string_lossy();
                let _ = added_tx.try_send(DeviceChange::Added(id));
                Ok(())
            },
        ))?;
        let mut guard = Self {
            watcher,
            added,
            removed: None,
        };
        guard.removed = Some(guard.watcher.Removed(&TypedEventHandler::<
            DeviceWatcher,
            DeviceInformationUpdate,
        >::new(move |_, device| {
            let id = device.ok()?.Id()?.to_string_lossy();
            let _ = tx.try_send(DeviceChange::Removed(id));
            Ok(())
        }))?);
        guard.watcher.Start()?;
        Ok(guard)
    }
}

impl Drop for SourceWatcher {
    fn drop(&mut self) {
        let _ = self.watcher.RemoveAdded(self.added);
        if let Some(token) = self.removed {
            let _ = self.watcher.RemoveRemoved(token);
        }
        let _ = self.watcher.Stop();
    }
}

fn check_status(status: Status) -> Result<(), Issue> {
    match status {
        Status::Success => Ok(()),
        Status::RequestTimedOut => Err(Issue::Timeout),
        Status::DeniedBySystem => Err(Issue::Denied),
        _ => Err(Issue::OpenFailed),
    }
}

async fn open(link: AudioPlaybackConnection) -> Result<(), Issue> {
    let failed = |e| problem(e, Issue::OpenFailed);
    wait(link.StartAsync().map_err(failed)?)
        .await
        .map_err(failed)?;
    let result = wait(link.OpenAsync().map_err(failed)?)
        .await
        .map_err(failed)?;
    check_status(result.Status().map_err(failed)?)?;
    if link.State().map_err(failed)? != State::Opened {
        return Err(Issue::Disconnected);
    }
    Ok(())
}

type Opening = Pin<Box<dyn Future<Output = Result<(), Issue>>>>;

pub struct Connection {
    link: AudioPlaybackConnection,
    token: Option<i64>,
    changes: watch::Receiver<()>,
    opening: Option<Opening>,
}

impl Connection {
    pub fn new(endpoint: &str) -> Result<Self, Issue> {
        let link = AudioPlaybackConnection::TryCreateFromId(&HSTRING::from(endpoint))
            .map_err(|e| problem(e, Issue::DeviceUnavailable))?;
        let (tx, changes) = watch::channel(());
        let mut connection = Self {
            link,
            changes,
            token: None,
            opening: None,
        };
        let handler =
            TypedEventHandler::<AudioPlaybackConnection, IInspectable>::new(move |_, _| {
                let _ = tx.send(());
                Ok(())
            });
        connection.token = Some(
            connection
                .link
                .StateChanged(&handler)
                .map_err(|e| problem(e, Issue::OpenFailed))?,
        );
        let link = connection.link.clone();
        connection.opening = Some(Box::pin(async move {
            timeout(Duration::from_secs(25), open(link))
                .await
                .unwrap_or(Err(Issue::Timeout))
        }));
        Ok(connection)
    }

    // Keep the pending operation across select! iterations. A refresh or host message
    // must not start the same connection twice or lose a disconnection event.
    pub async fn next(&mut self) -> Result<(), Issue> {
        if let Some(opening) = &mut self.opening {
            let result = opening.await;
            self.opening = None;
            return result;
        }
        while self.changes.changed().await.is_ok() {
            if self.link.State() != Ok(State::Opened) {
                break;
            }
        }
        Err(Issue::Disconnected)
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        if let Some(token) = self.token.take() {
            let _ = self.link.RemoveStateChanged(token);
        }
        self.opening = None;
        let _ = self.link.Close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(flavor = "current_thread")]
    #[ignore = "requires a live Windows Bluetooth adapter, only reads paired audio sources"]
    async fn read_only_discovery() {
        let _apartment = Apartment::init().unwrap();
        let (tx, mut changes) = mpsc::channel(64);
        let _watcher = SourceWatcher::start(tx).unwrap();
        let sources = crate::scan().await.unwrap();
        println!("A2DP source count: {}", sources.len());
        if sources.is_empty() {
            return;
        }
        // Cross-check both API paths without creating a playback connection or logging IDs.
        timeout(Duration::from_secs(5), async {
            while let Some(change) = changes.recv().await {
                if let DeviceChange::Added(id) = change {
                    if sources.iter().any(|(endpoint, _)| endpoint == &id) {
                        return;
                    }
                }
            }
            panic!("device watcher stopped");
        })
        .await
        .expect("no enumerated source was observed by DeviceWatcher");
    }

    #[test]
    fn windows_reports_denial_and_timeout_separately() {
        assert_eq!(check_status(Status::Success), Ok(()));
        assert_eq!(check_status(Status::DeniedBySystem), Err(Issue::Denied));
        assert_eq!(check_status(Status::RequestTimedOut), Err(Issue::Timeout));
        assert_eq!(check_status(Status::UnknownFailure), Err(Issue::OpenFailed));
        assert_eq!(check_status(Status(99)), Err(Issue::OpenFailed));
    }
}
