mod appearance;
mod box_gestures;
#[cfg(windows)]
mod desktop_visibility;
mod interactions;
mod motion;
mod viewport;
#[cfg(windows)]
mod windows_interactions;

#[cfg(windows)]
#[test]
#[ignore = "Run after cargo build --release with GT_WIDGET_MENU_EXE pointing to the built binary"]
fn explorer_launches_all_three_registered_verbs_in_a_real_process() {
    use crate::desktop_menu::{launch_test_verb, Menu, TEST_LOCK};
    let _guard = TEST_LOCK.lock().unwrap();
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let dir = tempfile::tempdir().unwrap();
    let exe = dir.path().join("桌面组件 test.exe");
    std::fs::copy(std::env::var_os("GT_WIDGET_MENU_EXE").unwrap(), &exe).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout.options.animations = false;
    c.shell.menu = Some(Menu::register_for(&exe.canonicalize().unwrap()).unwrap());
    let now = Instant::now();
    let before = c.layout.cards.len();
    c.hide().unwrap();
    launch_test_verb("create-box", &exe);
    c.tick(now).unwrap();
    assert!(c.showing && !c.hidden && !c.panel.window().is_visible());
    assert_eq!(c.layout.cards.len(), before + 1);
    assert_eq!(c.layout.card(c.selected).unwrap().kind, Kind::Desktop);
    assert!(c.widgets[&c.selected].ui.window().is_visible());
    for expected in [false, true] {
        launch_test_verb("toggle", &exe);
        c.tick(now).unwrap();
        assert_eq!(c.showing, expected);
        assert_eq!(c.widgets[&c.selected].ui.window().is_visible(), expected);
    }
    c.hide().unwrap();
    launch_test_verb("manage", &exe);
    c.tick(now).unwrap();
    assert!(c.panel.window().is_visible() && !c.hidden);
    c.hide().unwrap();
    launch_test_verb("toggle", &exe);
    c.tick(now).unwrap();
    assert!(c.showing && !c.hidden);
    assert_eq!(c.layout.cards.len(), before + 1);
    drop(c);
    assert!(!std::process::Command::new(exe)
        .args(["--desktop-menu", "manage", &std::process::id().to_string()])
        .status()
        .unwrap()
        .success());
}

use super::*;
use slint::{
    platform::{
        software_renderer::{MinimalSoftwareWindow, RepaintBufferType},
        Platform, PointerEventButton, WindowAdapter, WindowEvent,
    },
    LogicalPosition, Model, PhysicalSize,
};
use std::{cell::Cell, rc::Rc};

fn click(window: &slint::Window, x: f32, y: f32) {
    let position = LogicalPosition::new(x, y);
    let button = PointerEventButton::Left;
    window.dispatch_event(WindowEvent::PointerMoved { position });
    window.dispatch_event(WindowEvent::PointerPressed { position, button });
    window.dispatch_event(WindowEvent::PointerReleased { position, button });
}

fn action(c: &mut Controller, key: &str, v: i32) {
    c.panel_action(key, v, "", Instant::now()).unwrap();
}

#[test]
fn view_desktop_button_requests_the_shell_without_hiding_cards() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let window = c.panel.clone_strong();
    window.window().set_size(PhysicalSize::new(1024, 728));
    let (jobs, received) = std::sync::mpsc::channel();
    c.io.jobs = jobs;

    click(window.window(), 842., 39.);
    assert!(!c
        .io
        .rx
        .try_iter()
        .any(|event| matches!(event, Event::Panel(key, ..) if key == "show-desktop")));

    c.preview = false;
    window.global::<Desk>().set_offline(false);
    click(window.window(), 842., 39.);
    let event =
        c.io.rx
            .try_iter()
            .find(|event| matches!(event, Event::Panel(key, ..) if key == "show-desktop"))
            .expect("view desktop button");
    c.event(event, Instant::now()).unwrap();
    assert!(matches!(received.try_recv(), Ok(Job::ShowDesktop)));
    assert!(received.try_recv().is_err());
    assert!(c.showing);
    assert!(c.layout.cards.iter().all(|card| card.visible));
}

#[test]
fn preview_is_offline_and_host_hidden_has_priority_over_animation() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let now = Instant::now();
    assert!(c.tick(now).unwrap());
    assert!(c.desktop.is_none());
    assert_eq!(c.widgets.len(), 3);
    assert_eq!(c.groups[&1].items.len(), 8);
    assert!(c.widgets.values().all(|w| w.ui.window().is_visible()));
    c.host(AppEvent::Window(WindowAction::Hide), now).unwrap();
    assert!(c.widgets.values().all(|w| !w.ui.window().is_visible()));
    c.host(
        AppEvent::Command {
            id: "open".into(),
            payload: serde_json::Value::Null,
        },
        now,
    )
    .unwrap();
    c.tick(now + Duration::from_secs(1)).unwrap();
    assert!(c.panel.window().is_visible());
    c.host(AppEvent::Disconnected, now).unwrap();
    assert!(!c.tick(now + Duration::from_secs(2)).unwrap());
    assert!(c.widgets.values().all(|w| !w.ui.window().is_visible()));
}

#[test]
fn double_click_restores_only_previously_visible_cards_and_keeps_assignments() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout.options.animations = false;
    c.layout.pins.insert("工作笔记.md".into(), 1);
    c.layout.card_mut(2).unwrap().visible = false;
    c.rebuild().unwrap();
    let original = c.layout.clone();
    let now = Instant::now();
    let point = Point { x: 808, y: 300 };
    let double_click = |c: &mut Controller, start: Instant| {
        for (ms, down) in [(0, true), (12, false), (25, true), (37, false)] {
            c.desktop_pointer(start + Duration::from_millis(ms), down, Some(point), |_| {
                true
            });
        }
    };
    c.tick(now).unwrap();
    assert!(c.widgets[&1].ui.window().is_visible());
    assert!(c.widgets[&3].ui.window().is_visible());

    double_click(&mut c, now);
    assert!(c.tick(now + Duration::from_millis(100)).unwrap());
    assert!(!c.showing && !c.hidden && c.quitting.is_none());
    assert!(c.panel.window().is_visible());
    assert!(c.widgets.values().all(|w| !w.ui.window().is_visible()));
    assert_eq!(c.layout, original);

    double_click(&mut c, now + Duration::from_secs(1));
    assert!(c.tick(now + Duration::from_millis(1100)).unwrap());
    assert!(c.showing && c.quitting.is_none());
    assert!(c.widgets[&1].ui.window().is_visible());
    assert!(!c.widgets[&2].ui.window().is_visible());
    assert!(c.widgets[&3].ui.window().is_visible());
    assert_eq!(c.layout, original);
}

