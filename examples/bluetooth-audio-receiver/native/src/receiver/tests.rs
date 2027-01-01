use super::*;
use std::{cell::Cell, rc::Rc};

struct MockLink(Rc<Cell<u32>>);

impl Drop for MockLink {
    fn drop(&mut self) {
        self.0.set(self.0.get() + 1);
    }
}

fn receiver() -> Receiver<MockLink> {
    let mut receiver = Receiver::new(4);
    receiver.refresh(Ok(vec![("private-id".into(), "Phone".into())]));
    receiver
}

fn start(receiver: &mut Receiver<MockLink>, drops: &Rc<Cell<u32>>) -> String {
    let id = receiver.snapshot()["devices"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();
    receiver
        .connect(&id, |endpoint| {
            assert_eq!(endpoint, "private-id");
            Ok(MockLink(drops.clone()))
        })
        .unwrap();
    receiver.snapshot()["active"]["sessionId"]
        .as_str()
        .unwrap()
        .to_string()
}

#[test]
fn handles_are_private_stable_and_limited_to_current_sources() {
    let mut receiver = receiver();
    let first = receiver.snapshot()["devices"][0].clone();
    receiver.refresh(Ok(vec![
        ("other".into(), "  ".into()),
        ("private-id".into(), "Renamed".into()),
        ("private-id".into(), "Duplicate".into()),
        ("".into(), "Invalid".into()),
    ]));
    let updated = receiver.snapshot();
    assert_eq!(updated["devices"].as_array().unwrap().len(), 2);
    assert_eq!(updated["devices"][0]["id"], first["id"]);
    assert_eq!(updated["devices"][0]["name"], "Renamed");
    assert_eq!(updated["devices"][1]["name"], "未命名设备");
    assert!(!updated.to_string().contains("private-id"));
    receiver.refresh(Ok(vec![]));
    for stale in ["private-id", "3:1", first["id"].as_str().unwrap()] {
        assert_eq!(
            receiver.connect(stale, |_| panic!()),
            Err("RECEIVER_DEVICE_STALE")
        );
    }
}

#[test]
fn cancelling_and_stale_disconnect_do_not_affect_the_next_link() {
    let drops = Rc::new(Cell::new(0));
    let mut receiver = receiver();
    let old = start(&mut receiver, &drops);
    assert_eq!(receiver.snapshot()["active"]["connected"], false);
    assert_eq!(receiver.connect("4:1", |_| panic!()), Err("RECEIVER_BUSY"));
    receiver.disconnect(&old).unwrap();
    assert_eq!(drops.get(), 1);
    let current = start(&mut receiver, &drops);
    assert_ne!(old, current);
    receiver.update(Ok(()));
    assert_eq!(receiver.disconnect(&old), Err("RECEIVER_SESSION_STALE"));
    assert_eq!(receiver.snapshot()["active"]["connected"], true);
    assert!(!receiver.snapshot().to_string().contains("private-id"));
    receiver.disconnect(&current).unwrap();
    assert_eq!(drops.get(), 2);
    assert!(!receiver.active());
}

#[test]
fn refresh_preserves_controls_until_windows_confirms_disconnect() {
    let drops = Rc::new(Cell::new(0));
    let mut receiver = receiver();
    let session = start(&mut receiver, &drops);
    receiver.update(Ok(()));
    receiver.refresh(Err(Issue::ScanTimeout));
    assert_eq!(receiver.snapshot()["issue"], "scanTimeout");
    assert!(receiver.active());
    receiver.refresh(Ok(vec![]));
    assert_eq!(receiver.snapshot()["active"]["sessionId"], session);
    receiver.update(Err(Issue::Disconnected));
    assert_eq!(drops.get(), 1);
    assert_eq!(receiver.snapshot()["issue"], "disconnected");
    assert!(!receiver.active());
}

#[test]
fn removal_only_closes_the_matching_source_even_during_open() {
    let drops = Rc::new(Cell::new(0));
    let mut receiver = receiver();
    start(&mut receiver, &drops);
    let revision = receiver.revision();
    assert!(!receiver.removed("unrelated"));
    assert_eq!(receiver.revision(), revision);
    assert!(receiver.removed("private-id"));
    assert!(!receiver.listed("private-id"));
    assert!(!receiver.active());
    assert_eq!(drops.get(), 1);
    assert_eq!(receiver.snapshot()["issue"], "disconnected");
    assert!(!receiver.removed("private-id"));
    assert_eq!(drops.get(), 1);
}

#[test]
fn open_failure_timeout_and_shutdown_release_each_link_once() {
    let drops = Rc::new(Cell::new(0));
    let mut receiver = receiver();
    receiver
        .connect("4:1", |_| Err(Issue::DeviceUnavailable))
        .unwrap();
    assert_eq!(receiver.snapshot()["issue"], "deviceUnavailable");
    for issue in [Issue::Denied, Issue::OpenFailed, Issue::Timeout] {
        start(&mut receiver, &drops);
        assert!(receiver.snapshot()["issue"].is_null());
        receiver.update(Err(issue));
        assert!(!receiver.active());
    }
    start(&mut receiver, &drops);
    receiver.update(Ok(()));
    drop(receiver);
    assert_eq!(drops.get(), 4);
}
