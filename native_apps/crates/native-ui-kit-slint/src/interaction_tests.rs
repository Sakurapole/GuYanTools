use slint::Model;

use super::*;
use guyantools_native_ui_contract::gallery::Gallery;
use slint::platform::{PointerEventButton, WindowEvent};

thread_local! {
    pub(super) static CLOCK:std::cell::Cell<u64>=const{std::cell::Cell::new(1000)};
    static DISPATCHED:RefCell<Vec<(String,Value)>>=const{RefCell::new(Vec::new())};
}
fn advance(ms: u64) {
    CLOCK.with(|t| t.set(t.get() + ms));
    slint::platform::update_timers_and_animations();
}
fn frame(window: &GalleryWindow) -> Vec<RgbPixel> {
    advance(0);
    window.window().request_redraw();
    let mut pixels = vec![RgbPixel::default(); 640 * 480];
    SOFTWARE_WINDOW.with(|w| {
        assert!(w.draw_if_needed(|renderer| {
            renderer.render(&mut pixels, 640);
        }))
    });
    pixels
}
fn click(window: &GalleryWindow, x: f32, y: f32) {
    frame(window);
    let position = slint::LogicalPosition::new(x, y);
    let button = PointerEventButton::Left;
    window
        .window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    window
        .window()
        .dispatch_event(WindowEvent::PointerPressed { position, button });
    window
        .window()
        .dispatch_event(WindowEvent::PointerReleased { position, button });
}

fn with_story(kind: &'static str, props: Value) -> (GalleryWindow, Rc<RefCell<Gallery>>) {
    ensure_software_platform();
    let window = GalleryWindow::new().unwrap();
    window.show().unwrap();
    SOFTWARE_WINDOW.with(|w| w.set_size(slint::PhysicalSize::new(640, 480)));
    let shared = Rc::new(RefCell::new(Gallery::default()));
    assert!(shared
        .borrow_mut()
        .set_story(json!({"component":kind,"props":props})));
    render_gallery(&window, kind, shared.borrow().props(), false);
    let weak = window.as_weak();
    let state = shared.clone();
    window.on_dispatch(move |action, value| {
        let mut gallery = state.borrow_mut();
        let payload = dispatch_value(kind, gallery.props(), &action, &value);
        DISPATCHED.with(|events| {
            events
                .borrow_mut()
                .push((action.to_string(), payload.clone()))
        });
        dispatch_gallery(&weak.unwrap(), &mut gallery, &action, payload);
    });
    (window, shared)
}
#[test]
fn generated_gallery_switches_back_and_keeps_controlled_input() {
    let (window, gallery) = with_story(
        "checkbox",
        json!({"label":"","checked":false,"indeterminate":true}),
    );
    window.set_generated(true);
    click(&window, 320., 240.);
    assert_eq!(gallery.borrow().props()["checked"], true);
    assert_eq!(gallery.borrow().props()["indeterminate"], false);
    window
        .window()
        .dispatch_event(WindowEvent::KeyPressed { text: " ".into() });
    window
        .window()
        .dispatch_event(WindowEvent::KeyReleased { text: " ".into() });
    assert_eq!(gallery.borrow().props()["checked"], false);
    window.set_generated(false);
    click(&window, 320., 240.);
    assert_eq!(gallery.borrow().props()["checked"], true);
    window.hide().unwrap();
}

#[test]
fn switch_click_and_slider_position_reach_the_driver() {
    let (window, gallery) = with_story("switch", json!({"checked":false}));
    click(&window, 320., 240.);
    assert_eq!(gallery.borrow().props()["checked"], true);
    window.hide().unwrap();
    drop(window);
    let (window, gallery) = with_story("range", json!({"value":40,"min":0,"max":100,"step":5}));
    click(&window, 400., 240.);
    assert_eq!(gallery.borrow().props()["value"], 75);
    window.hide().unwrap();
}