#[test]
fn file_tile_requests_shell_menu_even_with_the_component_menu_in_slint() {
    use std::cell::RefCell;
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout.options.animations = false;
    c.layout.options.native_menu = false;
    c.rebuild().unwrap();
    let card = c.widgets[&1].ui.clone_strong();
    card.window().set_size(PhysicalSize::new(352, 296));
    card.show().unwrap();
    let requests = Rc::new(RefCell::new(Vec::new()));
    let received = requests.clone();
    card.on_action(move |key, index| received.borrow_mut().push((key.to_string(), index)));
    let position = LogicalPosition::new(45., 110.);
    let button = PointerEventButton::Right;
    card.window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    card.window()
        .dispatch_event(WindowEvent::PointerPressed { position, button });
    card.window()
        .dispatch_event(WindowEvent::PointerReleased { position, button });
    assert!(requests
        .borrow()
        .iter()
        .any(|(key, index)| key == "shell-file-menu" && *index == 0));
}

#[cfg(windows)]
#[test]
fn queued_file_menu_rejects_a_row_replaced_by_a_scan() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.preview = false;
    let event = Event::FileMenu(
        1,
        0,
        vec![PathBuf::from("旧项目.txt")],
        Point { x: 10, y: 10 },
    );
    c.event(event, Instant::now()).unwrap();
    assert_eq!(
        c.panel.global::<Desk>().get_status(),
        "项目列表已更新，请重新右键点击"
    );
}

#[test]
fn change_appearance_for_one_card_and_restore_without_losing_the_undo_log() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.moves.journal = Some(Batch {
        root: "fixture".into(),
        entries: vec![],
    });
    action(&mut c, "backup", 0);
    let original = c.history.0[0].id;
    action(&mut c, "scope", 1);
    action(&mut c, "opacity", 64);
    action(&mut c, "radius", 6);
    assert_eq!(c.widgets[&1].ui.get_skin().radius, 6);
    assert_eq!(c.widgets[&2].ui.get_skin().radius, 18);
    c.add_card("preview.example/sample").unwrap();
    assert_eq!(c.widgets.len(), 4);
    c.tick(Instant::now()).unwrap();
    let removed = c.widgets[&c.selected].ui.clone_strong();
    assert!(removed.window().is_visible());
    c.panel_action("save-note", 0, "把桌面留给刚开始的事", Instant::now())
        .unwrap();
    assert_eq!(
        c.layout.card(c.selected).unwrap().note,
        "把桌面留给刚开始的事"
    );
    assert_ne!(
        c.history.0[0].id, original,
        "the daily snapshot was inserted first"
    );
    action(&mut c, "restore", original);
    assert!(!removed.window().is_visible());
    assert_eq!(c.widgets.len(), 3);
    assert_eq!(c.widgets[&1].ui.get_skin().radius, 18);
    assert!(c.moves.journal.is_some());
    action(&mut c, "animations", 0);
    assert!(c.panel.global::<UiTheme>().get_reduced_motion());
    c.card_action(1, "fold", 0, None).unwrap();
    c.tick(Instant::now()).unwrap();
    assert_eq!(c.widgets[&1].ui.get_expansion(), 0.);
    assert_eq!(
        c.widgets[&1].placed.unwrap().h,
        selected(&c.screens, &c.layout.cards[0].pos.monitor).physical(44)
    );
}

#[test]
fn the_only_user_created_box_can_be_removed() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout = Layout::desktop_mode_default();
    let id = c.layout.add(Kind::Desktop).unwrap();
    c.selected = id;
    c.rebuild().unwrap();
    c.sync_selection();
    assert!(c.panel.global::<Desk>().get_can_remove());
    action(&mut c, "remove", id as i32);
    assert!(c.layout.cards.is_empty());
}

#[test]
fn editing_rules_updates_targets_and_invalidates_any_previous_preview() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    action(&mut c, "choose-rule", -1);
    let d = c.panel.global::<Desk>();
    d.set_rule_title("笔记".into());
    d.set_pattern("*".into());
    d.set_suffix("md".into());
    d.set_destination(1);
    c.moves.preview = Some(Preview {
        batch: Batch {
            entries: vec![],
            root: "fixture".into(),
        },
        skipped: vec![],
    });
    action(&mut c, "save-rule", 0);
    assert!(c.moves.preview.is_none());
    assert_eq!(c.layout.rules.last().unwrap().target, 2);
    for i in (1..c.layout.rules.len()).rev() {
        action(&mut c, "rule-up", i as i32);
    }
    assert!(c.groups[&2].items.iter().any(|(_, tab)| tab == "笔记"));
    action(&mut c, "delete-rule", 0);
    assert!(!c.groups[&2].items.iter().any(|(_, tab)| tab == "笔记"));
}

#[test]
fn only_desktop_files_can_be_dropped_into_a_visible_desktop_box() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    for (target, path) in [(3, "工作笔记.md"), (1, "D:/outside/工作笔记.md")] {
        c.drop_file(target, path.into()).unwrap();
        assert!(c.layout.pins.is_empty());
    }
    c.drop_file(2, "工作笔记.md".into()).unwrap();
    assert_eq!(c.layout.pins.get("工作笔记.md"), Some(&2));
    assert!(c.groups[&2]
        .items
        .iter()
        .any(|(f, tab)| f.name == "工作笔记.md" && tab == "手动"));
    action(&mut c, "clear-pins", 0);
    assert_eq!(c.groups[&2].items.len(), 4);
}

#[test]
fn a_stale_scan_does_not_replace_a_new_mapping_or_trigger_automatic_moves() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.scan_generation = 12;
    c.event(
        Event::Scanned(11, Snapshot::default(), false),
        Instant::now(),
    )
    .unwrap();
    assert_eq!(c.groups[&1].items.len(), 8);
    c.event(
        Event::Scanned(12, Snapshot::default(), true),
        Instant::now(),
    )
    .unwrap();
    assert_eq!(c.groups[&1].items.len(), 0);
    assert!(c.moves.journal.is_none() && c.moves.preview.is_none());
}

struct Software(Rc<Cell<u64>>);
impl Platform for Software {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> {
        Ok(MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer))
    }
    fn duration_since_start(&self) -> Duration {
        Duration::from_millis(self.0.get())
    }
}

fn frame(window: &slint::Window, name: &str) -> Vec<u8> {
    let pixels = window.take_snapshot().unwrap();
    let bytes = pixels.as_bytes().to_vec();
    assert!(bytes.windows(4).step_by(64).any(|v| v != &bytes[..4]));
    if let Some(dir) = std::env::var_os("GT_WIDGET_SNAPSHOTS") {
        std::fs::create_dir_all(&dir).unwrap();
        image::save_buffer(
            PathBuf::from(dir).join(format!("{name}.png")),
            &bytes,
            pixels.width(),
            pixels.height(),
            image::ColorType::Rgba8,
        )
        .unwrap();
    }
    bytes
}

