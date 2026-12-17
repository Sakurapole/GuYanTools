//! Poll events on the UI thread. Run blocking host requests on a worker clone.
mod services;
pub use services::*;

use guyantools_runtime_sdk::{
    ErrorPayload, Message, MessageType, NativeRuntimeClient, RuntimeSdkError,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::{mpsc, Arc, Mutex};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WindowAction {
    Show,
    Hide,
    Focus,
    Close,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub title: String,
    pub artist: String,
    pub position_ms: u64,
    pub playing: bool,
}

#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub enum AppEvent {
    Theme(String),
    Playback(PlaybackState),
    /// The host reported that the active media session ended.
    PlaybackUnavailable,
    Window(WindowAction),
    Command {
        id: String,
        payload: Value,
    },
    Disconnected,
}

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error(transparent)]
    Runtime(#[from] RuntimeSdkError),
    #[error("host services unavailable in preview")]
    Preview,
    #[error("native runtime disconnected")]
    Disconnected,
    #[error("native runtime queue full")]
    Busy,
    #[error("invalid service payload: {0}")]
    Payload(#[from] serde_json::Error),
}

#[derive(Clone)]
pub struct GuyanApp {
    host: Option<tokio::sync::mpsc::Sender<Call>>,
    events: Events,
}

struct Call {
    channel: String,
    payload: Value,
    reply: mpsc::Sender<Result<Value, AppError>>,
}

impl GuyanApp {
    /// Explicit, offline preview. Never implicitly fall back to this on handshake failure.
    pub fn preview() -> Self {
        Self {
            host: None,
            events: Events::default(),
        }
    }

    /// Every clone consumes from one shared queue. This never waits for IPC.
    pub fn try_recv(&self) -> Option<AppEvent> {
        self.events.try_lock().ok()?.pop_front()
    }

    /// Blocks until the host responds. Use a background thread.
    pub fn request(&self, channel: &str, payload: Value) -> Result<Value, AppError> {
        let host = self.host.as_ref().ok_or(AppError::Preview)?;
        let (reply, rx) = mpsc::channel();
        host.try_send(Call {
            channel: channel.to_owned(),
            payload,
            reply,
        })
        .map_err(|e| match e {
            tokio::sync::mpsc::error::TrySendError::Closed(_) => AppError::Disconnected,
            tokio::sync::mpsc::error::TrySendError::Full(_) => AppError::Busy,
        })?;
        rx.recv().map_err(|_| AppError::Disconnected)?
    }

    /// Complete the stdin bootstrap and handshake before starting the UI.
    pub fn connect() -> Result<Self, AppError> {
        let (ready, connected) = mpsc::channel();
        let (host, calls) = tokio::sync::mpsc::channel::<Call>(64);
        let events = Events::default();
        let queue = events.clone();
        std::thread::Builder::new()
            .name("guyan-runtime".into())
            .spawn(move || {
                let runtime = match tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                {
                    Ok(rt) => rt,
                    Err(err) => {
                        let _ = ready.send(Err(RuntimeSdkError::Io(err)));
                        return;
                    }
                };
                runtime.block_on(async move {
                    let client = match NativeRuntimeClient::connect_from_stdin().await {
                        Ok(client) => client,
                        Err(err) => {
                            let _ = ready.send(Err(err));
                            return;
                        }
                    };
                    if ready.send(Ok(())).is_err() {
                        return;
                    }
                    run(client, calls, &queue).await;
                    queue.lock().unwrap().push_back(AppEvent::Disconnected);
                });
            })
            .map_err(RuntimeSdkError::Io)?;
        connected.recv().map_err(|_| AppError::Disconnected)??;
        Ok(Self {
            host: Some(host),
            events,
        })
    }
}

type Events = Arc<Mutex<VecDeque<AppEvent>>>;
const QUEUE_LIMIT: usize = 128;

fn playback(value: Value) -> Option<AppEvent> {
    if value.is_null() {
        return Some(AppEvent::PlaybackUnavailable);
    }
    serde_json::from_value(value).ok().map(AppEvent::Playback)
}
fn theme(value: Value) -> Option<AppEvent> {
    let mode = value.get("mode")?.as_str()?;
    matches!(mode, "light" | "dark").then(|| AppEvent::Theme(mode.into()))
}

// Keep room for the latest state of both streams, even with a stalled UI.
fn publish(events: &Events, event: AppEvent) {
    let mut queue = events.lock().unwrap();
    if queue.len() >= QUEUE_LIMIT {
        if let Some(i) = queue.iter().position(|old| {
            matches!(
                (old, &event),
                (AppEvent::Theme(_), AppEvent::Theme(_))
                    | (
                        AppEvent::Playback(_) | AppEvent::PlaybackUnavailable,
                        AppEvent::Playback(_) | AppEvent::PlaybackUnavailable
                    )
            )
        }) {
            queue.remove(i);
        }
    }
    queue.push_back(event);
}

fn error(code: &str, message: &str, retryable: bool) -> ErrorPayload {
    ErrorPayload {
        code: code.into(),
        message: message.into(),
        retryable,
    }
}

fn accept(events: &Events, channel: &str, payload: Value) -> Result<Value, ErrorPayload> {
    let invalid = || {
        error(
            "NATIVE_RUNTIME_INVALID_PAYLOAD",
            "invalid request payload",
            false,
        )
    };
    let event = match channel {
        "runtime.window.action" => AppEvent::Window(
            serde_json::from_value(payload["action"].clone()).map_err(|_| invalid())?,
        ),
        "runtime.command.invoke" => {
            let id = payload["commandId"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(invalid)?
                .to_owned();
            AppEvent::Command {
                id,
                payload: payload.get("payload").cloned().unwrap_or_default(),
            }
        }
        _ => {
            return Err(error(
                "NATIVE_RUNTIME_CHANNEL_UNSUPPORTED",
                "unsupported host request",
                false,
            ))
        }
    };
    let mut queue = events.lock().unwrap();
    if queue.len() >= QUEUE_LIMIT {
        return Err(error("NATIVE_RUNTIME_BUSY", "UI queue full", true));
    }
    queue.push_back(event);
    Ok(json!({"accepted": true}))
}

async fn run(
    client: NativeRuntimeClient,
    mut calls: tokio::sync::mpsc::Receiver<Call>,
    events: &Events,
) {
    // Only use a startup snapshot until the first live notification for that stream.
    let initial_theme = client.request("runtime.host.get-theme", json!({}));
    let initial_media = async {
        let context = client
            .request("runtime.host.get-context", json!({}))
            .await?;
        let allowed = context
            .payload
            .as_ref()
            .and_then(|p| p["permissions"].as_array())
            .is_some_and(|permissions| permissions.iter().any(|item| item == "media.preview"));
        if allowed {
            client
                .request("media.get-state", json!({}))
                .await
                .map(|reply| Some(reply.payload.unwrap_or_default()))
        } else {
            Ok(None)
        }
    };
    tokio::pin!(initial_theme, initial_media);
    let mut live_theme = false;
    let mut live_media = false;
    let mut tasks = tokio::task::JoinSet::new();
    let mut want_theme = true;
    let mut want_media = true;
    loop {
        tokio::select! {
            reply = &mut initial_theme, if want_theme => {
                want_theme = false;
                if let Some(event) = reply.ok().filter(|_| !live_theme).and_then(|m| m.payload).and_then(theme) {
                    publish(events, event);
                }
            }
            reply = &mut initial_media, if want_media => {
                want_media = false;
                if let Some(event) = reply.ok().filter(|_| !live_media).flatten().and_then(playback) {
                    publish(events, event);
                }
            }
            _ = tasks.join_next(), if !tasks.is_empty() => {}
            call = calls.recv(), if tasks.len() < 64 => {
                let Some(call) = call else { break; };
                let client = client.clone();
                tasks.spawn(async move {
                    let result = client.request(&call.channel, call.payload).await;
                    let _ = call.reply.send(result.map(|m| m.payload.unwrap_or_default()).map_err(Into::into));
                });
            }
            incoming = client.recv() => {
                let Some(Message {message_type, id, channel, payload, ..}) = incoming else {
                    // EOF can follow a valid reply in the same read. Forward all resolved
                    // replies before dropping the runtime and announcing disconnection.
                    calls.close();
                    while tasks.join_next().await.is_some() {}
                    break;
                };
                let channel = channel.as_deref().unwrap_or_default();
                let payload = payload.unwrap_or_default();
                if message_type == MessageType::Request {
                    let result = accept(events, channel, payload);
                    if client.respond(id.unwrap(), result).await.is_err() { break; }
                } else {
                    let event = match channel {
                        "theme.changed" => theme(payload),
                        "media.playback.changed" => playback(payload),
                        _ => None,
                    };
                    if let Some(event) = event {
                        match event {
                            AppEvent::Theme(_) => live_theme = true,
                            AppEvent::Playback(_) | AppEvent::PlaybackUnavailable => live_media = true,
                            _ => unreachable!(),
                        }
                        publish(events, event);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_is_offline_and_does_not_synthesize_media() {
        let app = GuyanApp::preview();
        assert!(app.try_recv().is_none());
        assert!(matches!(
            app.clone().media_get_state(),
            Err(AppError::Preview)
        ));
        assert!(matches!(
            app.files_open(FileKind::Text),
            Err(AppError::Preview)
        ));
        assert!(app.try_recv().is_none());
    }

    #[test]
    fn reject_invalid_and_unsupported_requests_before_ack() {
        let events = Events::default();
        for (channel, payload) in [
            ("runtime.window.action", json!({"action":"minimize"})),
            ("runtime.command.invoke", json!({"commandId":"  "})),
            ("runtime.command.invoke", Value::Null),
            ("unknown", json!({})),
        ] {
            assert!(!accept(&events, channel, payload).unwrap_err().retryable);
        }
        assert!(events.lock().unwrap().is_empty());
        assert!(playback(json!({"playing":true})).is_none());
        assert!(theme(json!({"mode":"unknown"})).is_none());
    }

    #[test]
    fn backpressure_retains_accepted_commands_and_latest_state() {
        let app = GuyanApp::preview();
        let invoke = |n| {
            accept(
                &app.events,
                "runtime.command.invoke",
                json!({"commandId":"open","payload":n}),
            )
        };
        for n in 0..QUEUE_LIMIT {
            assert_eq!(invoke(n).unwrap(), json!({"accepted":true}));
        }
        assert!(invoke(QUEUE_LIMIT).unwrap_err().retryable);
        for n in 0..256 {
            publish(&app.events, AppEvent::Theme(n.to_string()));
            publish(&app.events, AppEvent::PlaybackUnavailable);
        }
        assert_eq!(app.events.lock().unwrap().len(), QUEUE_LIMIT + 2);
        for n in 0..QUEUE_LIMIT {
            assert_eq!(
                app.try_recv(),
                Some(AppEvent::Command {
                    id: "open".into(),
                    payload: json!(n)
                })
            );
        }
        assert_eq!(app.try_recv(), Some(AppEvent::Theme("255".into())));
        assert_eq!(app.try_recv(), Some(AppEvent::PlaybackUnavailable));
        assert!(invoke(0).is_ok());
    }
}