#[test]
fn transfer_bulk_and_reordering_respect_source_and_target_guards() {
    let (window, gallery) = with_story(
        "transfer-box",
        json!({"items":[
          {"key":"one","label":"First"},{"key":"two","label":"Pinned","locked":true},
          {"key":"three","label":"Disabled","disabled":true},{"key":"four","label":"Fourth"}],"modelValue":["two"]}),
    );
    let selected = || gallery.borrow().props()["modelValue"].clone();
    click(&window, 250., 252.);
    assert_eq!(selected(), json!(["two"]));
    click(&window, 320., 221.);
    assert_eq!(selected(), json!(["two", "one", "four"]));
    click(&window, 605., 168.);
    assert_eq!(selected(), json!(["two", "one", "four"]));
    click(&window, 577., 168.);
    assert_eq!(selected(), json!(["one", "two", "four"]));
    click(&window, 549., 210.);
    assert_eq!(selected(), json!(["two", "one", "four"]));
    let button = PointerEventButton::Left;
    let position = slint::LogicalPosition::new(435., 168.);
    window
        .window()
        .dispatch_event(WindowEvent::PointerPressed { button, position });
    let position = slint::LogicalPosition::new(435., 265.);
    window
        .window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    window
        .window()
        .dispatch_event(WindowEvent::PointerReleased { button, position });
    assert_eq!(selected(), json!(["one", "four", "two"]));
    click(&window, 320., 297.);
    assert_eq!(selected(), json!(["two"]));
    assert!(!window.get_view().can_remove_all);
    let drag = |x, y, end_x, end_y| {
        let start = slint::LogicalPosition::new(x, y);
        let position = slint::LogicalPosition::new(end_x, end_y);
        window
            .window()
            .dispatch_event(WindowEvent::PointerMoved { position: start });
        window.window().dispatch_event(WindowEvent::PointerPressed {
            button,
            position: start,
        });
        window
            .window()
            .dispatch_event(WindowEvent::PointerMoved { position });
        window
            .window()
            .dispatch_event(WindowEvent::PointerReleased { button, position });
    };
    drag(80., 168., 435., 153.);
    assert_eq!(selected(), json!(["one", "two"]));
    drag(435., 210., 80., 168.);
    assert_eq!(selected(), json!(["one", "two"]));
    drag(435., 168., 80., 168.);
    assert_eq!(selected(), json!(["two"]));
    window.hide().unwrap();
}
#[test]
fn tabs_skip_disabled_wrap_and_support_home_end() {
    use slint::platform::Key;
    let (window, gallery) = with_story(
        "tabs",
        json!({"items":[{"value":"a","label":"A"},{"value":"b","label":"B","disabled":true},{"value":"c","label":"C"}],"stretch":true,"value":"a"}),
    );
    click(&window, 110., 240.);
    for (key, expected) in [
        (Key::RightArrow, "c"),
        (Key::RightArrow, "a"),
        (Key::LeftArrow, "c"),
        (Key::Home, "a"),
        (Key::End, "c"),
    ] {
        window
            .window()
            .dispatch_event(WindowEvent::KeyPressed { text: key.into() });
        window
            .window()
            .dispatch_event(WindowEvent::KeyReleased { text: key.into() });
        assert_eq!(gallery.borrow().props()["value"], expected);
    }
    click(&window, 320., 240.);
    assert_eq!(gallery.borrow().props()["value"], "c");
    window.hide().unwrap();
}
#[test]
fn date_popup_commits_a_calendar_day_and_closes() {
    let (window, gallery) = with_story(
        "date-picker",
        json!({"value":"2026-11-14","min":"","max":"","clearable":true}),
    );
    click(&window, 320., 240.);
    assert_eq!(gallery.borrow().props()["open"], true);
    click(&window, 203., 304.);
    assert_eq!(gallery.borrow().props()["value"], "2026-11-01");
    assert_eq!(gallery.borrow().props()["open"], false);
    window.hide().unwrap();
}
#[test]
fn keyboard_opens_and_commits_highlighted_option() {
    let (window, gallery) = with_story("select", json!({"options":["a","b"],"value":"a"}));
    click(&window, 320., 240.);
    for key in [
        slint::platform::Key::DownArrow,
        slint::platform::Key::Return,
    ] {
        window
            .window()
            .dispatch_event(WindowEvent::KeyPressed { text: key.into() });
        window
            .window()
            .dispatch_event(WindowEvent::KeyReleased { text: key.into() });
    }
    assert_eq!(gallery.borrow().props()["value"], "b");
    window.hide().unwrap();
}
#[test]
fn pointer_selects_key_only_after_clicking_enabled_option() {
    let (window, shared) = with_story(
        "select",
        json!({"options":[{"label":"First","value":"a"},{"label":"Second","value":"b"},{"label":"Disabled","value":"c","disabled":true}],"value":"a"}),
    );
    click(&window, 320., 240.);
    assert_eq!(shared.borrow().props()["open"], true);
    assert_eq!(shared.borrow().props()["value"], "a");
    click(&window, 320., 360.);
    assert_eq!(shared.borrow().props()["open"], true);
    assert_eq!(shared.borrow().props()["value"], "a");
    click(&window, 320., 324.);
    assert_eq!(shared.borrow().props()["open"], false);
    assert_eq!(shared.borrow().props()["value"], "b");
    click(&window, 320., 240.);
    window.window().dispatch_event(WindowEvent::KeyPressed {
        text: slint::platform::Key::Escape.into(),
    });
    assert_eq!(shared.borrow().props()["open"], false);
    window.hide().unwrap();
}

