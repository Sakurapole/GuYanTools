//! Run the public stdin entry point in a child process using a real local endpoint.
#![cfg(any(windows, unix))]
use guyantools_app_sdk::*;
use serde_json::{json, Value};
use std::{
    io::Write,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

const CHILD: &str = "GUYAN_SDK_PIPE_TEST_CHILD";

fn next(app: &GuyanApp) -> AppEvent {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(event) = app.try_recv() {
            return event;
        }
        assert!(Instant::now() < deadline, "missing event");
        std::thread::sleep(Duration::from_millis(2));
    }
}

fn run_app() {
    let app = GuyanApp::connect().unwrap();
    let startup = [next(&app), next(&app)];
    assert!(startup.contains(&AppEvent::Theme("dark".into())));
    assert!(startup.contains(&AppEvent::Playback(PlaybackState {
        title: "曲名".into(),
        artist: "艺人".into(),
        position_ms: 9000,
        playing: true,
        track: None,
    })));
    let worker = app.clone();
    let context = std::thread::spawn(move || worker.get_context().unwrap());
    for action in [
        WindowAction::Show,
        WindowAction::Hide,
        WindowAction::Focus,
        WindowAction::Close,
    ] {
        assert_eq!(next(&app), AppEvent::Window(action));
    }
    assert_eq!(
        next(&app),
        AppEvent::Command {
            id: "open".into(),
            payload: json!({"tab":2})
        }
    );
    assert_eq!(next(&app), AppEvent::Theme("light".into()));
    assert_eq!(next(&app), AppEvent::PlaybackUnavailable);
    let info = context.join().unwrap();
    assert_eq!(info.plugin_id, "guyantools.test");
    assert_eq!(info.permissions, ["files.read"]);
    assert_eq!(app.get_theme().unwrap().tokens_version, "1.0.0");
    app.storage_set("n", 3).unwrap();
    assert_eq!(app.storage_get::<u32>("n").unwrap(), Some(3));
    app.storage_delete("n").unwrap();
    assert_eq!(app.files_open(FileKind::Lyrics).unwrap(), None);
    assert_eq!(
        app.files_open(FileKind::Folder).unwrap().unwrap().path,
        "D:/资料"
    );
    assert_eq!(
        app.files_save("a.txt", "中文").unwrap().unwrap().path,
        "/tmp/a.txt"
    );
    app.clipboard_write("abc").unwrap();
    assert_eq!(app.clipboard_read().unwrap(), "abc");
    let network = NetworkRequest {
        url: "https://example.com".into(),
        method: Some(HttpMethod::Post),
        response_type: Some(ResponseType::Json),
        body: Some("{}".into()),
        ..Default::default()
    };
    assert_eq!(app.network_fetch(&network).unwrap().body["ok"], true);
    app.notifications_show("title", "msg").unwrap();
    let command = "guyantools.test.open";
    assert_eq!(
        app.commands_execute(command, Value::Null).unwrap(),
        json!({"accepted":true})
    );
    assert!(app.shortcuts_register("Ctrl+L", command).unwrap());
    assert!(app.shortcuts_unregister("Ctrl+L").unwrap());
    let job = app.jobs_create("index", json!(42), Some("parent")).unwrap();
    assert_eq!(job.input, 42);
    assert_eq!(app.jobs_get(&job.id).unwrap().status, JobStatus::Running);
    assert_eq!(
        app.jobs_cancel(&job.id).unwrap().status,
        JobStatus::Cancelled
    );
    assert!(app.media_get_state().unwrap().is_none());
    assert_eq!(app.media_get_artwork().unwrap().unwrap().base64, "aW1n");
    let waiting = app.clone();
    let task = std::thread::spawn(move || waiting.request("pending", json!({})));
    assert_eq!(app.request("last", json!({})).unwrap(), json!("delivered"));
    assert_eq!(next(&app), AppEvent::Disconnected);
    assert!(task.join().unwrap().is_err());
    assert!(matches!(app.get_context(), Err(AppError::Disconnected)));
    assert!(app.try_recv().is_none());
}

