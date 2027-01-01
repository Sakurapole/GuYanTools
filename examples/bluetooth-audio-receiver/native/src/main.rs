mod bluetooth;
mod receiver;

use std::time::Duration;

use bluetooth::{Apartment, Connection, DeviceChange, SourceWatcher};
use guyantools_runtime_sdk::{ErrorPayload, MessageType, NativeRuntimeClient};
use receiver::{Issue, Receiver};
use serde_json::Value;
use tokio::time::timeout;

fn invalid(code: &str) -> ErrorPayload {
    ErrorPayload {
        code: code.into(),
        message: code.into(),
        retryable: false,
    }
}

async fn scan() -> Result<Vec<(String, String)>, Issue> {
    timeout(Duration::from_secs(8), bluetooth::sources())
        .await
        .unwrap_or(Err(Issue::ScanTimeout))
}

fn invoke(
    receiver: &mut Receiver<Connection>,
    channel: &str,
    payload: Option<Value>,
) -> Result<Value, ErrorPayload> {
    match channel {
        "native-core:receiver.connect" => {
            let id = payload
                .as_ref()
                .and_then(|p| p["deviceId"].as_str())
                .ok_or_else(|| invalid("RECEIVER_DEVICE_REQUIRED"))?;
            receiver.connect(id, Connection::new).map_err(invalid)?;
        }
        "native-core:receiver.disconnect" => {
            let id = payload
                .as_ref()
                .and_then(|p| p["sessionId"].as_str())
                .ok_or_else(|| invalid("RECEIVER_SESSION_REQUIRED"))?;
            receiver.disconnect(id).map_err(invalid)?;
        }
        "native-core:receiver.settings" => {
            return bluetooth::open_settings()
                .then_some(Value::Null)
                .ok_or_else(|| invalid("RECEIVER_SETTINGS_FAILED"));
        }
        _ => return Err(invalid("RECEIVER_METHOD_UNKNOWN")),
    }
    Ok(receiver.snapshot())
}

// Run all WinRT operations and cleanup on the same MTA-initialized thread.
#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let client = NativeRuntimeClient::connect_from_stdin().await?;
    let _apartment = Apartment::init()?;
    let mut receiver = Receiver::<Connection>::new(client.generation);
    // A watcher is optional: explicit refresh still works on drivers that refuse it.
    let (tx, mut changes) = tokio::sync::mpsc::channel(64);
    let _watcher = SourceWatcher::start(tx).ok();
    let mut rescan = false;
    // Poll discovery separately so a slow driver cannot block disconnect or host shutdown.
    let mut discovery = std::pin::pin!(scan());
    let mut waiting = Vec::new();
    loop {
        tokio::select! {
            message = client.recv() => {
                let Some(message) = message else { break };
                if message.message_type != MessageType::Request { continue; }
                let Some(id) = message.id else { continue };
                let channel = message.channel.as_deref().unwrap_or_default();
                if channel == "native-core:receiver.refresh" {
                    if waiting.len() < 16 {
                        waiting.push(id);
                    } else {
                        client.respond(id, Err(invalid("RECEIVER_BUSY"))).await?;
                    }
                    continue;
                }
                let revision = receiver.revision();
                let result = invoke(&mut receiver, channel, message.payload);
                client.respond(id, result).await?;
                if receiver.revision() == revision { continue; }
            }
            Some(change) = changes.recv(), if !rescan && waiting.is_empty() => {
                match change {
                    DeviceChange::Added(id) => {
                        // Added also fires once for each device present at startup.
                        rescan = !receiver.listed(&id);
                        continue;
                    }
                    DeviceChange::Removed(id) => {
                        if !receiver.removed(&id) { continue; }
                    }
                }
            }
            result = &mut discovery, if rescan || !waiting.is_empty() => {
                discovery.set(scan());
                rescan = false;
                receiver.refresh(result);
                for id in waiting.drain(..) {
                    client.respond(id, Ok(receiver.snapshot())).await?;
                }
            }
            update = async { receiver.link_mut().unwrap().next().await }, if receiver.active() => {
                receiver.update(update);
            }
        }
        client
            .emit(
                "receiver.changed",
                receiver.snapshot(),
                Some(receiver.revision()),
            )
            .await?;
    }
    Ok(())
}
