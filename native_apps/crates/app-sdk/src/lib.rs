//! Poll events on the UI thread. Run blocking host requests on a worker clone.
mod services;
pub use services::*;
pub mod desktop;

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
pub struct MediaTrack {
    pub source_app_id: String,
    pub album: String,
    pub duration_ms: u64,
    pub rate_milli: u32,
    pub media_type: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackState {
    pub title: String,
    pub artist: String,
    pub position_ms: u64,
    pub playing: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub track: Option<MediaTrack>,
}

#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub enum AppEvent {
    DesktopChanged(desktop::Change),
    Theme(String),
    /// Host surface material from the same appearance update as `Theme`.
    SurfaceMode(String),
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
    #[error("log message must contain 1 to 4096 bytes")]
    InvalidLog,
    #[error("invalid service payload: {0}")]
    Payload(#[from] serde_json::Error),
}

#[derive(Clone)]
pub struct GuyanApp {
    host: Option<tokio::sync::mpsc::Sender<Call>>,
    events: Events,
    requests: Requests,
}

/// Commands with a declared result wait for the UI thread, without blocking host service calls.
pub struct CommandRequest {
    pub id: String,
    pub payload: Value,
    reply: tokio::sync::oneshot::Sender<Value>,
}

impl CommandRequest {
    pub fn respond(self, value: Value) {
        let _ = self.reply.send(value);
    }
}

/// Unified plugin-runtime logs. The host scopes entries to this native process.
#[derive(Clone)]
pub struct RuntimeLogger {
    app: GuyanApp,
}

impl RuntimeLogger {
    pub fn info(&self, message: &str) -> Result<(), AppError> {
        self.write("logger.info", message, Value::Null)
    }

    pub fn info_with_meta(&self, message: &str, meta: Value) -> Result<(), AppError> {
        self.write("logger.info", message, meta)
    }

    pub fn error(&self, message: &str) -> Result<(), AppError> {
        self.write("logger.error", message, Value::Null)
    }

    pub fn error_with_meta(&self, message: &str, meta: Value) -> Result<(), AppError> {
        self.write("logger.error", message, meta)
    }

    fn write(&self, channel: &str, message: &str, meta: Value) -> Result<(), AppError> {
        if message.is_empty() || message.len() > 4096 {
            return Err(AppError::InvalidLog);
        }
        self.app
            .request(channel, json!({ "message": message, "meta": meta }))?;
        Ok(())
    }
}

type Requests = Arc<Mutex<VecDeque<CommandRequest>>>;

struct Call {
    channel: String,
    payload: Value,
    reply: Option<mpsc::Sender<Result<Value, AppError>>>,
}

impl GuyanApp {
    pub fn logger(&self) -> RuntimeLogger {
        RuntimeLogger { app: self.clone() }
    }

    /// Explicit, offline preview. Never implicitly fall back to this on handshake failure.
    pub fn preview() -> Self {
        Self {
            host: None,
            events: Events::default(),
            requests: Requests::default(),
        }
    }

    /// Every clone consumes from one shared queue. This never waits for IPC.
    pub fn try_recv(&self) -> Option<AppEvent> {
        self.events.try_lock().ok()?.pop_front()
    }

    /// Poll once the app's state has loaded. Dropping a request rejects the invocation.
    pub fn try_recv_request(&self) -> Option<CommandRequest> {
        let mut queue = self.requests.try_lock().ok()?;
        while let Some(request) = queue.pop_front() {
            if !request.reply.is_closed() {
                return Some(request);
            }
        }
        None
    }

    /// Blocks until the host responds. Use a background thread.
    pub fn request(&self, channel: &str, payload: Value) -> Result<Value, AppError> {
        let (reply, rx) = mpsc::channel();
        self.enqueue(Call {
            channel: channel.to_owned(),
            payload,
            reply: Some(reply),
        })?;
        rx.recv().map_err(|_| AppError::Disconnected)?
    }

