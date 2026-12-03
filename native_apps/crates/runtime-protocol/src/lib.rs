use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 1;
pub const MAX_CONTROL_MESSAGE_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum MessageType {
    Request,
    Response,
    Event,
    Cancel,
    Ping,
    Pong,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ErrorPayload {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Message {
    pub version: u32,
    #[serde(rename = "type")]
    pub message_type: MessageType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sequence: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ok: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ErrorPayload>,
}

#[derive(Debug, thiserror::Error)]
pub enum ProtocolError {
    #[error("NATIVE_RUNTIME_PROTOCOL_VERSION_UNSUPPORTED")]
    UnsupportedVersion,
    #[error("NATIVE_RUNTIME_MESSAGE_TOO_LARGE")]
    MessageTooLarge,
    #[error("NATIVE_RUNTIME_MESSAGE_INVALID: {0}")]
    Invalid(String),
    #[error("NATIVE_RUNTIME_MESSAGE_JSON_INVALID")]
    Json(#[from] serde_json::Error),
}

pub fn encode(message: &Message) -> Result<String, ProtocolError> {
    validate(message)?;
    let encoded = serde_json::to_string(message)?;
    if encoded.len() > MAX_CONTROL_MESSAGE_BYTES {
        return Err(ProtocolError::MessageTooLarge);
    }
    Ok(encoded)
}

pub fn decode(encoded: &str) -> Result<Message, ProtocolError> {
    if encoded.len() > MAX_CONTROL_MESSAGE_BYTES {
        return Err(ProtocolError::MessageTooLarge);
    }
    let message: Message = serde_json::from_str(encoded)?;
    validate(&message)?;
    Ok(message)
}

pub fn validate(message: &Message) -> Result<(), ProtocolError> {
    if message.version != PROTOCOL_VERSION {
        return Err(ProtocolError::UnsupportedVersion);
    }
    if matches!(message.message_type, MessageType::Request | MessageType::Response | MessageType::Cancel)
        && message.id.as_deref().is_none_or(|id| id.is_empty() || id.len() > 200)
    {
        return Err(ProtocolError::Invalid("request/response/cancel requires id".into()));
    }
    if matches!(message.message_type, MessageType::Request | MessageType::Event | MessageType::Cancel)
        && message.channel.as_deref().is_none_or(|channel| channel.is_empty() || channel.len() > 200)
    {
        return Err(ProtocolError::Invalid("request/event/cancel requires channel".into()));
    }
    if matches!(message.message_type, MessageType::Response) && message.ok.is_none() {
        return Err(ProtocolError::Invalid("response requires ok".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> Message {
        Message {
            version: PROTOCOL_VERSION,
            message_type: MessageType::Request,
            id: Some("request-1".into()),
            channel: Some("runtime.lifecycle.ready".into()),
            sequence: None,
            ok: None,
            payload: Some(serde_json::json!({"generation": 3})),
            error: None,
        }
    }

    #[test]
    fn round_trips_request() {
        let encoded = encode(&request()).unwrap();
        assert_eq!(decode(&encoded).unwrap(), request());
    }

    #[test]
    fn rejects_missing_response_id() {
        let message = Message {
            message_type: MessageType::Response,
            id: None,
            ok: Some(true),
            ..request()
        };
        assert!(matches!(validate(&message), Err(ProtocolError::Invalid(_))));
    }

    #[test]
    fn decodes_shared_cross_language_fixtures() {
        for fixture in [
            include_str!("../fixtures/handshake.json"),
            include_str!("../fixtures/ping.json"),
            include_str!("../fixtures/request.json"),
            include_str!("../fixtures/response.json"),
            include_str!("../fixtures/event.json"),
            include_str!("../fixtures/error.json"),
        ] {
            assert!(decode(fixture).is_ok(), "fixture failed: {fixture}");
        }
    }
}