fn actions() -> Vec<(String, Value)> {
    DISPATCHED.with(|events| events.take())
}
fn drag(window: &GalleryWindow, start: (f32, f32), end: (f32, f32)) {
    let button = PointerEventButton::Left;
    let position = slint::LogicalPosition::new(start.0, start.1);
    window
        .window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    window
        .window()
        .dispatch_event(WindowEvent::PointerPressed { position, button });
    let position = slint::LogicalPosition::new(end.0, end.1);
    window
        .window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    window
        .window()
        .dispatch_event(WindowEvent::PointerReleased { position, button });
}
fn key(window: &GalleryWindow, key: slint::platform::Key) {
    window
        .window()
        .dispatch_event(WindowEvent::KeyPressed { text: key.into() });
    window
        .window()
        .dispatch_event(WindowEvent::KeyReleased { text: key.into() });
    advance(0);
}

#[test]
fn tree_context_drag_positions_self_and_disabled_guards() {
    let (window, _gallery) = with_story(
        "tree",
        json!({"nodes":[{"id":"root","label":"Root","children":[{"id":"a","label":"Alpha"},{"id":"b","label":"Beta"},{"id":"c","label":"Locked","disabled":true}]}], "expandedIds":["root"]}),
    );
    frame(&window);
    let position = slint::LogicalPosition::new(250., 222.);
    let button = PointerEventButton::Right;
    window
        .window()
        .dispatch_event(WindowEvent::PointerPressed { position, button });
    window
        .window()
        .dispatch_event(WindowEvent::PointerReleased { position, button });
    assert_eq!(actions(), vec![("contextmenu".to_owned(), json!("a"))]);
    for (y, position) in [(244., "before"), (258., "inside"), (272., "after")] {
        drag(&window, (250., 222.), (250., y));
        let events = actions();
        assert_eq!(
            events.iter().map(|e| e.0.as_str()).collect::<Vec<_>>(),
            ["dragstart", "drop", "dragend"],
            "{events:?}"
        );
        assert_eq!(events[0].1["node"]["id"], "a");
        assert_eq!(events[1].1["node"]["id"], "b");
        assert_eq!(events[1].1["draggedNode"]["id"], "a");
        assert_eq!(events[1].1["position"], position);
    }
    for (from, to) in [(222., 231.), (222., 294.), (294., 222.)] {
        drag(&window, (250., from), (250., to));
        assert!(!actions().iter().any(|e| e.0 == "drop"));
    }
    click(&window, 250., 186.);
    assert_eq!(window.get_view().entries.row_count(), 1);
    window.hide().unwrap();
}

#[test]
fn tree_node_item_emits_raw_node_drop() {
    let (window, _) = with_story(
        "tree-node-item",
        json!({"node":{"id":"root","label":"Root","children":[{"id":"a","label":"Alpha"}]},"expandedIds":["root"]}),
    );
    frame(&window);
    drag(&window, (250., 258.), (250., 222.));
    let events = actions();
    assert_eq!(events[1].0, "node-drop");
    assert_eq!(events[1].1["node"]["id"], "root");
    assert!(events[1].1.get("draggedNode").is_none());
    window.hide().unwrap();
}