#[test]
fn software_render_and_pointer_navigation() {
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.system_motion = true;
    c.next_screens = Instant::now() + Duration::from_secs(180);
    c.sync_faces();
    let start = Instant::now();
    let advance = |c: &mut Controller, delta: u64| {
        time.set(time.get() + delta);
        slint::platform::update_timers_and_animations();
        c.tick(start + Duration::from_millis(time.get())).unwrap();
        slint::platform::update_timers_and_animations();
    };
    let w = c.panel.clone_strong();
    w.window().set_size(PhysicalSize::new(1024, 728));
    advance(&mut c, 1);
    advance(&mut c, 320);
    for theme in ["light", "dark"] {
        c.host(AppEvent::Theme(theme.into()), Instant::now())
            .unwrap();
        for i in 0..8 {
            click(w.window(), 90., 120. + 50. * i as f32);
            advance(&mut c, 24);
            advance(&mut c, 260);
            assert_eq!(w.global::<Desk>().get_page(), i);
            frame(w.window(), &format!("{theme}-{i}"));
        }
    }
    click(w.window(), 90., 220.);
    advance(&mut c, 24);
    advance(&mut c, 210);
    click(w.window(), 840., 498.);
    advance(&mut c, 70);
    assert!(
        (62..=68).contains(&c.layout.look.opacity),
        "slider changed opacity to {}",
        c.layout.look.opacity
    );
    click(w.window(), 974., 654.);
    advance(&mut c, 180);
    assert!(!c.layout.look.hover_opaque);
    action(&mut c, "reset-theme", 0);
    click(w.window(), 90., 120.);
    advance(&mut c, 24);
    advance(&mut c, 230);
    let button = PointerEventButton::Left;
    let position = LogicalPosition::new(272., 116.);
    w.window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    advance(&mut c, 180);
    let hover = frame(w.window(), "hover");
    w.window()
        .dispatch_event(WindowEvent::PointerPressed { position, button });
    advance(&mut c, 45);
    let middle = frame(w.window(), "press-mid");
    advance(&mut c, 100);
    let held = frame(w.window(), "press-held");
    assert!(hover != middle && middle != held);
    let outside = LogicalPosition::new(170., 75.);
    w.window()
        .dispatch_event(WindowEvent::PointerMoved { position: outside });
    w.window().dispatch_event(WindowEvent::PointerReleased {
        position: outside,
        button,
    });
    advance(&mut c, 150);
    assert_eq!(
        c.layout.cards.len(),
        3,
        "cancelled press should not add a box"
    );
    click(w.window(), 956., 626.);
    advance(&mut c, 20);
    advance(&mut c, 250);
    assert_eq!(w.global::<Desk>().get_confirm_action(), "remove");
    frame(w.window(), "remove-dialog");
    click(w.window(), 100., 80.);
    advance(&mut c, 210);
    assert!(w.global::<Desk>().get_confirm().is_empty());
    assert_eq!(c.layout.cards.len(), 3);
    w.window().set_size(PhysicalSize::new(900, 590));
    click(w.window(), 90., 120.);
    advance(&mut c, 24);
    advance(&mut c, 225);
    frame(w.window(), "compact");
    for (id, widget) in &c.widgets {
        let card = c.layout.card(*id).unwrap();
        widget.ui.window().set_size(PhysicalSize::new(
            card.pos.width as u32,
            card.pos.height as u32,
        ));
        let bytes = frame(widget.ui.window(), &format!("widget-{id}"));
        assert_eq!(bytes[3], 0, "rounded corners remain transparent");
    }
    assert_eq!(w.global::<Desk>().get_cards().row_count(), 3);
    let widget = c.widgets[&1].ui.clone_strong();
    click(widget.window(), 110., 60.);
    advance(&mut c, 24);
    advance(&mut c, 200);
    assert_eq!(widget.get_data().tab, 1);
    assert_eq!(widget.get_data().files.row_count(), 1);
    click(widget.window(), 330., 22.);
    advance(&mut c, 24);
    advance(&mut c, 215);
    frame(widget.window(), "widget-menu");
    click(widget.window(), 25., 132.);
    advance(&mut c, 30);
    action(&mut c, "title-bottom", 0);
    action(&mut c, "tabs-bottom", 0);
    advance(&mut c, 210);
    frame(widget.window(), "widget-bottom");
    click(w.window(), 267., 115.);
    advance(&mut c, 25);
    assert_eq!(c.layout.cards.len(), 4);
    c.layout = Layout::desktop_mode_default();
    c.selected = 0;
    c.rebuild().unwrap();
    c.form();
    w.window().set_size(PhysicalSize::new(1024, 728));
    for theme in ["light", "dark"] {
        c.host(AppEvent::Theme(theme.into()), Instant::now())
            .unwrap();
        for i in [0, 1, 2] {
            click(w.window(), 90., 120. + 50. * i as f32);
            advance(&mut c, 24);
            advance(&mut c, 220);
            frame(w.window(), &format!("empty-{theme}-{i}"));
        }
    }
}

#[cfg(windows)]
#[test]
fn confirm_and_cancel_send_only_the_selected_subset_to_the_worker() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    for name in ["one.txt", "two.txt"] {
        std::fs::write(tmp.path().join(name), name).unwrap();
    }
    let plan = crate::transfer::preview(tmp.path(), &c.layout).unwrap();
    let (jobs, received) = std::sync::mpsc::channel();
    c.io.jobs = jobs;
    c.preview = false;
    c.event(Event::Prepared(plan), Instant::now()).unwrap();
    action(&mut c, "include", 0);
    assert_eq!(c.panel.global::<Desk>().get_checked_count(), 1);
    action(&mut c, "cancel-transfer", 0);
    action(&mut c, "move", 0);
    assert!(received.try_recv().is_err());
    let plan = crate::transfer::preview(tmp.path(), &c.layout).unwrap();
    c.event(Event::Prepared(plan), Instant::now()).unwrap();
    action(&mut c, "include", 0);
    action(&mut c, "move", 0);
    action(&mut c, "move", 0);
    let Job::Move(batch, false) = received.try_recv().unwrap() else {
        panic!("unexpected worker job");
    };
    assert_eq!(batch.entries.len(), 1);
    assert_eq!(batch.entries[0].name, "two.txt");
    assert!(received.try_recv().is_err());
    assert!(!tmp.path().join(crate::organizer::ARCHIVE).exists());
}

