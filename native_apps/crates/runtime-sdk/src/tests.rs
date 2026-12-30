use super::*;
use serde_json::json;
use tokio::io::DuplexStream;

fn pair() -> (NativeRuntimeClient, DuplexStream) {
    let (client, server) = tokio::io::duplex(8192);
    (
        NativeRuntimeClient::start(Box::pin(client), "guyantools.test".into(), 7),
        server,
    )
}
async fn receive(peer: &mut DuplexStream) -> Message {
    timeout(Duration::from_secs(2), read_message(peer))
        .await
        .unwrap()
        .unwrap()
}
async fn send(peer: &mut DuplexStream, json: Value) {
    write_frame(peer, &json.to_string()).await.unwrap();
}

#[tokio::test]
async fn runtime_receives_interleaved_events_and_emits_completion() {
    let (client, mut peer) = pair();
    let server = tokio::spawn(async move {
        let req = receive(&mut peer).await;
        assert_eq!(req.id.as_deref(), Some("7:1"));
        assert_eq!(
            req.channel.as_deref(),
            Some("runtime.screenshot.window.prepare")
        );
        send(
            &mut peer,
            json!({"version":1,"type":"event","channel":"theme.changed","payload":{"mode":"dark"}}),
        )
        .await;
        send(&mut peer,json!({"version":1,"type":"response","id":req.id,"ok":true,"payload":{"accepted":true}})).await;
        receive(&mut peer).await
    });
    let result = client
        .request("runtime.screenshot.window.prepare", json!({}))
        .await
        .unwrap();
    assert_eq!(result.payload.unwrap()["accepted"], true);
    assert_eq!(
        client.recv().await.unwrap().payload.unwrap()["mode"],
        "dark"
    );
    client
        .emit("runtime.screenshot.session.state", json!({"state":"completed"}), Some(1))
        .await
        .unwrap();
    let emitted = server.await.unwrap();
    assert_eq!(emitted.message_type, MessageType::Event);
    assert_eq!(emitted.sequence, Some(1));
}

#[tokio::test]
async fn reverse_responses_and_host_request_share_one_reader() {
    let (c, mut peer) = pair();
    let server = tokio::spawn(async move {
        let a = receive(&mut peer).await;
        let b = receive(&mut peer).await;
        send(&mut peer, json!({"version":1,"type":"ping","id":"ping"})).await;
        assert_eq!(receive(&mut peer).await.message_type, MessageType::Pong);
        send(&mut peer,json!({"version":1,"type":"request","id":"7:host","channel":"runtime.window.action","payload":{"action":"show"}})).await;
        let ack = receive(&mut peer).await;
        assert_eq!(ack.id.as_deref(), Some("7:host"));
        assert_eq!(ack.payload.unwrap()["accepted"], true);
        for req in [b, a] {
            send(
                &mut peer,
                json!({"version":1,"type":"response","id":req.id,"ok":true,"payload":req.channel}),
            )
            .await;
        }
    });
    let clone = c.clone();
    let (a, b, ()) = tokio::join!(
        c.request("first", Value::Null),
        clone.request("second", Value::Null),
        async {
            let inbound = c.recv().await.unwrap();
            c.respond(inbound.id.unwrap(), Ok(json!({"accepted":true})))
                .await
                .unwrap();
        }
    );
    assert_eq!(a.unwrap().payload.unwrap(), "first");
    assert_eq!(b.unwrap().payload.unwrap(), "second");
    server.await.unwrap();
}

