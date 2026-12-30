use super::*;
use guyantools_app_sdk::PlaybackState;
use slint::{
    platform::{PointerEventButton, WindowEvent},
    LogicalPosition,
};
use std::cell::Cell;

fn window() -> LyricsWindow {
    i_slint_backend_testing::init_no_event_loop();
    let ui = LyricsWindow::new().unwrap();
    ui.show().unwrap();
    ui
}

fn playback(title: &str, ms: u64, playing: bool) -> AppEvent {
    AppEvent::Playback(PlaybackState {
        title: title.into(),
        artist: "Artist".into(),
        position_ms: ms,
        playing,
        track: None,
    })
}

fn load(session: &mut Session) {
    assert!(session.begin());
    session.finish(Ok(Some(
        lyrics::Lyrics::parse("[ti:海岸]\n[00:01]第一行\n[00:03]第二行").unwrap(),
    )));
}

#[test]
fn host_seek_pause_cancel_and_switch_keep_the_right_line() {
    let ui = window();
    let mut s = Session::default();
    load(&mut s);
    let update = |s: &mut Session, event| {
        assert!(handle_event(&ui, s, event).unwrap());
        s.render(&ui, false);
    };
    update(&mut s, playback("A", 999, true));
    assert_eq!(ui.get_current(), "···");
    assert_eq!(ui.get_following(), "第一行");
    update(&mut s, playback("A", 3000, true));
    assert_eq!(ui.get_current(), "第二行");
    assert!(!ui.get_browsing());
    update(&mut s, playback("A", 1600, false));
    assert!(!ui.get_playing());
    assert_eq!(ui.get_status(), "已暂停   00:01");
    assert!(s.begin());
    s.finish(Ok(None));
    s.render(&ui, false);
    assert_eq!(ui.get_current(), "第一行");
    assert_eq!(ui.get_following(), "第二行");
    assert!(s.begin());
    assert!(!s.begin());
    update(&mut s, playback("B", 1200, true));
    s.finish(Ok(Some(lyrics::Lyrics::parse("[00:00]stale").unwrap())));
    s.render(&ui, false);
    assert!(!ui.get_loaded());
    assert!(!ui.get_busy());
    assert_eq!(ui.get_track(), "B  ·  Artist");
    load(&mut s);
    update(&mut s, AppEvent::PlaybackUnavailable);
    assert_eq!(ui.get_status(), "等待播放");
    assert!(!ui.get_loaded());
}

#[test]
fn preview_browses_with_keys_and_keeps_previous_lyrics_on_error() {
    let ui = window();
    let state = Rc::new(RefCell::new(Session::default()));
    let (tx, _) = mpsc::channel();
    wire_controls(&ui, GuyanApp::preview(), state.clone(), tx, true);
    load(&mut state.borrow_mut());
    state.borrow().render(&ui, true);
    assert!(!ui.get_playing());
    assert_eq!(ui.get_status(), "独立预览   1 / 2");
    ui.window().dispatch_event(WindowEvent::KeyPressed {
        text: slint::platform::Key::RightArrow.into(),
    });
    assert_eq!(ui.get_current(), "第二行");
    assert!(!ui.get_can_next());
    assert!(state.borrow_mut().begin());
    state.borrow_mut().finish(Err("无效歌词"));
    state.borrow().render(&ui, true);
    assert_eq!(ui.get_error(), "无效歌词");
    assert_eq!(ui.get_current(), "第二行");
}

#[test]
fn slint_buttons_route_input_without_triggering_the_drag_area() {
    let ui = window();
    let opens = Rc::new(Cell::new(0));
    let count = opens.clone();
    ui.on_open_file(move || count.set(count.get() + 1));
    let drags = Rc::new(Cell::new(0));
    let count = drags.clone();
    ui.on_drag(move || count.set(count.get() + 1));
    let click = |x, y| {
        let position = LogicalPosition::new(x, y);
        let button = PointerEventButton::Left;
        ui.window()
            .dispatch_event(WindowEvent::PointerPressed { position, button });
        ui.window()
            .dispatch_event(WindowEvent::PointerReleased { position, button });
    };
    click(560., 30.);
    assert_eq!(opens.get(), 1);
    assert_eq!(drags.get(), 0);
    click(220., 98.);
    assert_eq!(drags.get(), 1);
    ui.set_busy(true);
    click(560., 30.);
    assert_eq!(opens.get(), 1);
}

#[test]
fn sdk_commands_show_without_requesting_a_file_and_disconnect_ends_the_loop() {
    let ui = window();
    let mut session = Session::default();
    ui.on_open_file(|| panic!("host open must not open a picker"));
    let mut dispatch = |event| handle_event(&ui, &mut session, event).unwrap();
    assert!(dispatch(AppEvent::Theme("dark".into())));
    let surface = ui.global::<UiTheme>().get_surface();
    assert_eq!(surface.as_argb_encoded(), 0xff172632);
    assert!(dispatch(AppEvent::SurfaceMode("acrylic".into())));
    assert!(ui.get_requested_acrylic() && ui.get_pending_material());
    assert!(dispatch(AppEvent::SurfaceMode("liquid-glass".into())));
    assert!(ui.get_requested_acrylic() && ui.global::<UiTheme>().get_liquid_glass());
    assert!(dispatch(AppEvent::SurfaceMode("acrylic".into())));
    assert!(!ui.global::<UiTheme>().get_liquid_glass());
    assert!(dispatch(AppEvent::Theme("light".into())));
    assert_ne!(surface, ui.global::<UiTheme>().get_surface());
    assert_eq!(
        ui.global::<UiTheme>()
            .get_primary_action_text()
            .as_argb_encoded(),
        0xff203746
    );
    assert!(ui.get_requested_acrylic());
    assert!(dispatch(AppEvent::Window(WindowAction::Hide)));
    assert!(!ui.window().is_visible());
    assert!(dispatch(AppEvent::Command {
        id: "other".into(),
        payload: Default::default()
    }));
    assert!(!ui.window().is_visible());
    assert!(dispatch(AppEvent::Command {
        id: "open".into(),
        payload: Default::default()
    }));
    assert!(ui.window().is_visible());
    assert!(dispatch(AppEvent::SurfaceMode("normal".into())));
    assert!(!ui.get_requested_acrylic());
    assert!(!dispatch(AppEvent::Window(WindowAction::Close)));
    assert!(!dispatch(AppEvent::Disconnected));
}