#[cfg(windows)]
#[test]
fn pointer_confirmation_moves_and_undoes_only_the_checked_files_in_a_fixture() {
    use std::fs;
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    // The request queue is owned by this test. Neither the real host nor the user's
    // known desktop folder is consulted, including on confirmation and undo.
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    for name in ["报表.xlsx", "预览.png", ".隐藏文件"] {
        fs::write(root.join(name), name).unwrap();
    }
    let (jobs, received) = std::sync::mpsc::channel();
    let start = Instant::now();
    let panel = c.panel.clone_strong();
    let d = panel.global::<Desk>();
    panel.window().set_size(PhysicalSize::new(1024, 728));
    c.io.jobs = jobs;
    c.preview = false;
    c.cards = cards::Catalog::default();
    c.last_day = platform::clock().day;
    c.next_clock = start + Duration::from_secs(120);
    c.next_screens = start + Duration::from_secs(120);
    d.set_offline(false);
    d.set_root_folder("隔离测试目录".into());
    d.set_status("虚拟分组已启用，桌面文件仍在原处。".into());
    c.layout.options.watch = false;
    let tap = |c: &mut Controller, x: f32, y: f32| {
        click(panel.window(), x, y);
        for ms in [24, 24, 250] {
            time.set(time.get() + ms);
            slint::platform::update_timers_and_animations();
            c.tick(start + Duration::from_millis(time.get())).unwrap();
        }
    };
    tap(&mut c, 75., 372.);
    assert_eq!(d.get_page(), 5);
    tap(&mut c, 258., 251.);
    let Job::Preview(layout) = received.try_recv().unwrap() else {
        panic!("preview expected");
    };
    let preview = crate::transfer::preview(root, &layout).unwrap();
    assert_eq!(preview.skipped.len(), 1);
    c.event(Event::Prepared(preview), start).unwrap();
    frame(panel.window(), "move-initial");
    assert_eq!(d.get_checked_count(), 2);
    tap(&mut c, 235., 365.);
    assert_eq!(d.get_checked_count(), 1);
    frame(panel.window(), "move-selected");
    tap(&mut c, 264., 251.);
    assert_eq!(d.get_confirm_action(), "move");
    frame(panel.window(), "move-confirm");
    assert!(received.try_recv().is_err());
    tap(&mut c, 591., 421.);
    assert!(d.get_confirm().is_empty());
    assert!(received.try_recv().is_err());
    assert!(!root.join(crate::organizer::ARCHIVE).exists());
    tap(&mut c, 264., 251.);
    tap(&mut c, 660., 420.);
    let Job::Move(batch, false) = received.try_recv().unwrap() else {
        panic!("confirmed batch expected");
    };
    assert_eq!(batch.entries.len(), 1);
    let mut log = vec![];
    let report = crate::transfer::execute(root, &batch, false, |v| {
        log = serde_json::to_vec(&v).unwrap();
        Ok(())
    })
    .unwrap();
    assert_eq!(report.done, 1);
    assert_eq!(
        fs::read_to_string(root.join("报表.xlsx")).unwrap(),
        "报表.xlsx"
    );
    assert!(!root.join("预览.png").exists());
    c.event(Event::Transferred(report, false), start).unwrap();
    assert_eq!(d.get_step(), "undo");
    frame(panel.window(), "move-undo");
    tap(&mut c, 251., 251.);
    assert_eq!(d.get_confirm_action(), "undo");
    tap(&mut c, 674., 420.);
    let Job::Move(undo, true) = received.try_recv().unwrap() else {
        panic!("undo expected");
    };
    assert_eq!(undo, serde_json::from_slice::<Batch>(&log).unwrap());
    let report = crate::transfer::execute(root, &undo, true, |v| {
        log = serde_json::to_vec(&v).unwrap();
        Ok(())
    })
    .unwrap();
    assert_eq!(report.done, 1);
    assert_eq!(log, b"null");
    assert_eq!(
        fs::read_to_string(root.join("预览.png")).unwrap(),
        "预览.png"
    );
    c.event(Event::Transferred(report, true), start).unwrap();
    assert_eq!(d.get_step(), "idle");
}

#[test]
fn first_card_of_every_kind_can_be_saved_restored_and_removed() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let temporary = tempfile::tempdir().unwrap();
    for (command, kind) in [
        ("add-extension", Kind::Plugin),
        ("add-box", Kind::Desktop),
        ("add-folder", Kind::Folder),
    ] {
        c.layout = Layout::desktop_mode_default();
        c.selected = 0;
        c.rebuild().unwrap();
        if kind == Kind::Folder {
            c.assign_path(Picker::Folder(None), temporary.path().to_owned())
                .unwrap();
        } else {
            action(&mut c, command, 0);
        }
        let current = c.selected;
        assert_ne!(current, 0);
        assert_eq!(c.layout.card(current).unwrap().kind, kind);
        if kind == Kind::Plugin {
            c.panel_action("save-note", 0, "周一\n周二", Instant::now())
                .unwrap();
        }
        let restored: Layout =
            serde_json::from_slice(&serde_json::to_vec(&c.layout).unwrap()).unwrap();
        restored.validate().unwrap();
        assert_eq!(restored.selection(), current);
        assert_eq!(restored, c.layout);
        action(&mut c, "remove", current as i32);
        assert_eq!(c.selected, 0);
        assert!(c.widgets.is_empty());
        assert_eq!(c.panel.global::<Desk>().get_card().id, 0);
    }
}

#[test]
fn first_box_and_a_drop_racing_the_first_scan_use_only_the_fresh_desktop() {
    use crate::watch::Command;
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout = Layout::desktop_mode_default();
    c.rebuild().unwrap();
    let root = tempfile::tempdir().unwrap();
    c.desktop = Some(root.path().to_owned());
    c.preview = false;
    let (scan, jobs) = std::sync::mpsc::channel();
    c.io.scans = scan;
    action(&mut c, "add-box", 0);
    let id = c.selected;
    assert!(c.panel.global::<Desk>().get_summary().contains("已收纳 0"));
    let Command::Scan(first) = jobs.try_recv().unwrap() else {
        panic!("initial scan")
    };
    assert_eq!(first.root.as_deref(), Some(root.path()));
    let file = root.path().join("刚创建.txt");
    std::fs::write(&file, "fixture").unwrap();
    c.queue_drop(
        id,
        vec![
            file.clone(),
            root.path().join("missing.txt"),
            "C:/outside/file".into(),
        ],
    )
    .unwrap();
    c.event(
        Event::Scanned(first.generation, Snapshot::default(), true),
        Instant::now(),
    )
    .unwrap();
    assert!(c.layout.pins.is_empty());
    let Command::Scan(second) = jobs.try_recv().unwrap() else {
        panic!("drop rescan")
    };
    let snapshot = crate::organizer::scan(
        second.root.as_deref(),
        second.shared_root.as_deref(),
        &second.folders,
    );
    c.event(
        Event::Scanned(second.generation, snapshot, true),
        Instant::now(),
    )
    .unwrap();
    assert_eq!(c.layout.pins.len(), 1);
    assert_eq!(c.layout.pins["刚创建.txt"], id);
    assert!(c.panel.global::<Desk>().get_summary().contains("已收纳 1"));
    assert_eq!(std::fs::read_to_string(file).unwrap(), "fixture");
    action(&mut c, "remove", id as i32);
    assert!(matches!(jobs.try_recv(), Ok(Command::Pause)));
    assert!(c.snapshot.desktop.entries.is_empty());
}

