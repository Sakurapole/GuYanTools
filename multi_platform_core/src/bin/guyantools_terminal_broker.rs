#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(not(windows))]
fn main() {
    eprintln!("guyantools-terminal-broker is Windows-only");
    std::process::exit(2);
}

#[cfg(windows)]
mod windows_broker {
    use anyhow::{anyhow, Context, Result};
    use portable_pty::{CommandBuilder, NativePtySystem, PtySize, PtySystem};
    use serde::{Deserialize, Serialize};
    use std::io::{Read, Write};
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
    use tokio::net::windows::named_pipe::ClientOptions;
    use tokio::sync::mpsc;

    #[derive(Debug, Deserialize)]
    #[serde(tag = "type")]
    #[serde(rename_all_fields = "camelCase")]
    enum Message {
        #[serde(rename = "hello")]
        Hello { token: String },
        #[serde(rename = "create")]
        Create {
            command: String,
            cwd: Option<String>,
            args: Option<Vec<String>>,
            env: Option<std::collections::HashMap<String, String>>,
            rows: u16,
            cols: u16,
            pixel_width: u16,
            pixel_height: u16,
        },
        #[serde(rename = "write")]
        Write { data: String },
        #[serde(rename = "resize")]
        Resize {
            rows: u16,
            cols: u16,
            pixel_width: u16,
            pixel_height: u16,
        },
        #[serde(rename = "close")]
        Close,
    }

