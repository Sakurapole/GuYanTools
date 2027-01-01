//! The host authenticates this executable. Verify the *whole* Qt distribution
//! (including dynamically loaded libraries) before starting it without a shell.
use guyantools_runtime_sdk::{ErrorPayload, MessageType, NativeRuntimeClient};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
    time::timeout,
};

const MAX_REPLY: u64 = 768 * 1024;
const NETWORK: &str = "runtime.host.network.is-unrestricted";
const ENGINE: &str = "LinkDownloader.exe";

fn error(code: &str, message: &str) -> ErrorPayload {
    ErrorPayload {
        code: code.into(),
        message: message.into(),
        retryable: false,
    }
}

fn invalid() -> ErrorPayload {
    error("INVALID_INPUT", "请检查链接或重新选择操作")
}

fn unavailable() -> ErrorPayload {
    error(
        "LINK_ENGINE_UNAVAILABLE",
        "下载引擎已关闭或没有响应，请重新打开",
    )
}

fn request(method: &str, payload: Value) -> Result<Value, ErrorPayload> {
    if !payload.is_object() {
        return Err(invalid());
    }
    match method {
        "link.submit" => {
            let text = payload["text"].as_str().ok_or_else(invalid)?;
            if text.trim().is_empty() || text.contains('\0') || text.len() > 96 * 1024 {
                return Err(invalid());
            }
        }
        "link.directory" => {
            // Only the host can turn a write grant into this top-level field.
            let path = payload["directory_path"].as_str().ok_or_else(invalid)?;
            if !Path::new(path).is_absolute() || !Path::new(path).is_dir() {
                return Err(invalid());
            }
        }
        "link.state" | "link.open" | "link.result" | "link.task" => (),
        _ => return Err(invalid()),
    }
    Ok(json!({"method":method, "payload":payload}))
}

fn inventory(root: &Path, dir: &Path, files: &mut BTreeMap<String, String>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        let metadata = fs::symlink_metadata(&path)?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if metadata.file_attributes() & 0x400 != 0 {
                return Err(io::ErrorKind::InvalidData.into()); // Reparse point
            }
        }
        if metadata.is_dir() {
            inventory(root, &path, files)?;
        } else if metadata.is_file() {
            let mut hash = Sha256::new();
            io::copy(&mut fs::File::open(&path)?, &mut hash)?;
            let key = path
                .strip_prefix(root)
                .unwrap()
                .to_str()
                .ok_or(io::ErrorKind::InvalidData)?;
            files.insert(key.replace('\\', "/"), format!("{:x}", hash.finalize()));
        } else {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    Ok(())
}