#[cfg(windows)]
#[test]
fn public_desktop_drop_moves_only_that_icon_and_can_return_it() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout = Layout::desktop_mode_default();
    let target = c.layout.add(Kind::Desktop).unwrap();
    let personal = tempfile::tempdir().unwrap();
    let shared = tempfile::tempdir().unwrap();
    let name = "Cakewalk Product Center.lnk";
    let local_icon = personal.path().join(name);
    let shared_icon = shared.path().join(name);
    std::fs::write(&local_icon, "private").unwrap();
    std::fs::write(&shared_icon, "common").unwrap();
    c.desktop = Some(personal.path().to_owned());
    c.shared_desktop = Some(shared.path().to_owned());
    c.snapshot = crate::organizer::scan(Some(personal.path()), Some(shared.path()), &[]);
    c.rebuild().unwrap();
    assert_eq!(c.snapshot.unfiled(&c.layout).items.len(), 2);

    let (scan, jobs) = std::sync::mpsc::channel();
    c.io.scans = scan;
    c.preview = false;
    c.queue_drop(target, vec![shared_icon.clone()]).unwrap();
    let crate::watch::Command::Scan(scan) = jobs.try_recv().unwrap() else {
        panic!("expected scan")
    };
    assert_eq!(scan.shared_root.as_deref(), Some(shared.path()));
    c.event(
        Event::Scanned(scan.generation, c.snapshot.clone(), true),
        Instant::now(),
    )
    .unwrap();
    assert_eq!(c.layout.pins.get(&format!("public:{name}")), Some(&target));
    assert!(!c.layout.pins.contains_key(name));
    assert_eq!(c.groups[&target].items[0].0.path, shared_icon);
    assert!(!c.widgets.contains_key(&0));
    assert!(!c.groups.contains_key(&0));
    let unfiled = c.snapshot.unfiled(&c.layout);
    assert_eq!(unfiled.items.len(), 1);
    assert_eq!(unfiled.items[0].0.path, local_icon);
    assert_eq!(
        c.widgets[&target]
            .ui
            .get_data()
            .files
            .row_data(0)
            .unwrap()
            .name,
        "Cakewalk Product Center"
    );

    c.drop_file(0, shared_icon.clone()).unwrap();
    assert!(c.groups[&target].items.is_empty());
    assert_eq!(c.snapshot.unfiled(&c.layout).items.len(), 2);
    assert_eq!(std::fs::read_to_string(local_icon).unwrap(), "private");
    assert_eq!(std::fs::read_to_string(shared_icon).unwrap(), "common");
    assert_eq!(c.layout.pins.get(&format!("public:{name}")), Some(&0));
    c.layout.remove(target).unwrap();
    assert!(c.layout.pins.is_empty());
}

#[test]
fn icon_bitmap_sizes_do_not_overflow_their_tiles() {
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time))).unwrap();
    let card = crate::CardWindow::new().unwrap();
    card.window().set_size(PhysicalSize::new(352, 296));
    card.global::<crate::UiTheme>().set_reduced_motion(true);
    let (tx, _) = std::sync::mpsc::channel();
    let mut images = Images::new(tx, true);
    card.set_skin(images.skin(&Look::default()));
    let tile = |size, rgb: [u8; 3]| {
        let pixels = slint::SharedPixelBuffer::clone_from_slice(
            &[rgb[0], rgb[1], rgb[2], 255].repeat(size as usize * size as usize),
            size,
            size,
        );
        crate::FileTile {
            name: "测试图标.lnk".into(),
            icon: slint::Image::from_rgba8(pixels),
            has_icon: true,
            ..Default::default()
        }
    };
    let colors = [[248, 13, 144], [12, 216, 248], [246, 245, 11]];
    card.set_data(crate::Face {
        title: "收纳盒".into(),
        kind: "desktop".into(),
        row_height: 70,
        count: 5,
        files: view::model([
            tile(256, colors[0]),
            tile(48, colors[1]),
            crate::FileTile::default(),
            crate::FileTile::default(),
            tile(96, colors[2]),
        ]),
        ..Default::default()
    });
    card.show().unwrap();
    let pixels = frame(card.window(), "bounded-shell-icons");
    let mut boxes = Vec::new();
    for color in colors {
        let points = pixels
            .as_chunks::<4>()
            .0
            .iter()
            .enumerate()
            .filter(|(_, pix)| pix[..3] == color)
            .map(|(index, _)| (index % 352, index / 352))
            .collect::<Vec<_>>();
        let left = points.iter().map(|p| p.0).min().unwrap();
        let top = points.iter().map(|p| p.1).min().unwrap();
        let width = points.iter().map(|p| p.0).max().unwrap() - left + 1;
        let height = points.iter().map(|p| p.1).max().unwrap() - top + 1;
        assert!(
            (33..=35).contains(&width) && (33..=35).contains(&height),
            "unexpected icon size {width} x {height}"
        );
        boxes.push((left, top));
    }
    assert_eq!(boxes[0].1, boxes[1].1);
    assert!(boxes[1].0 > boxes[0].0 + 34);
    assert_eq!(boxes[0].0, boxes[2].0);
    assert_eq!(boxes[2].1 - boxes[0].1, 70);
}

#[test]
fn card_menu_dissolves_the_clicked_box_and_releases_overlapping_rules() {
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout.options.animations = false;
    c.panel.hide().unwrap();
    c.selected = 1;
    let target = 2;
    c.layout.rules.push(Rule::new("其他快捷方式", ".lnk", 1));
    c.rebuild().unwrap();
    let card = c.widgets[&target].ui.clone_strong();
    card.show().unwrap();
    card.set_hovered(true);
    card.window().set_size(PhysicalSize::new(352, 296));
    assert_eq!(c.groups[&target].items.len(), 4);
    click(card.window(), 330., 22.);
    time.set(240);
    slint::platform::update_timers_and_animations();
    frame(card.window(), "dissolve-box-menu");
    click(card.window(), 273., 231.);
    let event =
        c.io.rx
            .try_iter()
            .find(|e| matches!(e, Event::Card(2, key, ..) if key == "ask-dissolve-box"))
            .expect("dissolve menu action");
    c.event(event, Instant::now()).unwrap();
    assert!(!c.panel.window().is_visible());
    assert!(c.panel.global::<Desk>().get_confirm().is_empty());
    let prompt = c.dissolve.as_ref().unwrap().ui.clone_strong();
    assert!(prompt.window().is_visible());
    assert_eq!(prompt.get_box_name(), c.layout.card(target).unwrap().title);
    prompt.window().set_size(PhysicalSize::new(384, 182));
    frame(prompt.window(), "dissolve-prompt");
    assert!(
        c.layout.card(target).is_some(),
        "menu opens confirmation before changing layout"
    );
    let before = c.layout.clone();
    click(prompt.window(), 223., 146.);
    c.poll_dissolve().unwrap();
    assert!(c.dissolve.is_none());
    assert_eq!(c.layout, before);
    assert!(!c.panel.window().is_visible());
    c.card_action(target, "ask-dissolve-box", 0, None).unwrap();
    let prompt = c.dissolve.as_ref().unwrap().ui.clone_strong();
    prompt.window().set_size(PhysicalSize::new(384, 182));
    click(prompt.window(), 318., 146.);
    c.poll_dissolve().unwrap();
    assert!(c.dissolve.is_none());
    assert!(!c.panel.window().is_visible());
    assert_eq!(c.selected, 1);
    assert!(c.layout.card(target).is_none());
    assert!(c.layout.rules.iter().all(|rule| rule.target != target));
    assert_eq!(c.snapshot.unfiled(&c.layout).items.len(), 4);
    assert_eq!(c.groups[&1].items.len(), 8);
}

