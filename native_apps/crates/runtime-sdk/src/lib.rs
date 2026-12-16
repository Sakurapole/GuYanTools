//! A single reader routes replies by id. Clones share the same connection and inbound queue.
use guyantools_runtime_protocol::{
    encode, ProtocolError, MAX_CONTROL_MESSAGE_BYTES, PROTOCOL_VERSION,
};
pub use guyantools_runtime_protocol::{ErrorPayload, Message, MessageType};
use serde_json::Value;
use std::{
    collections::HashMap,
    pin::Pin,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    sync::{mpsc, oneshot},
    time::timeout,
};

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRuntimeBootstrap {
    pub version: u32,
    pub plugin_id: String,
    pub generation: u64,
    pub tokens_version: String,
    pub address: String,
    pub session_token: String,
}

#[derive(Debug, thiserror::Error)]
pub enum RuntimeSdkError {
    #[error("bootstrap JSON invalid: {0}")]
    Bootstrap(#[from] serde_json::Error),
    #[error("native runtime protocol: {0}")]
    Protocol(#[from] ProtocolError),
    #[error("native runtime I/O: {0}")]
    Io(#[from] std::io::Error),
    #[error("native runtime handshake rejected")]
    HandshakeRejected,
    #[error("native runtime disconnected")]
    Disconnected,
    #[error("native runtime queue full")]
    Busy,
    #[error("native runtime timeout: {0}")]
    Timeout(String),
    #[error("native runtime cancelled: {0}")]
    Cancelled(String),
    #[error("native runtime response mismatch: expected id {expected_id}, got id {actual_id} ({actual_type})")]
    ResponseMismatch {
        expected_id: String,
        actual_id: String,
        actual_type: String,
    },
    #[error("native runtime request rejected on {channel}: {code}: {message}")]
    RequestRejected {
        channel: String,
        code: String,
        message: String,
    },
    #[error("native runtime bootstrap unsupported")]
    BootstrapUnsupported,
}

const LIMIT: usize = 64;
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30);
type Pending = Arc<Mutex<HashMap<String, oneshot::Sender<Message>>>>;
struct Frame {
    body: String,
    flushed: Option<oneshot::Sender<()>>,
}

struct Connection {
    next: AtomicU64,
    outgoing: mpsc::Sender<Frame>,
    incoming: tokio::sync::Mutex<mpsc::Receiver<Message>>,
    pending: Pending,
    task: tokio::task::AbortHandle,
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[derive(Clone)]
pub struct NativeRuntimeClient {
    connection: Arc<Connection>,
    pub plugin_id: String,
    pub generation: u64,
}

fn message(message_type: MessageType) -> Message {
    Message {
        version: PROTOCOL_VERSION,
        message_type,
        id: None,
        channel: None,
        sequence: None,
        ok: None,
        payload: None,
        error: None,
    }
}

// A dropped request future must release its slot even if the peer never replies.
struct InFlight<'a> {
    client: &'a NativeRuntimeClient,
    id: String,
    channel: &'a str,
}
impl Drop for InFlight<'_> {
    fn drop(&mut self) {
        if self
            .client
            .connection
            .pending
            .lock()
            .unwrap()
            .remove(&self.id)
            .is_some()
        {
            let _ = self.client.enqueue(
                Message {
                    id: Some(self.id.clone()),
                    channel: Some(self.channel.to_owned()),
                    ..message(MessageType::Cancel)
                },
                None,
            );
        }
    }
}

impl NativeRuntimeClient {
    pub async fn connect_from_stdin() -> Result<Self, RuntimeSdkError> {
        let mut bytes = Vec::new();
        tokio::io::stdin()
            .take(MAX_CONTROL_MESSAGE_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .await?;
        if bytes.len() > MAX_CONTROL_MESSAGE_BYTES {
            return Err(ProtocolError::MessageTooLarge.into());
        }
        Self::connect(serde_json::from_slice(&bytes)?).await
    }

    pub async fn connect(bootstrap: NativeRuntimeBootstrap) -> Result<Self, RuntimeSdkError> {
        timeout(Duration::from_secs(10), Self::handshake(bootstrap))
            .await
            .map_err(|_| RuntimeSdkError::Timeout("runtime.handshake".into()))?
    }

    async fn handshake(bootstrap: NativeRuntimeBootstrap) -> Result<Self, RuntimeSdkError> {
        if bootstrap.version != PROTOCOL_VERSION {
            return Err(RuntimeSdkError::BootstrapUnsupported);
        }
        let mut stream = connect_stream(&bootstrap.address).await?;
        let request_id = "handshake-1".to_string();
        write_frame(
            &mut stream,
            &encode(&Message {
                version: PROTOCOL_VERSION,
                message_type: MessageType::Request,
                id: Some(request_id.clone()),
                channel: Some("runtime.handshake".into()),
                sequence: None,
                ok: None,
                payload: Some(serde_json::json!({
                    "pluginId": bootstrap.plugin_id,
                    "generation": bootstrap.generation,
                    "protocolVersion": bootstrap.version,
                    "tokensVersion": bootstrap.tokens_version,
                    "sessionToken": bootstrap.session_token,
                })),
                error: None,
            })?,
        )
        .await?;
        let response = read_message(&mut stream).await?;
        if response.message_type != MessageType::Response
            || response.id.as_deref() != Some(&request_id)
            || response.ok != Some(true)
        {
            return Err(RuntimeSdkError::HandshakeRejected);
        }
        Ok(Self::start(
            stream,
            bootstrap.plugin_id,
            bootstrap.generation,
        ))
    }

    fn start(stream: BoxStream, plugin_id: String, generation: u64) -> Self {
        let (outgoing, mut frames) = mpsc::channel::<Frame>(LIMIT);
        let (inbox, incoming) = mpsc::channel(LIMIT);
        let pending = Pending::default();
        let replies = pending.clone();
        let control = outgoing.clone();
        let task = tokio::spawn(async move {
            let (mut reader, mut writer) = tokio::io::split(stream);
            // Never cancel a partial frame read to send a write. Only tear down both on exit.
            tokio::select! {
                _ = read_loop(&mut reader, &inbox, &control, &replies) => {},
                _ = async {
                    while let Some(frame) = frames.recv().await {
                        if !matches!(timeout(DEFAULT_TIMEOUT, write_frame(&mut writer, &frame.body)).await, Ok(Ok(()))) { break; }
                        if let Some(done) = frame.flushed { let _ = done.send(()); }
                    }
                } => {},
            }
            frames.close();
            replies.lock().unwrap().clear();
        });
        Self {
            plugin_id,
            generation,
            connection: Arc::new(Connection {
                next: AtomicU64::new(1),
                outgoing,
                incoming: tokio::sync::Mutex::new(incoming),
                pending,
                task: task.abort_handle(),
            }),
        }
    }

    /// Receives host requests and events in wire order. None signals disconnection.
    pub async fn recv(&self) -> Option<Message> {
        self.connection.incoming.lock().await.recv().await
    }

    fn enqueue(
        &self,
        msg: Message,
        flushed: Option<oneshot::Sender<()>>,
    ) -> Result<(), RuntimeSdkError> {
        queue(&self.connection.outgoing, &msg, flushed)
    }

    async fn send(&self, msg: Message) -> Result<(), RuntimeSdkError> {
        let (done, rx) = oneshot::channel();
        self.enqueue(msg, Some(done))?;
        timeout(DEFAULT_TIMEOUT, rx)
            .await
            .map_err(|_| RuntimeSdkError::Timeout("write".into()))?
            .map_err(|_| RuntimeSdkError::Disconnected)
    }

    pub async fn respond(
        &self,
        id: String,
        result: Result<Value, ErrorPayload>,
    ) -> Result<(), RuntimeSdkError> {
        self.send(response(id, result)).await
    }

    pub async fn emit(
        &self,
        channel: &str,
        payload: Value,
        sequence: Option<u64>,
    ) -> Result<(), RuntimeSdkError> {
        self.send(Message {
            channel: Some(channel.to_owned()),
            sequence,
            payload: Some(payload),
            ..message(MessageType::Event)
        })
        .await
    }

    pub async fn request(&self, channel: &str, payload: Value) -> Result<Message, RuntimeSdkError> {
        self.request_with_timeout(channel, payload, DEFAULT_TIMEOUT)
            .await
    }

    pub async fn request_with_timeout(
        &self,
        channel: &str,
        payload: Value,
        duration: Duration,
    ) -> Result<Message, RuntimeSdkError> {
        let id = format!(
            "{}:{}",
            self.generation,
            self.connection.next.fetch_add(1, Ordering::Relaxed)
        );
        let (tx, rx) = oneshot::channel();
        let body = encode(&Message {
            id: Some(id.clone()),
            channel: Some(channel.into()),
            payload: Some(payload),
            ..message(MessageType::Request)
        })?;
        {
            let mut pending = self.connection.pending.lock().unwrap();
            if pending.len() >= LIMIT {
                return Err(RuntimeSdkError::Busy);
            }
            self.connection
                .outgoing
                .try_send(Frame {
                    body,
                    flushed: None,
                })
                .map_err(queue_error)?;
            pending.insert(id.clone(), tx);
        }
        let _guard = InFlight {
            client: self,
            id,
            channel,
        };
        let reply = timeout(duration, rx)
            .await
            .map_err(|_| RuntimeSdkError::Timeout(channel.into()))?
            .map_err(|_| RuntimeSdkError::Disconnected)?;
        if reply.message_type == MessageType::Cancel {
            return Err(RuntimeSdkError::Cancelled(channel.into()));
        }
        if reply.ok != Some(true) {
            return Err(RuntimeSdkError::RequestRejected {
                channel: channel.into(),
                code: reply
                    .error
                    .as_ref()
                    .map(|e| e.code.clone())
                    .unwrap_or_default(),
                message: reply.error.map(|e| e.message).unwrap_or_default(),
            });
        }
        Ok(reply)
    }
}

fn queue_error<T>(error: mpsc::error::TrySendError<T>) -> RuntimeSdkError {
    match error {
        mpsc::error::TrySendError::Closed(_) => RuntimeSdkError::Disconnected,
        mpsc::error::TrySendError::Full(_) => RuntimeSdkError::Busy,
    }
}

fn queue(
    tx: &mpsc::Sender<Frame>,
    msg: &Message,
    flushed: Option<oneshot::Sender<()>>,
) -> Result<(), RuntimeSdkError> {
    tx.try_send(Frame {
        body: encode(msg)?,
        flushed,
    })
    .map_err(queue_error)
}

fn response(id: String, result: Result<Value, ErrorPayload>) -> Message {
    let mut reply = Message {
        id: Some(id),
        ok: Some(result.is_ok()),
        ..message(MessageType::Response)
    };
    match result {
        Ok(value) => reply.payload = Some(value),
        Err(error) => reply.error = Some(error),
    }
    reply
}

async fn read_loop(
    reader: &mut (impl AsyncRead + Unpin),
    inbox: &mpsc::Sender<Message>,
    control: &mpsc::Sender<Frame>,
    pending: &Pending,
) -> Result<(), RuntimeSdkError> {
    loop {
        let msg = read_message(reader).await?;
        match msg.message_type {
            MessageType::Response | MessageType::Cancel => {
                if let Some(tx) = pending.lock().unwrap().remove(msg.id.as_deref().unwrap()) {
                    let _ = tx.send(msg);
                }
            }
            MessageType::Ping => queue(
                control,
                &Message {
                    id: msg.id,
                    ..message(MessageType::Pong)
                },
                None,
            )?,
            MessageType::Pong => {}
            // Apply bounded pressure instead of silently discarding state changes. A client
            // that never drains its inbox must not stall pending requests indefinitely.
            MessageType::Event => {
                timeout(Duration::from_secs(1), inbox.send(msg))
                    .await
                    .map_err(|_| RuntimeSdkError::Busy)?
                    .map_err(|_| RuntimeSdkError::Disconnected)?;
            }
            MessageType::Request => {
                if let Err(err) = inbox.try_send(msg) {
                    let msg = err.into_inner();

                    queue(
                        control,
                        &response(
                            msg.id.unwrap(),
                            Err(ErrorPayload {
                                code: "NATIVE_RUNTIME_BUSY".into(),
                                message: "inbound queue full".into(),
                                retryable: true,
                            }),
                        ),
                        None,
                    )?;
                }
            }
        }
    }
}

trait AsyncReadWrite: AsyncRead + AsyncWrite {}
impl<T: AsyncRead + AsyncWrite> AsyncReadWrite for T {}
type BoxStream = Pin<Box<dyn AsyncReadWrite + Send>>;

async fn write_frame(
    stream: &mut (impl AsyncWrite + Unpin),
    body: &str,
) -> Result<(), RuntimeSdkError> {
    stream.write_u32(body.len() as u32).await?;
    stream.write_all(body.as_bytes()).await?;
    stream.flush().await?;
    Ok(())
}

async fn read_message(stream: &mut (impl AsyncRead + Unpin)) -> Result<Message, RuntimeSdkError> {
    let mut header = [0u8; 4];
    stream.read_exact(&mut header).await?;
    let length = u32::from_be_bytes(header) as usize;
    if length > MAX_CONTROL_MESSAGE_BYTES {
        return Err(RuntimeSdkError::Protocol(ProtocolError::MessageTooLarge));
    }
    let mut payload = vec![0u8; length];
    stream.read_exact(&mut payload).await?;
    Ok(guyantools_runtime_protocol::decode(
        std::str::from_utf8(&payload)
            .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid utf8"))?,
    )?)
}

#[cfg(unix)]
async fn connect_stream(address: &str) -> Result<BoxStream, RuntimeSdkError> {
    Ok(Box::pin(tokio::net::UnixStream::connect(address).await?))
}

#[cfg(windows)]
async fn connect_stream(address: &str) -> Result<BoxStream, RuntimeSdkError> {
    use tokio::net::windows::named_pipe::ClientOptions;
    Ok(Box::pin(ClientOptions::new().open(address)?))
}

#[cfg(not(any(unix, windows)))]
async fn connect_stream(_address: &str) -> Result<BoxStream, RuntimeSdkError> {
    Err(RuntimeSdkError::BootstrapUnsupported)
}

#[cfg(test)]
mod tests;