fn verify(root: &Path, expected: &str) -> io::Result<()> {
    let mut files = BTreeMap::new();
    inventory(root, root, &mut files)?;
    let digest = Sha256::digest(serde_json::to_vec(&files)?);
    if !files.contains_key(ENGINE) || format!("{digest:x}") != expected {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(())
}

struct Session {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}

impl Session {
    async fn start() -> Result<Self, ErrorPayload> {
        let root = PathBuf::from("dist/assets/engine");
        let checked = tokio::task::spawn_blocking(move || {
            let root = root.canonicalize()?;
            if !root.starts_with(std::env::current_dir()?.canonicalize()?) {
                return Err(io::ErrorKind::InvalidData.into());
            }
            verify(&root, option_env!("LINK_ENGINE_DIGEST").unwrap_or(""))?;
            Ok::<_, io::Error>(root)
        })
        .await;
        let Ok(Ok(root)) = checked else {
            return Err(error(
                "LINK_ENGINE_INVALID",
                "下载引擎校验失败，请重新安装完整插件",
            ));
        };
        let mut command = Command::new(root.join(ENGINE));
        #[cfg(windows)]
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        let mut child = command
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| unavailable())?;
        let input = child.stdin.take().ok_or_else(unavailable)?;
        let output = BufReader::new(child.stdout.take().ok_or_else(unavailable)?);
        Ok(Self {
            child,
            input,
            output,
        })
    }

    async fn call(&mut self, request: Value) -> io::Result<Value> {
        let mut bytes = serde_json::to_vec(&request)?;
        bytes.push(b'\n');
        self.input.write_all(&bytes).await?;
        self.input.flush().await?;
        let mut reply = Vec::new();
        (&mut self.output)
            .take(MAX_REPLY)
            .read_until(b'\n', &mut reply)
            .await?;
        if reply.last() != Some(&b'\n') {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        Ok(serde_json::from_slice(&reply)?)
    }

    async fn close(mut self) {
        // EOF also occurs when the host terminates the core. The Qt reader
        // invokes upstream's bounded shutdown, including its child job object.
        drop(self.input);
        if timeout(Duration::from_secs(12), self.child.wait())
            .await
            .is_err()
        {
            let _ = self.child.kill().await;
        }
    }
}

async fn dispatch(
    current: &mut Option<Session>,
    method: &str,
    payload: Value,
) -> Result<Value, ErrorPayload> {
    let req = request(method, payload)?;
    if current
        .as_mut()
        .is_some_and(|s| !matches!(s.child.try_wait(), Ok(None)))
    {
        *current = None;
    }
    if current.is_none() {
        if method == "link.state" && req["payload"]["start"] != true {
            return Ok(json!({"running":false}));
        }
        if matches!(method, "link.result" | "link.task") {
            return Err(unavailable());
        }
        *current = Some(Session::start().await?);
    }
    let session = current.as_mut().unwrap();
    match timeout(Duration::from_secs(90), session.call(req)).await {
        Ok(Ok(value)) if value["ok"] == true => Ok(value["data"].clone()),
        Ok(Ok(value)) if value["ok"] == false => Err(error(
            "LINK_ACTION_FAILED",
            value["message"]
                .as_str()
                .unwrap_or("操作失败，请在完整窗口查看"),
        )),
        _ => {
            // Never replay a potentially non-idempotent command on another process.
            current.take().unwrap().close().await;
            Err(unavailable())
        }
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let client = NativeRuntimeClient::connect_from_stdin().await?;
    let mut current = None;
    // Permission changes replace this native core. Do not start the upstream
    // process (even for a state request) until the host confirms the grant.
    let approved = client
        .request(NETWORK, Value::Null)
        .await
        .is_ok_and(|r| r.ok == Some(true) && r.payload == Some(Value::Bool(true)));
    while let Some(message) = client.recv().await {
        if message.message_type != MessageType::Request {
            continue;
        }
        let Some(id) = message.id else { continue };
        let method = message
            .channel
            .as_deref()
            .and_then(|c| c.strip_prefix("native-core:"));
        let result = match method {
            _ if !approved => Err(error(
                "LINK_NETWORK_REQUIRED",
                "请在插件权限中批准「允许所有网络连接」",
            )),
            Some(method) => {
                dispatch(&mut current, method, message.payload.unwrap_or(Value::Null)).await
            }
            None => Err(invalid()),
        };
        let changed = result.is_ok() && method != Some("link.state");
        client.respond(id, result).await?;
        if changed {
            client.emit("link.changed", Value::Null, None).await?;
        }
    }
    if let Some(session) = current {
        session.close().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closed_protocol() {
        assert!(request("link.submit", json!({"text":"分享 https://example.org/a"})).is_ok());
        for text in [" ", "a\0b", &"x".repeat(100_000)] {
            assert!(request("link.submit", json!({"text":text})).is_err());
        }
        assert!(request("link.directory", json!({"directory_path":"../data"})).is_err());
        assert!(request("link.directory", json!({"directoryGrantId":"not-resolved"})).is_err());
        assert!(request("link.shell", json!({})).is_err());
    }

    #[test]
    fn modified_or_extra_code_is_rejected() {
        let dir = std::env::temp_dir().join(format!("gt-link-test-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let exe = dir.join(ENGINE);
        let extra = dir.join("extra.dll");
        fs::write(&exe, b"fake").unwrap();
        let manifest = json!({ENGINE:format!("{:x}",Sha256::digest(b"fake"))});
        let digest = format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&manifest).unwrap())
        );
        assert!(verify(&dir, &digest).is_ok());
        fs::write(&extra, b"extra").unwrap();
        assert!(verify(&dir, &digest).is_err());
        fs::remove_file(extra).unwrap();
        fs::write(&exe, b"changed").unwrap();
        assert!(verify(&dir, &digest).is_err());
        fs::remove_file(exe).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