#[test]
fn dissolve_preserves_archived_files_and_restores_ordinary_items_to_desktop() {
    let mut layout = Layout::desktop_mode_default();
    let first = layout.add(Kind::Desktop).unwrap();
    let last = layout.add(Kind::Desktop).unwrap();
    let root = tempfile::tempdir().unwrap();
    let original = root.path().join("个人.txt");
    std::fs::write(&original, "personal").unwrap();
    let archive = root
        .path()
        .join(crate::organizer::ARCHIVE)
        .join(format!("盒子 {first} · 测试"));
    std::fs::create_dir_all(&archive).unwrap();
    let archived = archive.join("实移.txt");
    std::fs::write(&archived, "archived").unwrap();
    layout.pins.insert("个人.txt".into(), first);
    let snapshot = crate::organizer::scan(Some(root.path()), None, &[]);
    snapshot.dissolve_box(&mut layout, first).unwrap();
    assert_eq!(snapshot.unfiled(&layout).items.len(), 2);
    assert_eq!(std::fs::read_to_string(&original).unwrap(), "personal");
    assert_eq!(std::fs::read_to_string(&archived).unwrap(), "archived");
    let saved: Layout = serde_json::from_slice(&serde_json::to_vec(&layout).unwrap()).unwrap();
    assert_eq!(snapshot.unfiled(&saved).items.len(), 2);
    snapshot.dissolve_box(&mut layout, last).unwrap();
    assert_eq!(layout.fallback(), 0);
    layout.validate().unwrap();
}

#[test]
fn folder_only_scan_is_confined_and_navigation_can_return_home() {
    use crate::watch::Command;
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout = Layout::desktop_mode_default();
    c.rebuild().unwrap();
    c.preview = false;
    let desktop = tempfile::tempdir().unwrap();
    let root = tempfile::tempdir().unwrap();
    let sub = root.path().join("子目录");
    std::fs::create_dir(&sub).unwrap();
    std::fs::write(sub.join("读我.txt"), "contents").unwrap();
    c.desktop = Some(desktop.path().to_owned());
    let (scan, requests) = std::sync::mpsc::channel();
    c.io.scans = scan;
    c.assign_path(Picker::Folder(None), root.path().to_owned())
        .unwrap();
    let id = c.selected;
    let complete = |c: &mut Controller, dir: &std::path::Path| {
        let Command::Scan(job) = requests.try_recv().unwrap() else {
            panic!("scan expected")
        };
        assert!(job.root.is_none());
        assert_eq!(job.folders[0].2, dir);
        let snap = crate::organizer::scan(
            job.root.as_deref(),
            job.shared_root.as_deref(),
            &job.folders,
        );
        c.event(Event::Scanned(job.generation, snap, true), Instant::now())
            .unwrap();
    };
    complete(&mut c, root.path());
    c.card_action(id, "open-file", 0, None).unwrap();
    complete(&mut c, &sub);
    assert!(c.widgets[&id].ui.get_data().can_back);
    assert_eq!(c.widgets[&id].nav.visible.get(0).unwrap().name, "读我.txt");
    c.card_action(id, "back", 0, None).unwrap();
    complete(&mut c, root.path());
    c.card_action(id, "back", 0, None).unwrap();
    assert!(requests.try_recv().is_err());
    assert!(!c.widgets[&id].ui.get_data().can_back);
}

#[test]
fn first_run_presets_and_wheel_over_icons_use_one_continuous_grid() {
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout = Layout::desktop_mode_default();
    c.layout.options.animations = false;
    c.selected = 0;
    c.rebuild().unwrap();
    c.panel.window().set_size(PhysicalSize::new(1024, 728));
    let now = Instant::now();
    for i in 0..100 {
        let name = format!("report-{i:03}.txt");
        let mut item = c.snapshot.desktop.entries[1].clone();
        item.path = name.clone().into();
        item.name = name;
        c.snapshot.desktop.entries.push(item);
    }
    frame(c.panel.window(), "first-run");
    click(c.panel.window(), 937., 441.);
    c.tick(now).unwrap();
    assert_eq!(c.layout.rules.len(), 6);
    assert_eq!(c.layout.cards.len(), 2);
    let id = c.selected;
    let card = c.widgets[&id].ui.clone_strong();
    card.window().set_size(PhysicalSize::new(352, 296));
    frame(card.window(), "grid-start");
    let position = LogicalPosition::new(42., 121.);
    card.window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    for _ in 0..4 {
        card.window().dispatch_event(WindowEvent::PointerScrolled {
            position,
            delta_x: 0.,
            delta_y: -120.,
        });
        time.set(time.get() + 120);
        slint::platform::update_timers_and_animations();
        c.tick(now + Duration::from_millis(time.get())).unwrap();
    }
    frame(card.window(), "grid-scrolled");
    assert!(card.get_scroll_offset() < -100.);
    assert!(c.widgets[&id].nav.first > 0);
    assert_eq!(card.get_data().files.row_count(), 108);
    c.card_action(id, "tab", 1, None).unwrap();
    slint::platform::update_timers_and_animations();
    frame(card.window(), "grid-filtered");
    assert_eq!(card.get_scroll_offset(), 0.);
    assert_eq!(card.get_data().files.row_count(), 1);
}

#[test]
fn manual_picker_preserves_filtered_choices_and_never_accepts_stale_positions() {
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout.options.animations = false;
    c.sync_faces();
    let panel = c.panel.clone_strong();
    let d = panel.global::<Desk>();
    panel.window().set_size(PhysicalSize::new(1024, 728));
    let now = Instant::now();
    let update = |c: &mut Controller| {
        time.set(time.get() + 260);
        slint::platform::update_timers_and_animations();
        c.tick(now + Duration::from_millis(time.get())).unwrap();
        slint::platform::update_timers_and_animations();
    };
    update(&mut c);
    frame(panel.window(), "assign-start");
    click(panel.window(), 488., 574.);
    update(&mut c);
    assert!(d.get_assigning());
    assert_eq!(d.get_choices().row_count(), 12);
    frame(panel.window(), "assign-dialog");
    click(panel.window(), 367., 271.);
    update(&mut c);
    assert_eq!(d.get_assigned(), 1);
    action(&mut c, "cancel-assign", 0);
    assert!(c.layout.pins.is_empty());
    action(&mut c, "assign", 0);
    c.assign_action("filter-assign", 0, ".LNK").unwrap();
    assert_eq!(d.get_choices().row_count(), 4);
    action(&mut c, "select-results", 1);
    c.assign_action("filter-assign", 0, ".pdf").unwrap();
    c.assign_action("mark-assign", 0, "不存在").unwrap();
    assert_eq!(d.get_assigned(), 4);
    c.assign_action("mark-assign", 0, "阅读清单.pdf").unwrap();
    assert_eq!(d.get_assigned(), 5);
    c.snapshot
        .desktop
        .entries
        .retain(|f| f.name != "阅读清单.pdf");
    action(&mut c, "apply-assign", 0);
    assert_eq!(c.layout.pins.len(), 4);
    assert!(c.layout.pins.values().all(|target| *target == 1));
    assert!(c.groups[&2].items.is_empty());
    assert!(!d.get_assigning());
    action(&mut c, "assign", 0);
    action(&mut c, "select-results", 0);
    action(&mut c, "apply-assign", 0);
    assert!(c.layout.pins.is_empty());
    assert_eq!(c.groups[&2].items.len(), 4);
}