async fn read(pipe: &mut (impl AsyncRead + Unpin)) -> Value {
    let len = pipe.read_u32().await.unwrap() as usize;
    assert!(len <= 1024 * 1024);
    let mut bytes = vec![0; len];
    pipe.read_exact(&mut bytes).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}
async fn write(pipe: &mut (impl AsyncWrite + Unpin), msg: Value) {
    let body = serde_json::to_vec(&msg).unwrap();
    pipe.write_u32(body.len() as u32).await.unwrap();
    pipe.write_all(&body).await.unwrap();
    pipe.flush().await.unwrap();
}
async fn reply(pipe: &mut (impl AsyncWrite + Unpin), request: &Value, result: Value) {
    write(
        pipe,
        json!({"version":1,"type":"response","id":request["id"],"ok":true,"payload":result}),
    )
    .await;
}

async fn serve(mut pipe: impl AsyncRead + AsyncWrite + Unpin) {
    let hello = read(&mut pipe).await;
    assert_eq!(hello["channel"], "runtime.handshake");
    assert_eq!(
        hello["payload"],
        json!({"pluginId":"guyantools.test","generation":9,"protocolVersion":1,"tokensVersion":"1.0.0","sessionToken":"test-only"})
    );
    reply(&mut pipe, &hello, Value::Null).await;
    let theme = json!({"mode":"dark","tokensVersion":"1.0.0","tokenSnapshotId":"dark-1"});
    let state = json!({"title":"曲名","artist":"艺人","positionMs":9000,"playing":true});
    for _ in 0..3 {
        let req = read(&mut pipe).await;
        assert_eq!(req["payload"], json!({}));
        let value = match req["channel"].as_str().unwrap() {
            "runtime.host.get-theme" => theme.clone(),
            "runtime.host.get-context" => json!({"permissions":["media.preview"]}),
            "media.get-state" => state.clone(),
            other => panic!("unexpected startup query {other}"),
        };
        reply(&mut pipe, &req, value).await;
    }
    let context = read(&mut pipe).await;
    assert_eq!(context["channel"], "runtime.host.get-context");
    for action in ["show", "hide", "focus", "close", "bogus"] {
        write(&mut pipe,json!({"version":1,"type":"request","channel":"runtime.window.action","id":action,"payload":{"action":action}})).await;
        let ack = read(&mut pipe).await;
        assert_eq!(ack["type"], "response");
        assert_eq!(ack["id"], action);
        if action == "bogus" {
            assert_eq!(ack["ok"], false);
        } else {
            assert_eq!(ack["payload"], json!({"accepted":true}));
        }
    }
    write(&mut pipe,json!({"version":1,"type":"request","channel":"runtime.command.invoke","id":"cmd","payload":{"commandId":"open","payload":{"tab":2}}})).await;
    let ack = read(&mut pipe).await;
    assert_eq!(ack["id"], "cmd");
    assert_eq!(ack["payload"], json!({"accepted":true}));
    write(
        &mut pipe,
        json!({"version":1,"type":"event","channel":"theme.changed","payload":{"mode":"light"}}),
    )
    .await;
    write(
        &mut pipe,
        json!({"version":1,"type":"event","channel":"media.playback.changed","payload":null}),
    )
    .await;
    reply(
        &mut pipe,
        &context,
        json!({"pluginId":"guyantools.test","runtime":"native-ui","backend":"gpui","permissions":["files.read"]}),
    )
    .await;
    let job = |status: &str| json!({"id":"j","pluginId":"guyantools.test","status":status,"kind":"index","progress":0.1,"inputJson":"42","createdAt":"start","updatedAt":"now"});
    let command = "guyantools.test.open";
    for (channel, payload, result) in [
        ("runtime.host.get-theme", json!({}), theme),
        ("storage.set", json!({"key":"n","value":3}), Value::Null),
        ("storage.get", json!({"key":"n"}), json!(3)),
        ("storage.delete", json!({"key":"n"}), Value::Null),
        ("files.open", json!({"kind":"lyrics"}), Value::Null),
        (
            "files.open",
            json!({"kind":"folder"}),
            json!({"name":"资料","path":"D:/资料"}),
        ),
        (
            "files.save",
            json!({"name":"a.txt","text":"中文"}),
            json!({"name":"a.txt","path":"/tmp/a.txt"}),
        ),
        ("clipboard.write", json!({"text":"abc"}), Value::Null),
        ("clipboard.read", json!({}), json!("abc")),
        (
            "network.fetch",
            json!({"url":"https://example.com","method":"POST","body":"{}","responseType":"json"}),
            json!({"status":200,"headers":{},"body":{"ok":true},"finalUrl":"https://example.com"}),
        ),
        (
            "notifications.show",
            json!({"title":"title","message":"msg"}),
            Value::Null,
        ),
        (
            "commands.execute",
            json!({"commandId":command,"payload":null}),
            json!({"accepted":true}),
        ),
        (
            "shortcuts.register",
            json!({"accelerator":"Ctrl+L","commandId":command}),
            json!(true),
        ),
        (
            "shortcuts.unregister",
            json!({"accelerator":"Ctrl+L"}),
            json!(true),
        ),
        (
            "jobs.create",
            json!({"kind":"index","input":42,"parentJobId":"parent"}),
            job("queued"),
        ),
        ("jobs.get", json!({"id":"j"}), job("running")),
        ("jobs.cancel", json!({"id":"j"}), job("cancelled")),
        ("media.get-state", json!({}), Value::Null),
        (
            "media.get-artwork",
            json!({}),
            json!({"title":"曲名","artist":"艺人","sourceAppId":"music.exe","base64":"aW1n"}),
        ),
    ] {
        let request = read(&mut pipe).await;
        assert_eq!(request["type"], "request");
        assert!(request["id"].as_str().unwrap().starts_with("9:"));
        assert_eq!(request["channel"], channel);
        assert_eq!(request["payload"], payload, "{channel}");
        reply(&mut pipe, &request, result).await;
    }
    let first = read(&mut pipe).await;
    let second = read(&mut pipe).await;
    let (last, pending) = if first["channel"] == "last" {
        (first, second)
    } else {
        (second, first)
    };
    assert_eq!(last["channel"], "last");
    assert_eq!(pending["channel"], "pending");
    reply(&mut pipe, &last, json!("delivered")).await;
    // Leave the other request unresolved and immediately close the transport.
}

