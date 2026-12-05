use std::pin::Pin;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use guyantools_runtime_protocol::{Message, MessageType, ProtocolError, MAX_CONTROL_MESSAGE_BYTES, PROTOCOL_VERSION};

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

trait AsyncReadWrite: AsyncRead + AsyncWrite {}
impl<T: AsyncRead + AsyncWrite> AsyncReadWrite for T {}
type BoxStream = Pin<Box<dyn AsyncReadWrite + Send>>;

pub struct NativeRuntimeClient {
    stream: BoxStream,
    next_id: u64,
    pub plugin_id: String,
    pub generation: u64,
}

impl NativeRuntimeClient {
    pub async fn connect_from_stdin() -> Result<Self, RuntimeSdkError> {
        let mut bootstrap_json = String::new();
        tokio::io::stdin().read_to_string(&mut bootstrap_json).await?;
        let bootstrap: NativeRuntimeBootstrap = serde_json::from_str(&bootstrap_json)?;
        Self::connect(bootstrap).await
    }

    pub async fn connect(bootstrap: NativeRuntimeBootstrap) -> Result<Self, RuntimeSdkError> {
        if bootstrap.version != PROTOCOL_VERSION {
            return Err(RuntimeSdkError::BootstrapUnsupported);
        }
        let mut stream = connect_stream(&bootstrap.address).await?;
        let request_id = "handshake-1".to_string();
        write_message(&mut stream, &Message {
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
        }).await?;
        let response = read_message(&mut stream).await?;
        if response.message_type != MessageType::Response || response.id.as_deref() != Some(&request_id) || response.ok != Some(true) {
            return Err(RuntimeSdkError::HandshakeRejected);
        }
        Ok(Self {
            stream,
            next_id: 0,
            plugin_id: bootstrap.plugin_id,
            generation: bootstrap.generation,
        })
    }

    pub async fn emit(&mut self, channel: &str, payload: serde_json::Value, sequence: Option<u64>) -> Result<(), RuntimeSdkError> {
        write_message(&mut self.stream, &Message {
            version: PROTOCOL_VERSION,
            message_type: MessageType::Event,
            id: None,
            channel: Some(channel.to_string()),
            sequence,
            ok: None,
            payload: Some(payload),
            error: None,
        }).await?;
        Ok(())
    }

    pub async fn request(&mut self, channel: &str, payload: serde_json::Value) -> Result<Message, RuntimeSdkError> {
        self.next_id += 1;
        let id = format!("{}:{}", self.generation, self.next_id);
        write_message(&mut self.stream, &Message {
            version: PROTOCOL_VERSION,
            message_type: MessageType::Request,
            id: Some(id.clone()),
            channel: Some(channel.to_string()),
            sequence: None,
            ok: None,
            payload: Some(payload),
            error: None,
        }).await?;
        let response = loop {
            let response = read_message(&mut self.stream).await?;
            if response.message_type == MessageType::Event {
                continue;
            }
            break response;
        };
        if response.id.as_deref() != Some(&id) || response.message_type != MessageType::Response {
            return Err(RuntimeSdkError::ResponseMismatch {
                expected_id: id,
                actual_id: response.id.unwrap_or_default(),
                actual_type: format!("{:?}", response.message_type),
            });
        }
        if response.ok != Some(true) {
            return Err(RuntimeSdkError::RequestRejected {
                channel: channel.to_string(),
                code: response
                    .error
                    .as_ref()
                    .map(|error| error.code.clone())
                    .unwrap_or_default(),
                message: response
                    .error
                    .as_ref()
                    .map(|error| error.message.clone())
                    .unwrap_or_default(),
            });
        }
        Ok(response)
    }
}

async fn write_message(stream: &mut BoxStream, message: &Message) -> Result<(), RuntimeSdkError> {
    let payload = guyantools_runtime_protocol::encode(message)?;
    let bytes = payload.as_bytes();
    let length = u32::try_from(bytes.len()).map_err(|_| RuntimeSdkError::Protocol(ProtocolError::MessageTooLarge))?;
    if bytes.len() > MAX_CONTROL_MESSAGE_BYTES { return Err(RuntimeSdkError::Protocol(ProtocolError::MessageTooLarge)); }
    stream.write_all(&length.to_be_bytes()).await?;
    stream.write_all(bytes).await?;
    stream.flush().await?;
    Ok(())
}

async fn read_message(stream: &mut BoxStream) -> Result<Message, RuntimeSdkError> {
    let mut header = [0u8; 4];
    stream.read_exact(&mut header).await?;
    let length = u32::from_be_bytes(header) as usize;
    if length > MAX_CONTROL_MESSAGE_BYTES { return Err(RuntimeSdkError::Protocol(ProtocolError::MessageTooLarge)); }
    let mut payload = vec![0u8; length];
    stream.read_exact(&mut payload).await?;
    Ok(guyantools_runtime_protocol::decode(std::str::from_utf8(&payload).map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid utf8"))?)?)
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
mod tests {
    use super::*;

    #[test]
    fn ignores_asynchronous_events_before_the_matching_request_response() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let (client_stream, server_stream) = tokio::io::duplex(4096);
            let mut client = NativeRuntimeClient {
                stream: Box::pin(client_stream),
                next_id: 0,
                plugin_id: "guyantools.test".into(),
                generation: 7,
            };
            let server = tokio::spawn(async move {
                let mut stream: BoxStream = Box::pin(server_stream);
                let request = read_message(&mut stream).await.unwrap();
                write_message(
                    &mut stream,
                    &Message {
                        version: PROTOCOL_VERSION,
                        message_type: MessageType::Event,
                        id: None,
                        channel: Some("theme.changed".into()),
                        sequence: None,
                        ok: None,
                        payload: Some(serde_json::json!({"mode": "dark"})),
                        error: None,
                    },
                )
                .await
                .unwrap();
                write_message(
                    &mut stream,
                    &Message {
                        version: PROTOCOL_VERSION,
                        message_type: MessageType::Response,
                        id: request.id,
                        channel: None,
                        sequence: None,
                        ok: Some(true),
                        payload: Some(serde_json::json!({"sessionId": "session-1"})),
                        error: None,
                    },
                )
                .await
                .unwrap();
            });

            let response = client
                .request("runtime.screenshot.session.take", serde_json::json!({}))
                .await
                .unwrap();
            server.await.unwrap();
            assert_eq!(response.payload, Some(serde_json::json!({"sessionId": "session-1"})));
        });
    }

    #[test]
    fn decodes_the_one_time_bootstrap_payload() {
        let value: NativeRuntimeBootstrap = serde_json::from_str(r#"{
          "version":1,"pluginId":"guyantools.test","generation":4,"tokensVersion":"1.0.0",
          "address":"\\\\.\\pipe\\native-test","sessionToken":"short-lived"
        }"#).unwrap();
        assert_eq!(value.plugin_id, "guyantools.test");
        assert_eq!(value.generation, 4);
    }
}