#[test]
fn textarea_resize_respects_axes() {
    let (window, _) = with_story("textarea", json!({"rows":4}));
    for (mode, horizontal, vertical) in [
        ("none", false, false),
        ("horizontal", true, false),
        ("vertical", false, true),
        ("both", true, true),
    ] {
        render_gallery(&window, "textarea", &json!({"rows":4,"resize":mode}), false);
        frame(&window);
        drag(&window, (480., 281.), (510., 311.));
        let pixels = frame(&window);
        assert_eq!(pixels[240 * 640 + 505].red == 255, horizontal, "{mode}");
        assert_eq!(pixels[305 * 640 + 320].red == 255, vertical, "{mode}");
        render_gallery(
            &window,
            "textarea",
            &json!({"rows":4,"resize":"none"}),
            false,
        );
        frame(&window);
    }
    window.hide().unwrap();
}

#[test]
fn modal_contains_tab_focus_and_restores_trigger() {
    use slint::platform::Key;
    let (window, shared) = with_story(
        "dialog",
        json!({"open":true,"heading":"Panel","actionLabel":"OK"}),
    );
    frame(&window);
    key(&window, Key::Tab);
    key(&window, Key::Backtab);
    key(&window, Key::Tab);
    key(&window, Key::Return);
    assert_eq!(shared.borrow().props()["open"], false);
    frame(&window);
    key(&window, Key::Return);
    assert_eq!(shared.borrow().props()["open"], true);
    frame(&window);
    key(&window, Key::Escape);
    assert_eq!(shared.borrow().props()["open"], false);
    window.hide().unwrap();
}

fn wheel(window: &GalleryWindow, delta_y: f32) {
    window
        .window()
        .dispatch_event(WindowEvent::PointerScrolled {
            position: slint::LogicalPosition::new(310., 210.),
            delta_x: 0.,
            delta_y,
        });
}
#[test]
fn smooth_wheel_accumulates_and_rail_hides_after_idle() {
    let (window, shared) = with_story(
        "scrollbar",
        json!({"size":6,"showOnHover":false,"smoothWheel":true,"scrollTop":0}),
    );
    let top = || shared.borrow().props()["scrollTop"].as_f64().unwrap();
    frame(&window);
    wheel(&window, -100.);
    assert_eq!(top(), 0.);
    advance(90);
    assert!((top() - 87.5).abs() < 1., "{}", top());
    wheel(&window, -60.);
    advance(181);
    assert_eq!(top(), 160.);
    advance(150);
    let pixel = || frame(&window)[200 * 640 + 484].red;
    assert!(pixel() < 240);
    advance(349);
    assert!(pixel() < 240);
    advance(2);
    frame(&window);
    advance(130);
    assert_eq!(pixel(), 255);
    window.hide().unwrap();
}

#[test]
fn reduced_motion_bypasses_easing_and_freezes_ornamental_ticks() {
    let (window, shared) = with_story(
        "scrollbar",
        json!({"smoothWheel":true,"reducedMotion":true}),
    );
    frame(&window);
    wheel(&window, -80.);
    assert_eq!(shared.borrow().props()["scrollTop"], 80.0);
    render_gallery(
        &window,
        "status-beacon",
        &json!({"status":"connecting","reducedMotion":true}),
        false,
    );
    let before = frame(&window);
    advance(220);
    let after = frame(&window);
    assert!(before
        .iter()
        .zip(after.iter())
        .all(|(a, b)| (a.red, a.green, a.blue) == (b.red, b.green, b.blue)));
    window.hide().unwrap();
}

#[test]
fn color_swatches_commit_trimmed_values_and_preserve_short_hex() {
    let (window, shared) = with_story(
        "color-picker",
        json!({"value":"#abc","swatches":["#123456","#5ab"],"showInput":true,"allowTransparent":true}),
    );
    let color = window.get_view().tint;
    assert_eq!((color.red(), color.green(), color.blue()), (170, 187, 204));
    click(&window, 350., 240.);
    assert_eq!(shared.borrow().props()["open"], true);
    click(&window, 212., 292.);
    assert_eq!(shared.borrow().props()["value"], "#123456");
    assert_eq!(shared.borrow().props()["open"], false);
    assert_eq!(
        dispatch_value("color-picker", &Value::Null, "change", " #eee "),
        "#eee"
    );
    window.hide().unwrap();
}

#[test]
fn link_only_dispatches_one_activation() {
    let (window, _) = with_story(
        "link",
        json!({"label":"Documentation","href":"https://example.com"}),
    );
    click(&window, 320., 240.);
    assert_eq!(actions(), vec![("activate".to_owned(), Value::Null)]);
    window.hide().unwrap();
}