#[test]
fn dragging_and_resizing_respect_dpi_edges_and_locks() {
    use crate::placement::Rect;
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.screens = vec![
        Screen {
            id: "main".into(),
            ..Default::default()
        },
        Screen {
            id: "upper".into(),
            work: Rect {
                x: 0,
                y: -1440,
                w: 2560,
                h: 1440,
            },
            scale: 1.5,
            primary: false,
        },
    ];
    c.arrange(true);
    let initial = c.screens[0].fit(&c.layout.card(1).unwrap().pos, true);
    let start = Point {
        x: initial.x + 20,
        y: initial.y + 10,
    };
    c.card_action(1, "move", 0, Some(start)).unwrap();
    c.drag_to(Some(Point { x: 33, y: -1423 }), true).unwrap();
    c.drag_to(Some(Point { x: 33, y: -1423 }), false).unwrap();
    let pos = &c.layout.card(1).unwrap().pos;
    assert_eq!(pos.monitor, "upper");
    assert_eq!((pos.x, pos.y, pos.width), (0, 0, 352));
    let rect = c.screens[1].fit(pos, true);
    let grip = Point {
        x: rect.x + rect.w - 6,
        y: rect.y + rect.h - 6,
    };
    c.card_action(1, "size", 0, Some(grip)).unwrap();
    c.drag_to(
        Some(Point {
            x: grip.x + 150,
            y: grip.y + 90,
        }),
        false,
    )
    .unwrap();
    let resized = c.layout.card(1).unwrap().pos.clone();
    assert_eq!((resized.width, resized.height), (452, 394));
    c.card_action(1, "lock", 0, None).unwrap();
    for key in ["move", "size"] {
        c.card_action(1, key, 0, Some(grip)).unwrap();
        assert!(c.drag.is_none());
    }
    c.arrange(true);
    assert_eq!(c.layout.card(1).unwrap().pos, resized);
    c.layout.validate().unwrap();
}

#[test]
fn title_drag_combines_boxes_and_keeps_rules_and_membership_through_switch_and_detach() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.screens = vec![Screen::default()];
    for (id, x, y) in [(1, 0, 0), (2, 600, 120)] {
        let card = c.layout.card_mut(id).unwrap();
        (card.pos.x, card.pos.y) = (x, y);
        c.widgets.get_mut(&id).unwrap().placed = Some(c.screens[0].fit(&card.pos, false));
    }
    c.layout.pins.insert("example.lnk".into(), 1);
    let rules = c.layout.rules.clone();
    let start = Point { x: 28, y: 20 };
    let over_body = Point { x: 628, y: 254 };
    let over_title = Point { x: 628, y: 140 };
    c.card_action(1, "move", 0, Some(start)).unwrap();
    c.drag_to(Some(over_body), true).unwrap();
    assert!(!c.widgets[&2].ui.get_drop_target());
    c.drag_to(Some(over_title), true).unwrap();
    assert!(c.widgets[&2].ui.get_drop_target());
    c.drag_to(Some(over_title), false).unwrap();
    assert!(c.layout.shown(c.layout.card(2).unwrap()));
    assert!(!c.layout.shown(c.layout.card(1).unwrap()));
    assert_eq!(c.widgets[&2].ui.get_data().box_tabs.row_count(), 2);
    assert_eq!(c.layout.card(1).unwrap().pos, c.layout.card(2).unwrap().pos);
    let saved: Layout = serde_json::from_slice(&serde_json::to_vec(&c.layout).unwrap()).unwrap();
    assert_eq!(saved.box_stacks, c.layout.box_stacks);
    c.activate_box(2, 1).unwrap();
    assert!(c.layout.shown(c.layout.card(1).unwrap()));
    c.detach_box(1).unwrap();
    assert!(c.layout.box_stacks.is_empty());
    assert_ne!(c.layout.card(1).unwrap().pos, c.layout.card(2).unwrap().pos);
    assert_eq!(c.layout.rules, rules);
    assert_eq!(c.layout.pins.get("example.lnk"), Some(&1));
    c.layout.validate().unwrap();
}

#[test]
fn card_appearance_follows_host_until_overridden_and_box_hover_is_independent() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.host(AppEvent::Theme("dark".into()), Instant::now())
        .unwrap();
    c.host(AppEvent::SurfaceMode("acrylic".into()), Instant::now())
        .unwrap();
    assert!(c.widgets[&1].ui.get_skin().dark);
    assert!(c.widgets[&2].ui.get_skin().acrylic);
    action(&mut c, "choose", 0);
    action(&mut c, "scope", 1);
    action(&mut c, "color-mode", 1);
    action(&mut c, "material", 1);
    let skin = c.widgets[&1].ui.get_skin();
    assert!(!skin.dark && !skin.acrylic);
    assert_ne!(skin.background, c.widgets[&2].ui.get_skin().background);
    action(&mut c, "box-hover-expand", 2);
    assert_eq!(c.layout.card(1).unwrap().hover_expand, Some(false));
    assert_eq!(c.layout.card(2).unwrap().hover_expand, None);
    action(&mut c, "box-hover-expand", 1);
    assert_eq!(c.layout.card(1).unwrap().hover_expand, Some(true));
    action(&mut c, "box-hover-expand", 0);
    assert_eq!(c.layout.card(1).unwrap().hover_expand, None);
    c.host(AppEvent::SurfaceMode("normal".into()), Instant::now())
        .unwrap();
    assert!(!c.widgets[&2].ui.get_skin().acrylic);
}
#[test]
fn stale_open_capture_loss_and_failed_restore_leave_state_untouched() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let now = Instant::now();
    let id = c.layout.selection();
    let before = c.layout.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    c.io.jobs = tx;
    c.preview = false;
    c.event(
        Event::FileAction(id, "open-file".into(), 0, "removed.txt".into(), None),
        now,
    )
    .unwrap();
    assert!(rx.try_recv().is_err());
    c.card_action(id, "move", 0, Some(Point { x: 1, y: 2 }))
        .unwrap();
    c.drag_to(Some(Point { x: 340, y: 340 }), true).unwrap();
    assert_ne!(c.layout, before);
    c.cancel_drag();
    assert_eq!(c.layout, before);
    c.history
        .add(&Layout::desktop_mode_default(), &platform::clock(), false)
        .unwrap();
    let backup = c.history.0[0].id;
    action(&mut c, "restore", backup);
    assert!(matches!(rx.try_recv(), Ok(Job::Apply(..))));
    c.event(Event::Message("写入失败".into(), true), now)
        .unwrap();
    assert_eq!(c.layout, before);
    assert!(!c.busy);
}

