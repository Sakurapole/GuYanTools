use super::{engine::EventSink, AudioEngineEvent, AudioErrorCode, AudioResult, MediaAction};
use base64::Engine;
use serde::Deserialize;
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};
use std::{
    io::Write,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

const INVALID: AudioErrorCode = AudioErrorCode::InvalidArgument;
const LOST: AudioErrorCode = AudioErrorCode::PlaybackOutputLost;

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum PlaybackState {
    Playing,
    Paused,
    Stopped,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MediaUpdate {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration_sec: Option<f64>,
    pub position_sec: Option<f64>,
    pub state: PlaybackState,
    pub cover_data_url: Option<String>,
}

impl MediaUpdate {
    pub fn validate(&self) -> AudioResult<()> {
        for seconds in [self.duration_sec, self.position_sec].into_iter().flatten() {
            if !(0. ..=31536000.).contains(&seconds) {
                return Err(INVALID);
            }
        }
        if let Some(data) = &self.cover_data_url {
            if data.len() > 4 * 1024 * 1024
                || !(data.starts_with("data:image/png;base64,")
                    || data.starts_with("data:image/jpeg;base64,"))
            {
                return Err(INVALID);
            }
        }
        Ok(())
    }
}

struct Cover {
    url: String,
    _file: tempfile::TempPath,
}

impl Cover {
    fn new(data: &str) -> AudioResult<Self> {
        let (prefix, encoded) = data.split_once(',').ok_or(INVALID)?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(|_| INVALID)?;
        let suffix = match prefix {
            "data:image/png;base64" if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => ".png",
            "data:image/jpeg;base64" if bytes.starts_with(&[0xff, 0xd8, 0xff]) => ".jpg",
            _ => return Err(INVALID),
        };
        // Souvlaki's Windows backend consumes a local file. Only a generated
        // temporary path is passed to the platform, never a caller-supplied path.
        let mut file = tempfile::NamedTempFile::with_suffix(suffix).map_err(|_| LOST)?;
        file.write_all(&bytes).map_err(|_| LOST)?;
        let file = file.into_temp_path();
        let path = file.to_str().ok_or(LOST)?;
        #[cfg(windows)]
        let url = format!("file://{path}");
        #[cfg(not(windows))]
        let url = format!("file://{}", path.replace(' ', "%20"));
        Ok(Self { url, _file: file })
    }
}

fn media_event(input: MediaControlEvent, playing: bool) -> Option<AudioEngineEvent> {
    use MediaControlEvent::*;
    let mut position_sec = None;
    let mut offset_sec = None;
    let action = match input {
        Play => MediaAction::Play,
        Pause => MediaAction::Pause,
        Toggle if playing => MediaAction::Pause,
        Toggle => MediaAction::Play,
        Stop => MediaAction::Stop,
        Next => MediaAction::Next,
        Previous => MediaAction::Previous,
        SetPosition(position) => {
            position_sec = Some(position.0.as_secs_f64());
            MediaAction::Seek
        }
        Seek(direction) | SeekBy(direction, _) => {
            let seconds = match input {
                SeekBy(_, delta) => delta.as_secs_f64(),
                _ => 10.,
            };
            offset_sec = Some(if direction == SeekDirection::Forward {
                seconds
            } else {
                -seconds
            });
            MediaAction::Seek
        }
        _ => return None,
    };
    Some(AudioEngineEvent::Smtc {
        action,
        position_sec,
        offset_sec,
    })
}

#[cfg(windows)]
struct Window(windows_sys::Win32::Foundation::HWND);

#[cfg(windows)]
impl Window {
    fn new() -> AudioResult<Self> {
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        // The control thread owns this hidden window for the lifetime of SMTC.
        let hwnd = unsafe {
            CreateWindowExW(
                0,
                windows_sys::w!("STATIC"),
                std::ptr::null(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            )
        };
        if hwnd.is_null() {
            return Err(LOST);
        }
        Ok(Self(hwnd))
    }
}

#[cfg(windows)]
impl Drop for Window {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::UI::WindowsAndMessaging::DestroyWindow(self.0);
        }
    }
}

pub(super) struct SmtcBridge {
    events: EventSink,
    controls: Option<MediaControls>,
    #[cfg(windows)]
    window: Option<Window>,
    playing: Arc<AtomicBool>,
    cover: Option<Cover>,
    last: Option<MediaUpdate>,
}

impl SmtcBridge {
    pub fn new(events: EventSink) -> Self {
        Self {
            events,
            controls: None,
            #[cfg(windows)]
            window: None,
            playing: Default::default(),
            cover: None,
            last: None,
        }
    }

    fn connect(&mut self) -> AudioResult<()> {
        #[cfg(windows)]
        let window = Window::new()?;
        let mut controls = MediaControls::new(PlatformConfig {
            display_name: "GuYanTools",
            dbus_name: "guyantools",
            #[cfg(windows)]
            hwnd: Some(window.0),
            #[cfg(not(windows))]
            hwnd: None,
        })
        .map_err(|_| LOST)?;
        let events = self.events.clone();
        let playing = self.playing.clone();
        controls
            .attach(move |input| {
                if let Some(event) = media_event(input, playing.load(Ordering::Acquire)) {
                    events(event);
                }
            })
            .map_err(|_| LOST)?;
        self.controls = Some(controls);
        #[cfg(windows)]
        {
            self.window = Some(window);
        }
        Ok(())
    }

    pub fn update(&mut self, update: MediaUpdate) -> AudioResult<()> {
        let changed = self.last.as_ref().is_none_or(|last| {
            last.title != update.title
                || last.artist != update.artist
                || last.album != update.album
                || last.duration_sec != update.duration_sec
                || last.cover_data_url != update.cover_data_url
        });
        if self.controls.is_none() {
            self.connect()?;
        }
        let controls = self.controls.as_mut().ok_or(LOST)?;
        if changed {
            let cover = update
                .cover_data_url
                .as_deref()
                .map(Cover::new)
                .transpose()?;
            controls
                .set_metadata(MediaMetadata {
                    title: Some(update.title.as_deref().unwrap_or_default()),
                    artist: Some(update.artist.as_deref().unwrap_or_default()),
                    album: Some(update.album.as_deref().unwrap_or_default()),
                    duration: update.duration_sec.map(Duration::from_secs_f64),
                    cover_url: cover.as_ref().map(|c| c.url.as_str()),
                })
                .map_err(|_| LOST)?;
            self.cover = cover;
        }
        let progress = update
            .position_sec
            .map(|s| MediaPosition(Duration::from_secs_f64(s)));
        let playback = match update.state {
            PlaybackState::Playing => MediaPlayback::Playing { progress },
            PlaybackState::Paused => MediaPlayback::Paused { progress },
            PlaybackState::Stopped => MediaPlayback::Stopped,
        };
        controls.set_playback(playback).map_err(|_| LOST)?;
        self.playing
            .store(update.state == PlaybackState::Playing, Ordering::Release);
        self.last = Some(update);
        Ok(())
    }

    #[cfg(windows)]
    pub fn pump(&self) {
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        if let Some(window) = &self.window {
            let mut msg = MSG::default();
            unsafe {
                while PeekMessageW(&mut msg, window.0, 0, 0, PM_REMOVE) != 0 {
                    DispatchMessageW(&msg);
                }
            }
        }
    }
}

impl Drop for SmtcBridge {
    fn drop(&mut self) {
        if let Some(mut controls) = self.controls.take() {
            let _ = controls.set_playback(MediaPlayback::Stopped);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn media_keys_and_seek_payloads() {
        let event = media_event(
            MediaControlEvent::SeekBy(SeekDirection::Backward, Duration::from_secs(3)),
            true,
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            serde_json::json!({"type":"smtc","action":"seek","offsetSec":-3.})
        );
        let event = media_event(
            MediaControlEvent::SetPosition(MediaPosition(Duration::from_millis(500))),
            false,
        )
        .unwrap();
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            serde_json::json!({"type":"smtc","action":"seek","positionSec":0.5})
        );
    }

    #[test]
    fn reject_external_cover_locations() {
        for data in [
            "https://example.org/cover.png",
            "file:///path",
            "data:image/png;base64,invalid",
        ] {
            assert!(Cover::new(data).is_err());
        }
    }
}
