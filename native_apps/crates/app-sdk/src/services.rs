//! Typed, blocking wrappers for the native host services. Call them on a worker clone.
use crate::{AppError, GuyanApp, PlaybackState};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostContext {
    pub plugin_id: String,
    pub runtime: String,
    pub backend: String,
    #[serde(default)]
    pub permissions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeDescriptor {
    pub mode: String,
    pub tokens_version: String,
    pub token_snapshot_id: Option<String>,
    /// Host window material, omitted by runtimes predating acrylic support.
    pub surface_mode: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum FileKind {
    Text,
    Image,
    Lyrics,
    Folder,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaArtwork {
    pub title: String,
    pub artist: String,
    pub source_app_id: String,
    pub base64: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct SelectedFile {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum HttpMethod {
    Get,
    Post,
    Put,
    Delete,
    Head,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ResponseType {
    Json,
    Text,
    Bytes,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkRequest {
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method: Option<HttpMethod>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response_type: Option<ResponseType>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub follow_redirects: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: Value,
    pub final_url: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum JobStatus {
    Queued,
    Running,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobRecord {
    pub id: String,
    pub plugin_id: String,
    pub parent_job_id: Option<String>,
    pub kind: String,
    pub status: JobStatus,
    pub progress: f64,
    pub current_step: Option<String>,
    pub input: Value,
    pub output: Option<Value>,
    pub error: Option<Value>,
    pub created_at: String,
    pub updated_at: String,
}

impl GuyanApp {
    fn service<T: DeserializeOwned>(&self, channel: &str, payload: Value) -> Result<T, AppError> {
        Ok(serde_json::from_value(self.request(channel, payload)?)?)
    }
    pub fn get_context(&self) -> Result<HostContext, AppError> {
        self.service("runtime.host.get-context", json!({}))
    }
    pub fn get_theme(&self) -> Result<ThemeDescriptor, AppError> {
        self.service("runtime.host.get-theme", json!({}))
    }
    pub fn storage_get<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>, AppError> {
        self.service("storage.get", json!({"key": key}))
    }
    pub fn storage_set(&self, key: &str, value: impl Serialize) -> Result<(), AppError> {
        let value = serde_json::to_value(value)?;
        self.service("storage.set", json!({"key": key, "value":value}))
    }
    pub fn storage_delete(&self, key: &str) -> Result<(), AppError> {
        self.service("storage.delete", json!({"key": key}))
    }
    /// None means the user cancelled the file picker.
    pub fn files_open(&self, kind: FileKind) -> Result<Option<SelectedFile>, AppError> {
        self.service("files.open", json!({"kind":kind}))
    }
    /// Only a suggested name and text cross IPC. The user chooses the destination.
    pub fn files_save(&self, name: &str, text: &str) -> Result<Option<SelectedFile>, AppError> {
        self.service("files.save", json!({"name":name,"text":text}))
    }
    pub fn clipboard_read(&self) -> Result<String, AppError> {
        self.service("clipboard.read", json!({}))
    }
    pub fn clipboard_write(&self, text: &str) -> Result<(), AppError> {
        self.service("clipboard.write", json!({"text":text}))
    }
    pub fn network_fetch(&self, request: &NetworkRequest) -> Result<NetworkResponse, AppError> {
        self.service("network.fetch", serde_json::to_value(request)?)
    }
    pub fn notifications_show(&self, title: &str, message: &str) -> Result<(), AppError> {
        self.service(
            "notifications.show",
            json!({"title":title,"message":message}),
        )
    }
    /// Use the fully qualified manifest id here. Incoming commands use the local id.
    pub fn commands_execute(&self, command_id: &str, payload: Value) -> Result<Value, AppError> {
        self.request(
            "commands.execute",
            json!({"commandId":command_id,"payload":payload}),
        )
    }
    pub fn shortcuts_register(
        &self,
        accelerator: &str,
        command_id: &str,
    ) -> Result<bool, AppError> {
        self.service(
            "shortcuts.register",
            json!({"accelerator":accelerator,"commandId":command_id}),
        )
    }
    pub fn shortcuts_unregister(&self, accelerator: &str) -> Result<bool, AppError> {
        self.service("shortcuts.unregister", json!({"accelerator":accelerator}))
    }
    pub fn jobs_create(
        &self,
        kind: &str,
        input: Value,
        parent_job_id: Option<&str>,
    ) -> Result<JobRecord, AppError> {
        self.job(
            "jobs.create",
            json!({"kind":kind,"input":input,"parentJobId":parent_job_id}),
        )
    }
    pub fn jobs_get(&self, id: &str) -> Result<JobRecord, AppError> {
        self.job("jobs.get", json!({"id":id}))
    }
    pub fn jobs_cancel(&self, id: &str) -> Result<JobRecord, AppError> {
        self.job("jobs.cancel", json!({"id":id}))
    }
    fn job(&self, channel: &str, payload: Value) -> Result<JobRecord, AppError> {
        let mut record = self.request(channel, payload)?;
        // JobService may forward the N-API record with JSON-encoded columns.
        for (field, column) in [
            ("input", "inputJson"),
            ("output", "outputJson"),
            ("error", "errorJson"),
        ] {
            if record.get(field).is_none() {
                if let Some(encoded) = record.get(column).and_then(Value::as_str) {
                    record[field] = serde_json::from_str(encoded)?;
                }
            }
        }
        Ok(serde_json::from_value(record)?)
    }
    /// None means there is no active system playback session.
    pub fn media_get_state(&self) -> Result<Option<PlaybackState>, AppError> {
        self.service("media.get-state", json!({}))
    }
    /// Bounded thumbnail for the current playback subscription, requested once per track.
    pub fn media_get_artwork(&self) -> Result<Option<MediaArtwork>, AppError> {
        self.service("media.get-artwork", json!({}))
    }
}