#[test]
fn real_pipe() {
    if std::env::var_os(CHILD).is_some() {
        return run_app();
    }
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        #[cfg(windows)]
        let address=format!(r"\\.\pipe\guyan-sdk-test-{}",std::process::id());
        #[cfg(windows)]
        let server=tokio::net::windows::named_pipe::ServerOptions::new().first_pipe_instance(true).create(&address).unwrap();
        #[cfg(unix)]
        let address=std::env::temp_dir().join(format!("guyan-sdk-{}.sock",std::process::id()));
        #[cfg(unix)]
        let listener=tokio::net::UnixListener::bind(&address).unwrap();
        let mut child=Command::new(std::env::current_exe().unwrap()).args(["--exact","real_pipe","--nocapture"]).env(CHILD,"1").stdin(Stdio::piped()).spawn().unwrap();
        let bootstrap=json!({"version":1,"pluginId":"guyantools.test","generation":9,"tokensVersion":"1.0.0","address":address,"sessionToken":"test-only"});
        child.stdin.take().unwrap().write_all(bootstrap.to_string().as_bytes()).unwrap();
        let host=tokio::time::timeout(Duration::from_secs(15),async {
            #[cfg(windows)]
            server.connect().await.unwrap();
            #[cfg(unix)]
            let server=listener.accept().await.unwrap().0;
            serve(server).await;
            loop {
                if let Some(status)=child.try_wait().unwrap() {return status;}
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }).await;
        #[cfg(unix)]
        std::fs::remove_file(address).unwrap();
        if host.is_err() {let _=child.kill();let _=child.wait();}
        assert!(host.expect("child or SDK stalled").success());
    });
}