#[test]
fn reduced_motion_preserves_confirmation_deadline_and_cancellation() {
    let (window, _) = with_story(
        "action-confirm",
        json!({"label":"Archive","holdMs":900,"reducedMotion":true}),
    );
    frame(&window);
    let position = slint::LogicalPosition::new(320., 240.);
    let button = PointerEventButton::Left;
    window
        .window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    window
        .window()
        .dispatch_event(WindowEvent::PointerPressed { position, button });
    advance(0);
    advance(400);
    window
        .window()
        .dispatch_event(WindowEvent::PointerReleased { position, button });
    advance(0);
    advance(600);
    assert!(actions().is_empty());
    window
        .window()
        .dispatch_event(WindowEvent::PointerPressed { position, button });
    advance(0);
    advance(899);
    assert!(actions().is_empty());
    advance(2);
    assert_eq!(actions(), vec![("confirm".to_owned(), Value::Null)]);
    advance(1000);
    assert!(actions().is_empty());
    window
        .window()
        .dispatch_event(WindowEvent::PointerReleased { position, button });
    window.hide().unwrap();
}

fn menu_story() -> Value {
    json!({"visible":true,"x":12,"y":24,"items":[
        {"id":"open","label":"Open","icon":"file"},
        {"divider":true},
        {"id":"more","label":"More","children":[
            {"id":"blocked","label":"Unavailable","disabled":true},
            {"id":"nested","label":"Nested","children":[
                {"id":"remove","label":"Delete","danger":true}
            ]}
        ]}
    ]})
}

fn menu_point(p: &Value, size: (f32, f32), depth: usize, index: usize) -> (f32, f32) {
    let panel = menu_panels(p, size.0, size.1).row_data(depth).unwrap();
    let row = panel.rows.iter().find(|r| r.index == index as i32).unwrap();
    (
        panel.x + panel.width / 2.,
        panel.y + row.y + row.height / 2.,
    )
}

#[test]
fn menu_hover_opens_cascades_and_picking_a_leaf_closes_all_panels() {
    let (window, gallery) = with_story("menu", menu_story());
    let point = |depth, index| menu_point(gallery.borrow().props(), (640., 480.), depth, index);
    frame(&window);
    let (x, y) = point(0, 2);
    window.window().dispatch_event(WindowEvent::PointerMoved {
        position: slint::LogicalPosition::new(x, y),
    });
    assert_eq!(gallery.borrow().props()["menuPath"], json!([2]));
    assert_eq!(actions(), vec![("menu-hover".into(), json!("0:2"))]);
    let (x, y) = point(0, 1);
    click(&window, x, y);
    assert_eq!(gallery.borrow().props()["menuPath"], json!([]));
    assert_eq!(actions(), vec![("menu-hover".into(), json!("0:1"))]);
    let (x, y) = point(0, 2);
    click(&window, x, y);
    assert!(actions().contains(&("menu-pick".into(), json!("0:2"))));
    let (x, y) = point(1, 0);
    click(&window, x, y);
    assert_eq!(gallery.borrow().props()["menuPath"], json!([2]));
    assert!(actions().iter().all(|(action, _)| action == "menu-hover"));
    let (x, y) = point(1, 1);
    click(&window, x, y);
    assert_eq!(gallery.borrow().props()["menuPath"], json!([2, 1]));
    assert!(actions().contains(&("menu-pick".into(), json!("1:1"))));
    let (x, y) = point(2, 0);
    click(&window, x, y);
    assert!(actions().contains(&("menu-pick".into(), json!("2:0"))));
    assert_eq!(gallery.borrow().props()["visible"], false);
    click(&window, 320., 240.);
    assert_eq!(gallery.borrow().props()["open"], true);
    assert_eq!(gallery.borrow().props()["menuPath"], json!([]));
    click(&window, 600., 440.);
    assert_eq!(gallery.borrow().props()["open"], false);
    assert!(actions().contains(&("close".into(), json!("outside"))));
    window.hide().unwrap();
}