#[tokio::test]
async fn deadline_and_dropped_future_send_cancel_then_ignore_late_replies() {
    let (client, mut peer) = pair();
    let err = client
        .request_with_timeout("slow", Value::Null, Duration::from_millis(10))
        .await
        .unwrap_err();
    assert!(matches!(err, RuntimeSdkError::Timeout(_)));
    let old = receive(&mut peer).await;
    let cancel = receive(&mut peer).await;
    assert_eq!(cancel.message_type, MessageType::Cancel);
    assert_eq!(cancel.id, old.id);
    assert_eq!(cancel.channel, old.channel);
    let other = client.clone();
    let task = tokio::spawn(async move { other.request("aborted", Value::Null).await });
    let aborted = receive(&mut peer).await;
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    assert_eq!(receive(&mut peer).await.id, aborted.id);
    assert!(client.connection.pending.lock().unwrap().is_empty());
    let server = tokio::spawn(async move {
        let latest = receive(&mut peer).await;
        send(
            &mut peer,
            json!({"version":1,"type":"response","id":old.id,"ok":true}),
        )
        .await;
        send(
            &mut peer,
            json!({"version":1,"type":"cancel","id":latest.id,"channel":"new"}),
        )
        .await;
    });
    assert!(matches!(
        client.request("new", Value::Null).await,
        Err(RuntimeSdkError::Cancelled(_))
    ));
    server.await.unwrap();
}

#[tokio::test]
async fn broken_stream_releases_all_waiters_and_prevents_new_work() {
    let (c, mut peer) = pair();
    let server = tokio::spawn(async move {
        receive(&mut peer).await;
        receive(&mut peer).await;
        peer.write_u32(40).await.unwrap(); // EOF mid-frame
    });
    let (a, b) = timeout(Duration::from_secs(2), async {
        tokio::join!(c.request("a", Value::Null), c.request("b", Value::Null))
    })
    .await
    .unwrap();
    for err in [a, b, c.request("c", Value::Null).await] {
        assert!(matches!(err, Err(RuntimeSdkError::Disconnected)));
    }
    assert!(c.connection.pending.lock().unwrap().is_empty());
    assert!(c.recv().await.is_none());
    server.await.unwrap();
}

#[tokio::test]
async fn bounded_inbox_rejects_excess_request_without_blocking_replies() {
    let (c, mut peer) = pair();
    let server = tokio::spawn(async move {
        let waiting = receive(&mut peer).await;
        for i in 0..=LIMIT {
            send(&mut peer,json!({"version":1,"type":"request","id":i.to_string(),"channel":"runtime.command.invoke"})).await;
        }
        let rejected = receive(&mut peer).await;
        assert_eq!(rejected.id, Some(LIMIT.to_string()));
        assert!(rejected.error.unwrap().retryable);
        send(&mut peer,json!({"version":1,"id":waiting.id,"type":"response","ok":false,"error":{"code":"DENIED","message":"no permission","retryable":false}})).await;
    });
    let err = c.request("denied", Value::Null).await.unwrap_err();
    assert!(
        matches!(err, RuntimeSdkError::RequestRejected{channel,code,..} if channel=="denied" && code=="DENIED")
    );
    server.await.unwrap();
}

#[tokio::test]
async fn both_frame_directions_enforce_one_mib_and_last_drop_closes_pipe() {
    let (client, mut peer) = pair();
    let huge = Value::String("x".repeat(1024 * 1024));
    assert!(matches!(
        client.request("a", huge).await,
        Err(RuntimeSdkError::Protocol(ProtocolError::MessageTooLarge))
    ));
    assert!(client.connection.pending.lock().unwrap().is_empty());
    peer.write_u32(1024 * 1024 + 1).await.unwrap();
    assert!(timeout(Duration::from_secs(1), client.recv())
        .await
        .unwrap()
        .is_none());
    let (client, mut peer) = pair();
    drop(client);
    assert_eq!(
        timeout(Duration::from_secs(1), peer.read(&mut [0]))
            .await
            .unwrap()
            .unwrap(),
        0
    );
}

#[test]
fn decodes_the_one_time_bootstrap_payload() {
    let value: NativeRuntimeBootstrap = serde_json::from_str(
        r#"{
          "version":1,"pluginId":"guyantools.test","generation":4,"tokensVersion":"1.0.0",
          "address":"\\\\.\\pipe\\native-test","sessionToken":"short-lived"
        }"#,
    )
    .unwrap();
    assert_eq!(value.plugin_id, "guyantools.test");
    assert_eq!(value.generation, 4);
}