    /// Queue an ordered notification without waiting for a host response.
    /// Busy means the event was not queued. Coalesce or retry on the next UI tick.
    pub fn try_emit(&self, channel: &str, payload: Value) -> Result<(), AppError> {
        self.enqueue(Call {
            channel: channel.to_owned(),
            payload,
            reply: None,
        })
    }

    fn enqueue(&self, call: Call) -> Result<(), AppError> {
        let host = self.host.as_ref().ok_or(AppError::Preview)?;
        host.try_send(call).map_err(|e| match e {
            tokio::sync::mpsc::error::TrySendError::Closed(_) => AppError::Disconnected,
            tokio::sync::mpsc::error::TrySendError::Full(_) => AppError::Busy,
        })
    }

    /// Complete the stdin bootstrap and handshake before starting the UI.
    pub fn connect() -> Result<Self, AppError> {
        let (ready, connected) = mpsc::channel();
        let (host, calls) = tokio::sync::mpsc::channel::<Call>(64);
        let events = Events::default();
        let queue = events.clone();
        let requests = Requests::default();
        let pending = requests.clone();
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
                    run(client, calls, &queue, pending).await;
                    queue.lock().unwrap().push_back(AppEvent::Disconnected);
                });
            })
            .map_err(RuntimeSdkError::Io)?;
        connected.recv().map_err(|_| AppError::Disconnected)??;
        Ok(Self {
            host: Some(host),
            events,
            requests,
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

fn publish_theme(events: &Events, payload: Value) -> bool {
    let surface = payload
        .get("surfaceMode")
        .and_then(Value::as_str)
        .filter(|mode| matches!(*mode, "acrylic" | "liquid-glass" | "normal"))
        .map(|mode| AppEvent::SurfaceMode(mode.to_owned()));
    let Some(event) = theme(payload) else {
        return false;
    };
    publish(events, event);
    if let Some(surface) = surface {
        publish(events, surface);
    }
    true
}

// Keep room for the latest state of both streams, even with a stalled UI.
fn publish(events: &Events, event: AppEvent) {
    let mut queue = events.lock().unwrap();
    if queue.len() >= QUEUE_LIMIT {
        if let Some(i) = queue.iter().position(|old| {
            matches!(
                (old, &event),
                (AppEvent::Theme(_), AppEvent::Theme(_))
                    | (AppEvent::SurfaceMode(_), AppEvent::SurfaceMode(_))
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
    requests: Requests,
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
    let mut responses = tokio::task::JoinSet::new();
    let mut want_theme = true;
    let mut want_media = true;
    loop {
        tokio::select! {
            reply = &mut initial_theme, if want_theme => {
                want_theme = false;
                if let Some(payload) = reply.ok().filter(|_| !live_theme).and_then(|m| m.payload) {
                    publish_theme(events, payload);
                }
            }
            reply = &mut initial_media, if want_media => {
                want_media = false;
                if let Some(event) = reply.ok().filter(|_| !live_media).flatten().and_then(playback) {
                    publish(events, event);
                }
            }
            _ = tasks.join_next(), if !tasks.is_empty() => {}
            _ = responses.join_next(), if !responses.is_empty() => {}
            call = calls.recv(), if tasks.len() < 64 => {
                let Some(call) = call else { break; };
                let Some(reply) = call.reply else {
                    // Serialize event writes so repeated UI changes keep their order.
                    if client.emit(&call.channel, call.payload, None).await.is_err() { break; }
                    continue;
                };
                let client = client.clone();
                tasks.spawn(async move {
                    let result = client.request(&call.channel, call.payload).await;
                    let _ = reply.send(result.map(|m| m.payload.unwrap_or_default()).map_err(Into::into));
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
                    if channel == "runtime.command.invoke" && payload["awaitResult"] == true {
                        let request_id = id.unwrap();
                        let Some(command) = payload["commandId"].as_str().filter(|s| !s.trim().is_empty()) else {
                            if client.respond(request_id, Err(error("NATIVE_RUNTIME_INVALID_PAYLOAD", "invalid command", false))).await.is_err() { break; }
                            continue;
                        };
                        let (reply, rx) = tokio::sync::oneshot::channel();
                        if responses.len() >= 32 {
                            if client.respond(request_id, Err(error("NATIVE_RUNTIME_BUSY", "UI queue full", true))).await.is_err() { break; }
                            continue;
                        }
                        {
                            let mut queue = requests.lock().unwrap();
                            queue.retain(|request| !request.reply.is_closed());
                            queue.push_back(CommandRequest { id: command.to_owned(), payload: payload["payload"].clone(), reply });
                        }
                        let client = client.clone();
                        responses.spawn(async move {
                            let result = match tokio::time::timeout(std::time::Duration::from_secs(8), rx).await {
                                Ok(Ok(value)) => Ok(value),
                                _ => Err(error("NATIVE_COMMAND_REJECTED", "no command result", false)),
                            };
                            let _ = client.respond(request_id, result).await;
                        });
                        continue;
                    }
                    let result = accept(events, channel, payload);
                    if client.respond(id.unwrap(), result).await.is_err() { break; }
                } else {
                    let event = match channel {
                        "theme.changed" => {
                            live_theme |= publish_theme(events, payload);
                            None
                        },
                        "media.playback.changed" => playback(payload),
                        "runtime.desktop.changed" => serde_json::from_value(payload).ok().map(AppEvent::DesktopChanged),
                        _ => None,
                    };
                    if let Some(event) = event {
                        match event {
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
    fn notifications_preserve_order_apply_backpressure_and_never_wait_for_replies() {
        let mut app = GuyanApp::preview();
        assert!(matches!(
            app.try_emit("test", Value::Null),
            Err(AppError::Preview)
        ));
        let (tx, mut rx) = tokio::sync::mpsc::channel(2);
        app.host = Some(tx);
        for seq in [1, 2] {
            app.try_emit("test", json!(seq)).unwrap();
        }
        assert!(matches!(
            app.try_emit("test", json!(3)),
            Err(AppError::Busy)
        ));
        for seq in [1, 2] {
            let call = rx.try_recv().unwrap();
            assert_eq!(call.channel, "test");
            assert_eq!(call.payload, seq);
            assert!(call.reply.is_none());
        }
        drop(rx);
        assert!(matches!(
            app.try_emit("test", Value::Null),
            Err(AppError::Disconnected)
        ));
    }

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
    fn appearance_events_keep_theme_compatible_and_publish_material() {
        let app = GuyanApp::preview();
        assert!(publish_theme(
            &app.events,
            json!({"mode":"dark", "surfaceMode":"acrylic"})
        ));
        assert_eq!(app.try_recv(), Some(AppEvent::Theme("dark".into())));
        assert_eq!(
            app.try_recv(),
            Some(AppEvent::SurfaceMode("acrylic".into()))
        );
        assert!(publish_theme(
            &app.events,
            json!({"mode":"light", "surfaceMode":"liquid-glass"})
        ));
        assert_eq!(app.try_recv(), Some(AppEvent::Theme("light".into())));
        assert_eq!(
            app.try_recv(),
            Some(AppEvent::SurfaceMode("liquid-glass".into()))
        );
        assert!(publish_theme(&app.events, json!({"mode":"light"})));
        assert_eq!(app.try_recv(), Some(AppEvent::Theme("light".into())));
        assert_eq!(app.try_recv(), None);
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

    #[test]
    fn logger_rejects_invalid_messages_without_host_access() {
        let logger = GuyanApp::preview().logger();

        assert!(matches!(logger.info(""), Err(AppError::InvalidLog)));
        assert!(matches!(
            logger.error(&"x".repeat(4097)),
            Err(AppError::InvalidLog)
        ));
    }
}
