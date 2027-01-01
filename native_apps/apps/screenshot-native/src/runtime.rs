use crate::fixed_directories::DirectoryTag;
#[cfg(test)]
use crate::pixels::Background;
use crate::pixels::ImageUpdate;
use crate::save::FolderIntent;
use guyantools_native_screenshot_contract::{
    CaptureMode, Display, SessionRequest, CHANNEL_DISMISS, CHANNEL_MATERIALIZE, CHANNEL_OCR,
    CHANNEL_OCR_STATE, CHANNEL_OPEN, CHANNEL_PIN, CHANNEL_PREPARE, CHANNEL_STATE,
};
use guyantools_native_screenshot_contract::{OcrProvider, OcrResult};
use guyantools_runtime_sdk::{ErrorPayload, MessageType, NativeRuntimeClient};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{mpsc, oneshot};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub session_id: String,
    pub request: SessionRequest,
    pub display: Display,
    #[serde(default)]
    pub ocr_provider: Option<OcrProvider>,
    #[cfg(test)]
    #[serde(skip)]
    pub test_background: Option<Background>,
    #[serde(default)]
    pub save_options: SaveOptions,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOptions {
    pub desktop_directory: Option<String>,
    pub allow_folder_picker: bool,
    #[serde(default)]
    pub allow_fixed_directories: bool,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Appearance {
    pub mode: String,
    #[serde(default)]
    pub surface_mode: String,
    #[serde(default)]
    pub motion_preference: MotionPreference,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MotionPreference {
    #[default]
    Enabled,
    Reduced,
    System,
}

impl MotionPreference {
    pub fn reduced(self) -> bool {
        match self {
            Self::Enabled => false,
            Self::Reduced => true,
            Self::System => system_reduced_motion(),
        }
    }
}

#[cfg(windows)]
fn system_reduced_motion() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SystemParametersInfoW, SPI_GETCLIENTAREAANIMATION,
    };
    let mut enabled: i32 = 1;
    unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            (&mut enabled as *mut i32).cast(),
            0,
        ) != 0
            && enabled == 0
    }
}

#[cfg(not(windows))]
fn system_reduced_motion() -> bool {
    false
}

pub enum Control {
    Prepare,
    Open(Bootstrap),
    #[cfg(windows)]
    RecordStop(guyantools_native_screenshot_contract::RecordingStop),
    Dismiss(String),
    Pin(Value),
    Materialize(Value),
    Ocr(Value),
}
impl Control {
    fn parse(channel: &str, payload: Value) -> Result<Self, String> {
        match channel {
            #[cfg(windows)]
            guyantools_native_screenshot_contract::CHANNEL_RECORD_STOP => {
                serde_json::from_value(payload)
                    .map(Self::RecordStop)
                    .map_err(|e| e.to_string())
            }
            CHANNEL_PREPARE => Ok(Self::Prepare),
            CHANNEL_OPEN => {
                let session: Bootstrap =
                    serde_json::from_value(payload).map_err(|e| e.to_string())?;
                if session.request.mode != CaptureMode::Region || session.session_id.is_empty() {
                    return Err("SCREENSHOT_SESSION_INVALID".into());
                }
                Ok(Self::Open(session))
            }
            CHANNEL_DISMISS => payload["sessionId"]
                .as_str()
                .map(|s| Self::Dismiss(s.into()))
                .ok_or_else(|| "SCREENSHOT_SESSION_INVALID".into()),
            CHANNEL_PIN => Ok(Self::Pin(payload)),
            CHANNEL_MATERIALIZE => Ok(Self::Materialize(payload)),
            CHANNEL_OCR => Ok(Self::Ocr(payload)),
            _ => Err("NATIVE_RUNTIME_CHANNEL_UNSUPPORTED".into()),
        }
    }
}

