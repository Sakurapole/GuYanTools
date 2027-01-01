//! Exercise the controller's real gesture and completion paths. Intercept every
//! Shell write so these tests cannot change the user's desktop.
use super::*;
use std::sync::mpsc::{channel, Receiver};

fn setup() -> (Controller, Receiver<Job>) {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let (tx, jobs) = channel();
    c.io.jobs = tx;
    c.preview = false;
    c.host_connected = true;
    c.layout.options.double_click = true;
    c.layout.options.desktop_menu = false;
    c.shell.competing = Some(false);
    (c, jobs)
}

fn double_click(c: &mut Controller, now: Instant) {
    let point = Point { x: 808, y: 300 };
    for (ms, down) in [(0, true), (12, false), (25, true), (37, false)] {
        c.desktop_pointer(now + Duration::from_millis(ms), down, Some(point), |_| true);
    }
}

#[test]
fn double_click_keeps_explorer_hidden_across_refresh_and_late_takeover() {
    let (mut c, jobs) = setup();
    let now = Instant::now();
    c.sync_native_visibility(true, now);
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(false))));
    double_click(&mut c, now);
    assert!(!c.showing);
    c.desktop_visibility_received(false, Ok(()));
    for step in 1..=120 {
        c.tick_desktop_layer(now + Duration::from_secs(step), step % 2 == 0)
            .unwrap();
    }
    assert!(
        jobs.try_recv().is_err(),
        "a blank desktop must not restore Explorer"
    );
    assert!(c.shell.hiding_native && !c.shell.switching_native);

    // On return, keep Explorer hidden while the replacement layer is rebuilt.
    double_click(&mut c, now + Duration::from_secs(121));
    assert!(c.showing);
    c.shell.competing = Some(false);
    c.tick_desktop_layer(Instant::now(), false).unwrap();
    assert!(
        jobs.try_recv().is_err(),
        "no flash of the ungrouped desktop"
    );
    c.tick_desktop_layer(Instant::now() + Duration::from_secs(5), false)
        .unwrap();
    assert!(
        matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(true))),
        "if scanning stalls, give control back to Explorer"
    );
}

#[test]
fn double_click_without_boxes_hides_explorer_and_reverses_a_pending_hide() {
    let (mut c, jobs) = setup();
    c.layout.cards.retain(|card| card.kind != Kind::Desktop);
    let before = c.layout.clone();
    let now = Instant::now();
    double_click(&mut c, now);
    c.tick_desktop_layer(now, false).unwrap();
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(false))));
    double_click(&mut c, now + Duration::from_secs(1));
    assert!(c.showing);
    c.desktop_visibility_received(false, Ok(()));
    c.tick_desktop_layer(now + Duration::from_secs(1), false)
        .unwrap();
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(true))));
    c.desktop_visibility_received(true, Ok(()));
    assert_eq!(c.layout, before);
    assert!(jobs.try_recv().is_err());
}

#[test]
fn stopping_or_disabling_double_click_does_not_strand_a_blank_desktop() {
    let (mut c, jobs) = setup();
    c.layout.cards.clear();
    let now = Instant::now();
    double_click(&mut c, now);
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(false))));
    c.desktop_visibility_received(false, Ok(()));
    action(&mut c, "double-click", 0);
    c.tick_desktop_layer(now, false).unwrap();
    assert!(c.showing && !c.layout.options.double_click);
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(true))));
    c.desktop_visibility_received(true, Ok(()));
    action(&mut c, "double-click", 0);
    double_click(&mut c, now + Duration::from_secs(1));
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(false))));
    c.next_save = None;
    c.hide().unwrap();
    c.desktop_visibility_received(false, Ok(()));
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(true))));
    c.desktop_visibility_received(true, Ok(()));
    assert!(jobs.try_recv().is_err());
}

#[test]
fn ordinary_hide_returns_control_to_explorer() {
    let (mut c, jobs) = setup();
    c.shell.hiding_native = true;
    action(&mut c, "toggle", 0);
    assert!(!c.showing);
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(true))));
    c.desktop_visibility_received(true, Ok(()));
    c.tick_desktop_layer(Instant::now(), true).unwrap();
    assert!(jobs.try_recv().is_err());
}

#[test]
fn late_restore_cannot_override_a_new_blank_desktop() {
    let (mut c, jobs) = setup();
    c.shell.hiding_native = true;
    let now = Instant::now();
    c.sync_native_visibility(false, now);
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(true))));
    double_click(&mut c, now);
    assert!(c.desktop_blanked() && jobs.try_recv().is_err());
    c.desktop_visibility_received(true, Ok(()));
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(false))));
    c.desktop_visibility_received(false, Ok(()));
    assert!(c.shell.hiding_native && jobs.try_recv().is_err());
}

#[test]
fn transient_shell_failure_retries_only_while_blank_and_at_the_existing_interval() {
    let (mut c, jobs) = setup();
    double_click(&mut c, Instant::now());
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(false))));
    c.desktop_visibility_received(false, Err("Explorer 暂时不可用"));
    let retry = c.shell.retry_native.unwrap();
    c.tick_desktop_layer(retry - Duration::from_millis(1), false)
        .unwrap();
    assert!(jobs.try_recv().is_err());
    c.tick_desktop_layer(retry, false).unwrap();
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(false))));
    c.desktop_visibility_received(false, Ok(()));
    assert!(jobs.try_recv().is_err() && c.shell.retry_native.is_none());
    double_click(&mut c, retry + Duration::from_secs(1));
    c.desktop_layout_received(Err("Explorer 读取失败")).unwrap();
    assert!(matches!(jobs.try_recv(), Ok(Job::DesktopVisibility(true))));
    c.desktop_visibility_received(true, Ok(()));
    assert!(!c.desktop_blanked() && !c.shell.hiding_native);
}