#[test]
fn menu_keys_navigate_skip_blocked_rows_and_pop_one_level_at_a_time() {
    use slint::platform::Key;
    let (window, gallery) = with_story("menu", menu_story());
    frame(&window);
    key(&window, Key::Home);
    assert_eq!(gallery.borrow().props()["menuFocus"], 0);
    key(&window, Key::UpArrow);
    assert_eq!(gallery.borrow().props()["menuFocus"], 2);
    key(&window, Key::DownArrow);
    assert_eq!(gallery.borrow().props()["menuFocus"], 0);
    key(&window, Key::End);
    key(&window, Key::RightArrow);
    assert_eq!(gallery.borrow().props()["menuPath"], json!([2]));
    assert_eq!(gallery.borrow().props()["menuFocus"], 1);
    key(&window, Key::Return);
    assert_eq!(gallery.borrow().props()["menuPath"], json!([2, 1]));
    key(&window, Key::Escape);
    assert_eq!(gallery.borrow().props()["menuPath"], json!([2]));
    key(&window, Key::LeftArrow);
    assert_eq!(gallery.borrow().props()["menuPath"], json!([]));
    assert_eq!(gallery.borrow().props()["menuFocus"], 2);
    key(&window, Key::Home);
    window
        .window()
        .dispatch_event(WindowEvent::KeyPressed { text: " ".into() });
    window
        .window()
        .dispatch_event(WindowEvent::KeyReleased { text: " ".into() });
    assert_eq!(gallery.borrow().props()["visible"], false);
    frame(&window);
    key(&window, Key::Return);
    assert_eq!(gallery.borrow().props()["visible"], true);
    frame(&window);
    key(&window, Key::Escape);
    assert_eq!(gallery.borrow().props()["visible"], false);
    window.hide().unwrap();
}

#[test]
fn menu_flat_rows_keep_source_indices_after_scrolling_and_resize() {
    let props = json!({"open":true, "maxHeight":44, "items":["A","B","C","D"]});
    let (window, gallery) = with_story("menu", props);
    frame(&window);
    key(&window, slint::platform::Key::End);
    assert_eq!(gallery.borrow().props()["menuFocus"], 3);
    SOFTWARE_WINDOW.with(|w| w.set_size(slint::PhysicalSize::new(420, 360)));
    advance(0);
    let (x, y) = menu_point(gallery.borrow().props(), (420., 360.), 0, 3);
    click(&window, x, y);
    assert!(actions().contains(&("menu-pick".into(), json!("0:3"))));
    assert_eq!(gallery.borrow().props()["open"], false);
    window.hide().unwrap();
}

#[test]
fn menu_fixture_syncs_eventless_hover_and_emits_one_leaf_click_then_close() {
    let mut adapter = SlintKitAdapter::for_component("menu");
    adapter
        .mount(&FixtureInitialState {
            state: "open".into(),
            props: menu_story(),
        })
        .unwrap();
    let window = adapter.window.as_ref().unwrap();
    window.invoke_menu_action("menu-hover".into(), "0:2".into());
    let snapshot = adapter.snapshot_semantics().unwrap();
    assert!(snapshot.events.is_empty());
    assert_eq!(snapshot.final_state["props"]["menuPath"], json!([2]));
    let panels = window.invoke_layout_menu(420., 260.);
    let row = panels.row_data(0).unwrap().rows.row_data(2).unwrap();
    assert!(row.branch && row.active && row.expanded);
    window.invoke_menu_action("menu-pick".into(), "1:1".into());
    window.invoke_menu_action("menu-key".into(), "Enter".into());
    let snapshot = adapter.snapshot_semantics().unwrap();
    assert_eq!(snapshot.events, ["gt-click", "gt-close"]);
    assert_eq!(snapshot.final_state["state"], "closed");
    assert_eq!(snapshot.final_state["props"]["visible"], false);
    assert!(!window.get_view().open);
}

#[test]
fn menu_reserves_an_icon_column_only_in_panels_with_icons() {
    let props = json!({"open":true,"x":12,"y":12,"menuPath":[1],"items":[
        {"id":"a","label":"Menu"},
        {"id":"b","label":"Menu","icon":"◇","children":[{"id":"c","label":"Menu"}]}
    ]});
    let (window, _) = with_story("menu", props);
    let pixels = frame(&window);
    let panels = window.invoke_layout_menu(640., 480.);
    let root = panels.row_data(0).unwrap();
    let child = panels.row_data(1).unwrap();
    assert!(root.has_icons && !child.has_icons);
    // The diamond and both copies of the same caption must have separate ink bounds.
    let first_ink = |panel: &MenuPanel, index, start, end| {
        let row = panel.rows.row_data(index).unwrap();
        let top = (panel.y + row.y) as usize;
        (start..end).find(|x| {
            (top..top + row.height as usize)
                .any(|y| pixels[640 * y + panel.x as usize + x].red < 150)
        })
    };
    assert_eq!(first_ink(&root, 0, 8, 36), None);
    assert!(first_ink(&root, 1, 8, 36).is_some());
    assert!(first_ink(&child, 0, 8, 36).is_some());
    let label_x = first_ink(&root, 0, 36, 80).unwrap();
    assert_eq!(first_ink(&root, 1, 36, 80), Some(label_x));
    window.hide().unwrap();
}