#[test]
fn auto_arrange_uses_another_work_area_before_covering_a_locked_box() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout = Layout::desktop_mode_default();
    c.screens = vec![
        Screen {
            id: "one".into(),
            work: crate::placement::Rect {
                x: 0,
                y: 0,
                w: 400,
                h: 345,
            },
            scale: 1.,
            primary: true,
        },
        Screen {
            id: "two".into(),
            work: crate::placement::Rect {
                x: -800,
                y: -500,
                w: 800,
                h: 700,
            },
            scale: 1.5,
            primary: false,
        },
    ];
    let a = c.layout.add(Kind::Desktop).unwrap();
    c.arrange(false);
    let first = c.layout.card_mut(a).unwrap();
    first.locked = true;
    let fixed = first.pos.clone();
    let b = c.layout.add(Kind::Desktop).unwrap();
    c.arrange(true);
    assert_eq!(c.layout.card(a).unwrap().pos, fixed);
    assert_eq!(c.layout.card(b).unwrap().pos.monitor, "two");
}

#[test]
fn hosted_cards_render_bounded_actions_and_keep_provider_identity() {
    use serde_json::json;
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout = Layout::desktop_mode_default();
    c.layout.options.animations = false;
    c.rebuild().unwrap();
    let provider = json!({"key":"third.party/widget","installedAt":"a","pluginName":"Example",
        "widget":{"id":"widget","title":"播放控制","size":{"colSpan":4,"rowSpan":2},
        "minSize":{"colSpan":4,"rowSpan":2},"maxSize":{"colSpan":6,"rowSpan":4},
        "card":{"initial":{"message":"测试播放器"},"actions":[{"id":"previous","label":"上一项"},{"id":"play","label":"播放"},{"id":"next","label":"下一项"}]}}});
    let catalog = |epoch: &str| json!({"op":"catalog","epoch":epoch,"workspace":"a","providers":[provider.clone()]});
    c.card_query(&catalog("test")).unwrap();
    let pin = c
        .card_query(&json!({"op":"pin","epoch":"test","key":"third.party/widget"}))
        .unwrap();
    let instance = &pin["instanceId"];
    assert_eq!(pin["instances"][0]["instance"]["bounds"]["width"], 336);
    let id = c.selected;
    let ui = c.widgets[&id].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(336, 194));
    ui.show().unwrap();
    time.set(320);
    slint::platform::update_timers_and_animations();
    frame(ui.window(), "hosted-actions");
    let actions = Rc::new(std::cell::RefCell::new(Vec::new()));
    let sink = actions.clone();
    ui.on_action(move |key, i| {
        if key == "extension-action" {
            sink.borrow_mut().push(i)
        }
    });
    for x in [60., 167., 274.] {
        click(ui.window(), x, 157.);
    }
    assert_eq!(*actions.borrow(), [0, 1, 2]);
    let update = json!({"op":"update","epoch":"test","instanceId":instance,"patch":{"bounds":{"width":1200,"height":120},"appearance":{"customColor":"#1C3044","opacity":86},"clickThrough":true}});
    let row = c.card_query(&update).unwrap();
    assert_eq!(row["instances"][0]["instance"]["bounds"]["width"], 504);
    assert_eq!(row["instances"][0]["instance"]["bounds"]["height"], 194);
    assert!(ui.get_data().click_through);
    c.card_query(&json!({"op":"render","epoch":"test","instanceId":instance,"view":{"rows":[{"label":"已完成","value":"9/10","progress":90}]},"busy":false})).unwrap();
    frame(ui.window(), "hosted-meter");
    assert_eq!(ui.get_content().rows.row_count(), 1);
    c.card_query(&json!({"op":"catalog","epoch":"off","workspace":"a","providers":[]}))
        .unwrap();
    assert!(!ui.window().is_visible());
    assert!(!ui.get_content().available);
    assert!(c.card_query(&update).is_err());
    assert!(c.add_card("third.party/widget").is_err());
    let mut replacement = catalog("again");
    replacement["providers"][0]["installedAt"] = json!("new");
    assert!(c.card_query(&replacement).unwrap()["instances"]
        .as_array()
        .unwrap()
        .is_empty());
    let active = c.card_query(&catalog("restored")).unwrap();
    assert_eq!(active["instances"][0]["instance"]["instanceId"], *instance);
    assert_eq!(
        active["instances"][0]["instance"]["appearance"]["customColor"],
        "#1C3044"
    );
    let removed = c
        .card_query(&json!({"op":"unpin","epoch":"restored","instanceId":instance}))
        .unwrap();
    assert!(removed["instances"].as_array().unwrap().is_empty());
}

#[test]
fn legacy_cards_need_an_approved_provider_before_showing() {
    use serde_json::json;
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let mut layout = Layout::desktop_mode_default();
    for kind in [Kind::Wallpaper, Kind::Resources, Kind::Clock, Kind::Note] {
        let id = layout.add(kind).unwrap();
        if kind == Kind::Note {
            layout.card_mut(id).unwrap().note = "原来的文字".into();
        }
    }
    let old = layout.clone();
    c.replace(layout).unwrap();
    c.tick(Instant::now()).unwrap();
    for (old, card) in old.cards.iter().zip(&c.layout.cards) {
        assert_eq!(card.kind, Kind::Plugin);
        assert_eq!(old.title, card.title);
        assert_eq!(old.note, card.note);
        assert!(!c.widgets[&card.id].ui.window().is_visible());
    }
    let result = c
        .card_query(&json!({"op":"catalog","workspace":"work","epoch":"host",
        "providers":[{"key":"guyantools.desktop-notes/note","installedAt":"one","pluginName":"便签",
        "widget":{"id":"note","title":"便签","card":{"textLabel":"正文"}}}]}))
        .unwrap();
    assert_eq!(result["instances"].as_array().unwrap().len(), 1);
    assert_eq!(result["instances"][0]["instance"]["text"], "原来的文字");
    let old_instance = &result["instances"][0]["instance"]["instanceId"];
    let id = c.layout.cards.last().unwrap().id;
    let mut reinstall = json!({"op":"catalog","workspace":"another","epoch":"replacement",
        "providers":[{"key":"guyantools.desktop-notes/note","installedAt":"two","pluginName":"新安装的插件",
        "widget":{"id":"note","title":"便签","card":{"textLabel":"正文"}}}]});
    assert_eq!(c.card_query(&reinstall).unwrap()["instances"], json!([]));
    assert!(c.reconnect_card(id).is_err());
    reinstall["workspace"] = json!("work");
    assert_eq!(c.card_query(&reinstall).unwrap()["instances"], json!([]));
    assert!(c
        .card_query(
            &json!({"op":"reconnect-extension","epoch":"replacement","instanceId":old_instance})
        )
        .is_err());
    assert!(c.card_query(&json!({"op":"render","epoch":"replacement","instanceId":old_instance,"busy":false,"view":{}})).is_err());
    c.reconnect_card(id).unwrap();
    let restored = c.layout.card(id).unwrap();
    assert_eq!(restored.note, "原来的文字");
    let new_binding = restored.plugin.as_ref().unwrap();
    assert_eq!(new_binding.installed_at, "two");
    assert_ne!(&json!(new_binding.instance_id), old_instance);
    assert!(c.reconnect_card(id).is_err());
    c.layout.validate().unwrap();
}