    #[derive(Debug, Serialize)]
    #[serde(tag = "type")]
    #[serde(rename_all_fields = "camelCase")]
    enum Outgoing<'a> {
        #[serde(rename = "data")]
        Data { data: &'a str },
        #[serde(rename = "state")]
        State {
            status: &'a str,
            process_id: Option<u32>,
        },
        #[serde(rename = "exit")]
        Exit {
            exit_code: Option<i32>,
            signal: Option<&'a str>,
        },
        #[serde(rename = "error")]
        Error { message: &'a str },
    }

    fn frame<T: Serialize>(value: &T) -> Result<Vec<u8>> {
        let body = serde_json::to_vec(value)?;
        let len = u32::try_from(body.len()).context("broker frame too large")?;
        let mut output = Vec::with_capacity(4 + body.len());
        output.extend_from_slice(&len.to_le_bytes());
        output.extend_from_slice(&body);
        Ok(output)
    }

    async fn read_message(pipe: &mut (impl AsyncRead + Unpin)) -> Result<Message> {
        let mut length = [0u8; 4];
        pipe.read_exact(&mut length)
            .await
            .context("read broker frame length")?;
        let length = u32::from_le_bytes(length);
        if length > 16 * 1024 * 1024 {
            return Err(anyhow!("broker frame too large"));
        }
        let mut body = vec![0u8; length as usize];
        pipe.read_exact(&mut body)
            .await
            .context("read broker frame")?;
        Ok(serde_json::from_slice(&body).context("decode broker frame")?)
    }

    async fn write_message(
        pipe: &mut (impl AsyncWrite + Unpin),
        value: &impl Serialize,
    ) -> Result<()> {
        pipe.write_all(&frame(value)?)
            .await
            .context("write broker frame")?;
        pipe.flush().await.ok();
        Ok(())
    }

    async fn fail_startup<T>(
        pipe: &mut (impl AsyncWrite + Unpin),
        error: anyhow::Error,
    ) -> Result<T> {
        let message = format!("{error:#}");
        write_message(pipe, &Outgoing::Error { message: &message })
            .await
            .ok();
        Err(error)
    }

    pub fn run(pipe_name: String, expected_token: String) -> Result<()> {
        tokio::runtime::Builder::new_current_thread().enable_all().build()?.block_on(async move {
            let mut pipe = ClientOptions::new().open(&pipe_name).context("connect to terminal broker pipe")?;
            match read_message(&mut pipe).await? {
                Message::Hello { token } if token == expected_token => {}
                _ => return Err(anyhow!("terminal broker token rejected")),
            }
            let create = match read_message(&mut pipe).await? { Message::Create { command, cwd, args, env, rows, cols, pixel_width, pixel_height } => (command, cwd, args, env, rows, cols, pixel_width, pixel_height), _ => return Err(anyhow!("terminal broker create message required")) };
            let pty_system = NativePtySystem::default();
            let pair = match pty_system.openpty(PtySize { rows: create.4, cols: create.5, pixel_width: create.6, pixel_height: create.7 }).context("open elevated pty") {
                Ok(pair) => pair,
                Err(error) => return fail_startup(&mut pipe, error).await,
            };
            let mut command = CommandBuilder::new(&create.0);
            if let Some(args) = create.2 { command.args(args); }
            if let Some(cwd) = create.1 { command.cwd(cwd); }
            if let Some(env) = create.3 { for (key, value) in env { command.env(key, value); } }
            let child = match pair.slave.spawn_command(command).context("spawn elevated shell") {
                Ok(child) => child,
                Err(error) => return fail_startup(&mut pipe, error).await,
            };
            let process_id = child.process_id();
            let killer = Arc::new(Mutex::new(child.clone_killer()));
            let master = Arc::new(Mutex::new(pair.master));
            let mut reader = match master.lock().unwrap().try_clone_reader().context("clone elevated pty reader") {
                Ok(reader) => reader,
                Err(error) => return fail_startup(&mut pipe, error).await,
            };
            let writer = match master.lock().unwrap().take_writer().context("take elevated pty writer") {
                Ok(writer) => Arc::new(Mutex::new(writer)),
                Err(error) => return fail_startup(&mut pipe, error).await,
            };
            let (output_tx, mut output_rx) = mpsc::unbounded_channel::<String>();
            let (mut pipe_reader, mut pipe_writer) = tokio::io::split(pipe);
            let (input_tx, mut input_rx) = mpsc::unbounded_channel::<Result<Message, String>>();
            tokio::spawn(async move { loop { match read_message(&mut pipe_reader).await { Ok(message) => if input_tx.send(Ok(message)).is_err() { break; }, Err(error) => { let _ = input_tx.send(Err(error.to_string())); break; } } } });
            std::thread::spawn(move || { let mut bytes = [0u8; 8192]; loop { match reader.read(&mut bytes) { Ok(0) | Err(_) => break, Ok(size) => { if output_tx.send(String::from_utf8_lossy(&bytes[..size]).into_owned()).is_err() { return; } } } } let _ = output_tx.send(String::new()); });
            write_message(&mut pipe_writer, &Outgoing::State { status: "running", process_id }).await?;
            loop {
                tokio::select! {
                    Some(data) = output_rx.recv() => { if data.is_empty() { break; } write_message(&mut pipe_writer, &Outgoing::Data { data: &data }).await?; }
                    message = input_rx.recv() => {
                        match message.ok_or_else(|| anyhow!("terminal broker pipe closed"))?.map_err(|error| anyhow!(error))? {
                            Message::Write { data } => { writer.lock().unwrap().write_all(data.as_bytes()).context("write elevated pty")?; writer.lock().unwrap().flush().ok(); }
                            Message::Resize { rows, cols, pixel_width, pixel_height } => { master.lock().unwrap().resize(PtySize { rows, cols, pixel_width, pixel_height }).context("resize elevated pty")?; }
                            Message::Close => { killer.lock().unwrap().kill().ok(); break; }
                            Message::Hello { .. } | Message::Create { .. } => return Err(anyhow!("unexpected broker message")),
                        }
                    }
                }
            }
            write_message(&mut pipe_writer, &Outgoing::Exit { exit_code: None, signal: None }).await.ok();
            Ok(())
        })
    }

    pub fn main() -> Result<()> {
        let mut pipe = None;
        let mut token = None;
        let mut args = std::env::args().skip(1);
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--pipe" => pipe = args.next(),
                "--token" => token = args.next(),
                _ => {}
            }
        }
        run(
            pipe.ok_or_else(|| anyhow!("--pipe is required"))?,
            token.ok_or_else(|| anyhow!("--token is required"))?,
        )
    }

    #[cfg(test)]
    mod tests {
        use super::{Message, Outgoing};

        #[test]
        fn create_message_accepts_electron_camel_case_dimensions() {
            let message: Message = serde_json::from_str(
                r#"{"type":"create","command":"powershell.exe","rows":32,"cols":120,"pixelWidth":960,"pixelHeight":576}"#,
            )
            .expect("Electron terminal create payload should deserialize");

            match message {
                Message::Create {
                    pixel_width,
                    pixel_height,
                    ..
                } => {
                    assert_eq!(pixel_width, 960);
                    assert_eq!(pixel_height, 576);
                }
                _ => panic!("expected create message"),
            }
        }

        #[test]
        fn startup_state_serializes_process_id_in_camel_case() {
            let state = Outgoing::State {
                status: "running",
                process_id: Some(42),
            };
            let value = serde_json::to_value(state).expect("state serialization");
            assert_eq!(value["processId"], 42);
            assert!(value.get("process_id").is_none());
        }
    }
}

#[cfg(windows)]
fn main() {
    if let Err(error) = windows_broker::main() {
        eprintln!("{error:#}");
        std::process::exit(1);
    }
}