pub enum Event {
    Control(Control, oneshot::Sender<Result<Value, String>>),
    #[cfg(windows)]
    RecordOpen(
        guyantools_native_screenshot_contract::RecordingOpen,
        oneshot::Sender<Result<Value, String>>,
    ),
    Theme(Appearance),
    Image(String, Result<ImageUpdate, String>),
    OcrResult(String, u64, Result<(OcrResult, Value), String>),
    Reply(String, &'static str, Result<Value, String>),
    MaskDrawn(String, bool),
    FolderPicked(
        String,
        FolderIntent,
        Result<Option<std::path::PathBuf>, String>,
    ),
    DirectoryVerified(String, DirectoryTag, bool),
    Disconnected,
}
pub type Events = mpsc::UnboundedSender<Event>;
pub struct Command {
    pub session_id: String,
    pub channel: &'static str,
    pub payload: Value,
}
pub type Commands = mpsc::UnboundedSender<Command>;

pub fn connect(events: Events) -> std::io::Result<Commands> {
    let (tx, rx) = mpsc::unbounded_channel();
    std::thread::Builder::new()
        .name("screenshot-runtime".into())
        .spawn(move || {
            let result = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|e| e.to_string())
                .and_then(|rt| rt.block_on(serve(rx, events.clone())));
            if let Err(error) = result {
                eprintln!("screenshot runtime: {error}");
            }
            let _ = events.send(Event::Disconnected);
        })?;
    Ok(tx)
}

async fn serve(
    mut commands: mpsc::UnboundedReceiver<Command>,
    events: Events,
) -> Result<(), String> {
    let client = NativeRuntimeClient::connect_from_stdin()
        .await
        .map_err(|e| e.to_string())?;
    // The host pushes only complete snapshots. No polling, pending take request or idle deadline.
    loop {
        tokio::select! {
            incoming = client.recv() => {
                let Some(message) = incoming else { break };
                if message.message_type == MessageType::Event {
                    if message.channel.as_deref() == Some("theme.changed") {
                        if let Ok(appearance) = serde_json::from_value(message.payload.unwrap_or_default()) {
                            let _ = events.send(Event::Theme(appearance));
                        }
                    }
                    continue;
                }
                if message.message_type != MessageType::Request { continue; }
                let Some(id) = message.id else { continue };
                let result = dispatch_control(
                    &events,
                    message.channel.as_deref().unwrap_or_default(),
                    message.payload.unwrap_or_default(),
                ).await;
                client.respond(id, result).await.map_err(|e| e.to_string())?;
            }
            outgoing = commands.recv() => {
                let Some(Command { session_id, channel, mut payload }) = outgoing else { break };
                if channel.starts_with("runtime.screenshot.") {
                    payload["sessionId"] = json!(session_id);
                }
                if channel == CHANNEL_STATE || channel == CHANNEL_OCR_STATE {
                    client.emit(channel, payload, None).await.map_err(|e| e.to_string())?;
                    continue;
                }
                // A file dialog or a slow asset must not starve Esc / host dismissal.
                let client = client.clone();
                let events = events.clone();
                tokio::spawn(async move {
                let reply = client.request(channel, payload).await
                        .map(|m| m.payload.unwrap_or_default())
                        .map_err(|e| e.to_string());
                    let _ = events.send(Event::Reply(session_id, channel, reply));
                });
            }
        }
    }
    Ok(())
}

async fn dispatch_control(
    events: &Events,
    channel: &str,
    payload: Value,
) -> Result<Value, ErrorPayload> {
    let failure = |message: String| ErrorPayload {
        code: "SCREENSHOT_WINDOW_FAILED".into(),
        message,
        retryable: false,
    };
    let (tx, rx) = oneshot::channel();
    let event = match channel {
        #[cfg(windows)]
        guyantools_native_screenshot_contract::CHANNEL_RECORD_OPEN => {
            let open = serde_json::from_value(payload).map_err(|e| failure(e.to_string()))?;
            Event::RecordOpen(open, tx)
        }
        _ => Event::Control(Control::parse(channel, payload).map_err(failure)?, tx),
    };
    events
        .send(event)
        .map_err(|_| failure("UI disconnected".into()))?;
    rx.await
        .map_err(|e| failure(e.to_string()))?
        .map_err(failure)
}
