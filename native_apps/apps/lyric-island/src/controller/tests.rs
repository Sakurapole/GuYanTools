use super::*;
use crate::{platform::Output, timeline::Timeline};
use guyantools_app_sdk::{MediaTrack, PlaybackState};
use slint::{
    platform::{PointerEventButton, WindowEvent},
    LogicalPosition, Model,
};

fn offline() -> Controller {
    i_slint_backend_testing::init_no_event_loop();
    let mut ctl = Controller::new(GuyanApp::preview(), true, None).unwrap();
    ctl.next_devices = Instant::now() + Duration::from_secs(120);
    ctl
}

fn click(ctl: &Controller, x: f32, y: f32) {
    let position = LogicalPosition::new(x, y);
    let button = PointerEventButton::Left;
    let window = ctl.view.panel.window();
    window.dispatch_event(WindowEvent::PointerPressed { position, button });
    window.dispatch_event(WindowEvent::PointerReleased { position, button });
}

#[test]
fn quick_settings_return_the_actual_window_state_and_reject_unknown_fields() {
    let mut ctl = offline();
    let now = Instant::now();
    ctl.adjust("opacity", 62, now);
    assert_eq!(
        ctl.quick_settings("quick-settings", &Value::Null, now)
            .unwrap()["opacity"],
        62
    );
    for (key, value) in [
        ("two-lines", json!(true)),
        ("karaoke", json!(false)),
        ("docked", json!("free")),
        ("opacity", json!(75)),
    ] {
        let result = ctl
            .quick_settings("set-quick-setting", &json!({"key":key, "value":value}), now)
            .unwrap();
        assert_eq!(result[key], value);
    }
    ctl.tick(now).unwrap();
    assert!(ctl.view.panel.get_verse().two && ctl.view.island.get_verse().two);
    ctl.quick_settings(
        "set-quick-setting",
        &json!({"key":"enabled","value":false}),
        now,
    )
    .unwrap();
    assert!(!ctl.prefs.enabled && !ctl.prefs.docked && !ctl.prefs.karaoke);
    for invalid in [
        json!({"key":"online","value":false}),
        json!({"key":"enabled","value":1}),
        json!({"key":"opacity","value":105}),
    ] {
        assert!(ctl
            .quick_settings("set-quick-setting", &invalid, now)
            .is_none());
    }
    assert_eq!(ctl.prefs.opacity, 75);
}

#[test]
fn real_controls_switch_page_and_apply_settings_to_both_windows() {
    let mut ctl = offline();
    let now = Instant::now();
    ctl.tick(now).unwrap();
    let width = ctl.view.panel.window().size().width as f32;
    assert!(width >= 820.);
    click(&ctl, 90., 174.);
    assert_eq!(ctl.view.panel.get_page(), 1);
    click(&ctl, width - 70., 337.);
    ctl.tick(now).unwrap();
    assert!(ctl.prefs.two_lines);
    assert!(ctl.view.panel.get_verse().two && ctl.view.island.get_verse().two);
    assert_eq!(ctl.view.island.get_verse().subtitle, "听见潮汐的回声");
    click(&ctl, 90., 224.);
    assert_eq!(ctl.view.panel.get_page(), 2);
    click(&ctl, width - 70., 259.);
    ctl.tick(now).unwrap();
    assert!(ctl.prefs.bold);
    assert!(ctl.view.panel.get_look().bold && ctl.view.island.get_look().bold);
    ctl.view.panel.invoke_adjust("preset".into(), 2);
    ctl.view.panel.invoke_adjust("opacity".into(), 61);
    ctl.view.panel.invoke_adjust("scale".into(), 180);
    ctl.tick(now).unwrap();
    let look = ctl.view.island.get_look();
    assert_eq!((look.left, look.right), (3, 3));
    assert_eq!((look.opacity, look.scale), (0.61, 1.8));
    assert!(ctl.view.island.get_desired_width() > 0.);
    assert!(ctl.view.island.get_desired_height() > 100.);
}

#[test]
fn settings_restore_and_endpoint_overrides_are_by_id_not_row_index() {
    let mut ctl = offline();
    let now = Instant::now();
    let restored: Settings = serde_json::from_str(
        r#"{"docked":false,"twoLines":true,"opacity":61,"defaultDelay":10,"online":false}"#,
    )
    .unwrap();
    ctl.receive(Event::Loaded(Ok(Some(restored))), now).unwrap();
    let device = |id: &str| Output {
        id: id.into(),
        name: "耳机".into(),
    };
    let devices = |current: &str| Devices {
        current: current.into(),
        outputs: vec![device(current), device("third")],
    };
    ctl.receive(Event::Devices(Ok(devices("first"))), now)
        .unwrap();
    ctl.view.panel.invoke_device(0, 380);
    ctl.tick(now).unwrap();
    assert_eq!(ctl.prefs.delay("first"), 380);
    assert_eq!(ctl.view.panel.get_devices().row_data(0).unwrap().delay, 380);
    ctl.receive(Event::Devices(Ok(devices("second"))), now)
        .unwrap();
    assert_eq!(ctl.view.panel.get_devices().row_data(0).unwrap().delay, 10);
    ctl.receive(Event::Devices(Ok(devices("first"))), now)
        .unwrap();
    ctl.view.panel.invoke_device(0, -1);
    ctl.tick(now).unwrap();
    assert_eq!(ctl.prefs.delay("first"), 10);
    assert!(!ctl.view.island.get_look().docked);
    assert!(ctl.view.island.get_verse().two);
    assert_eq!(ctl.view.island.get_look().opacity, 0.61);
}

#[test]
fn automatic_start_dismiss_and_hide_do_not_conflict_with_playback() {
    let mut ctl = offline();
    ctl.view.panel.hide().unwrap();
    ctl.player = Player::new(false);
    ctl.prefs.online = false;
    let now = Instant::now();
    let event = || {
        AppEvent::Playback(PlaybackState {
            title: "示例".into(),
            artist: "测试".into(),
            position_ms: 1000,
            playing: true,
            track: Some(MediaTrack {
                source_app_id: "cloudmusic.exe".into(),
                album: String::new(),
                duration_ms: 100000,
                rate_milli: 1250,
                media_type: "Music".into(),
            }),
        })
    };
    ctl.host(event(), now).unwrap();
    ctl.player.timeline = Timeline::parse("[00:01]这一句\n[00:04]下一句");
    ctl.render(now).unwrap();
    assert!(!ctl.view.panel.window().is_visible());
    assert_eq!(ctl.view.island.get_verse().main, "这一句");
    ctl.host(AppEvent::Window(WindowAction::Focus), now)
        .unwrap();
    assert!(ctl.view.panel.window().is_visible());
    ctl.action("dismiss", now).unwrap();
    assert!(ctl.quit_at.is_none());
    ctl.host(AppEvent::Window(WindowAction::Hide), now).unwrap();
    ctl.host(event(), now).unwrap();
    ctl.render(now).unwrap();
    assert!(ctl.visibility.host_hidden);
    assert!(!ctl.view.panel.window().is_visible() && !ctl.view.island.window().is_visible());
    ctl.host(
        AppEvent::Command {
            id: "open".into(),
            payload: serde_json::Value::Null,
        },
        now,
    )
    .unwrap();
    assert!(!ctl.visibility.host_hidden && ctl.view.panel.window().is_visible());
    ctl.host(AppEvent::Disconnected, now).unwrap();
    assert!(!ctl.tick(now).unwrap());
}