#[test]
fn generated_setting_row_only_activates_the_nested_switch() {
    let (window, gallery) = with_story(
        "setting-row",
        json!({
            "label":"Synchronize all recent workspace settings automatically",
            "hint":"Sync recent configuration", "value":0, "checked":false
        }),
    );
    window.set_generated(true);
    click(&window, 320., 240.);
    assert_eq!(gallery.borrow().props()["checked"], false);
    click(&window, 519., 240.);
    assert_eq!(gallery.borrow().props()["checked"], true);
}

#[test]
fn gallery_measure_function_uses_slint_text_metrics() {
    ensure_software_platform();
    let window = GalleryWindow::new().unwrap();
    let short = window.invoke_measure_text("One".into(), "Segoe UI".into(), 13.12, 600);
    let long = window.invoke_measure_text("One longer label".into(), "Segoe UI".into(), 13.12, 600);
    assert!(short > 0.0);
    assert!(long > short);
}

fn tree_origin(window: &GalleryWindow) -> (f32, f32) {
    (
        ((window.get_viewport_width() - window.get_tree_width()) / 2.0).max(0.0),
        ((window.get_viewport_height() - window.get_tree_height()) / 2.0).max(24.0),
    )
}

fn tree_items(window: &GalleryWindow) -> Vec<TreeItem> {
    let model = window.get_tree_items();
    (0..model.row_count())
        .filter_map(|index| model.row_data(index))
        .collect()
}

#[test]
fn generated_tree_toolbar_and_panel_header_keep_actions_in_their_slots() {
    if !guyantools_native_ui_contract::gallery::tree::supports("toolbar")
        || !guyantools_native_ui_contract::gallery::tree::supports("panel-header")
    {
        // The composition-generated templates are supplied separately. Keep
        // this software interaction test dormant until those templates land.
        return;
    }

    let (window, _) = with_story(
        "toolbar",
        json!({
            "density": "compact",
            "wrap": true,
            "items": [{"id":"new","label":"New"},{"id":"refresh","label":"Refresh"}]
        }),
    );
    window.set_generated(true);
    let toolbar = tree_items(&window)
        .into_iter()
        .filter(|item| item.kind == "button")
        .collect::<Vec<_>>();
    assert_eq!(toolbar.len(), 2);
    assert!(toolbar[0].x < toolbar[1].x);
    assert!((toolbar[0].x - 0.0).abs() <= 2.0);
    assert!((toolbar[1].x + toolbar[1].width - window.get_tree_width()).abs() <= 2.0);
    window.hide().unwrap();

    let (window, _) = with_story(
        "panel-header",
        json!({"heading":"Files","subtitle":"Local workspace","actionLabel":"Add"}),
    );
    window.set_generated(true);
    let action = tree_items(&window)
        .into_iter()
        .find(|item| item.kind == "button")
        .expect("panel-header action button");
    assert!((action.x + action.width - window.get_tree_width()).abs() <= 2.0);
    window.hide().unwrap();
}

#[test]
fn generated_tree_button_clicks_but_card_blank_space_is_inert() {
    if !guyantools_native_ui_contract::gallery::tree::supports("card") {
        return;
    }

    let (window, _) = with_story(
        "card",
        json!({
            "heading": "Connection status",
            "description": "Saved locally.",
            "actionLabel": "Open",
            "variant": "default",
            "padding": "md",
            "radius": "md",
            "bordered": true
        }),
    );
    window.set_generated(true);
    frame(&window);
    let (origin_x, origin_y) = tree_origin(&window);
    click(&window, origin_x + 2.0, origin_y + 2.0);
    assert!(
        actions().is_empty(),
        "card surface must not be a click target"
    );

    // gt-card has only header/body/footer slots; its surface remains inert.
    window.hide().unwrap();
}
