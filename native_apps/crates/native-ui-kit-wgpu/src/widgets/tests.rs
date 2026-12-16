use super::*;
use crate::ThemePalette;
use guyantools_native_ui_contract::gallery::Gallery;
use guyantools_ui_tokens::ThemeMode;

fn render(view: &mut ComponentView, dark: bool) -> Canvas {
    let t = ThemePalette::from_mode(if dark {
        ThemeMode::Dark
    } else {
        ThemeMode::Light
    });
    let mut c = Canvas::new(640, 480, 1., t);
    view.paint(&mut c, None);
    c
}
fn click_at(v: &mut ComponentView, index: usize) -> Vec<Action> {
    let r = v.state.targets[index].bounds;
    v.pointer(Some((r.cx(), r.cy())));
    let mut events = v.mouse(true);
    events.extend(v.mouse(false));
    events
}
fn apply(v: &mut ComponentView, events: Vec<Action>) {
    let mut g = Gallery::default();
    assert!(g.set_story(json!({"component":v.kind.id(),"props":v.props})));
    for a in events {
        g.dispatch(a.name, a.value)
    }
    v.sync(v.kind, g.props());
    render(v, false);
}
#[test]
fn catalog_has_a_native_view_in_both_themes() {
    let output=std::process::Command::new("node").args(["--input-type=module","-e",r#"import { stories } from "../../../packages/ui-storybook/gallery/catalog.mjs";console.log(JSON.stringify(stories))"#]).output().expect("node is required to read Storybook catalog");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stories: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(stories.len(), Kind::ALL.len());
    for story in stories {
        let id = story["id"].as_str().unwrap();
        let kind = Kind::from_id(id).unwrap();
        assert_eq!(kind.id(), id);
        for dark in [false, true] {
            let mut props = story["props"].clone();
            if dark
                && matches!(
                    kind,
                    Select
                        | FontPicker
                        | SuggestInput
                        | TimePicker
                        | DatePicker
                        | DateTimePicker
                        | ColorPicker
                        | RadialMenu
                )
            {
                props["open"] = true.into();
            }
            let mut v = ComponentView::new(kind, &props);
            let canvas = render(&mut v, dark);
            let pixels = canvas.pixels.data();
            let bg = &pixels[..4];
            assert!(
                pixels
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .copied()
                    .filter(|px| px.as_slice() != bg)
                    .take(24)
                    .count()
                    >= 24,
                "blank {id}"
            );
            for target in &v.state.targets {
                let b = target.bounds;
                assert!(
                    b.x >= 0. && b.y >= 0. && b.right() <= 640. && b.bottom() <= 480.,
                    "clipped {id} {b:?}"
                )
            }
            if let Some(dir) = std::env::var_os("WGPU_UI_SNAPSHOTS") {
                let root = std::path::PathBuf::from(dir);
                std::fs::create_dir_all(&root).unwrap();
                canvas
                    .pixels
                    .save_png(root.join(format!("{id}-{dark}.png")))
                    .unwrap()
            }
        }
    }
}
#[test]
fn button_has_rounded_corners_and_distinct_glyphs() {
    let frame = |label: &str| {
        render(
            &mut ComponentView::new(Button, &json!({"label":label})),
            false,
        )
        .pixels
    };
    let a = frame("WWWW");
    let b = frame("MMMM");
    let left = (320. - (measure("WWWW", 14.5) + 28.) / 2.).floor() as u32;
    assert_eq!(a.pixel(left, 222), a.pixel(0, 0));
    assert_ne!(a.pixel(left + 4, 240), a.pixel(0, 0));
    let mut differing = 0;
    for y in 232..248 {
        for x in 300..340 {
            if a.pixel(x, y) != b.pixel(x, y) {
                differing += 1
            }
        }
    }
    assert!(differing > 48);
    assert!(measure("工作区", 14.) > 32.);
}
#[test]
fn select_and_keyboard_do_not_target_disabled_options() {
    let mut v = ComponentView::new(
        Select,
        &json!({"options":[{"value":"a","label":"A"},{"value":"b","disabled":true},{"value":"c","label":"C"}]}),
    );
    render(&mut v, false);
    let ev = click_at(&mut v, 0);
    apply(&mut v, ev);
    assert_eq!(v.state.targets.len(), 3);
    let ev = click_at(&mut v, 2);
    apply(&mut v, ev);
    assert_eq!(v.props["value"], "c");
    assert!(!open(&v.props));
    v.sync(Checkbox, &json!({"disabled":true}));
    render(&mut v, false);
    assert!(v.state.targets.is_empty());
    assert!(v
        .key(KeyCode::Enter, true, ModifiersState::empty(), None)
        .is_empty());
}
#[test]
fn edit_selection_ime_and_commit_use_driver() {
    let mut v = ComponentView::new(Input, &json!({"value":"work"}));
    render(&mut v, false);
    click_at(&mut v, 0);
    v.key(KeyCode::KeyA, true, ModifiersState::CONTROL, None);
    v.preedit("你");
    render(&mut v, false);
    let events = v.insert("你好");
    apply(&mut v, events);
    assert_eq!(v.props["value"], "你好");
    let events = v.key(KeyCode::Enter, true, ModifiersState::empty(), None);
    assert_eq!(events, vec![action("change", json!("你好"))]);
}
#[test]
fn drag_reorder_and_slider_change_controlled_props() {
    let mut v = ComponentView::new(ReorderList, &json!({"items":[{"id":"a"},{"id":"b"}]}));
    render(&mut v, false);
    v.pointer(Some((320., 215.)));
    v.mouse(true);
    v.pointer(Some((320., 265.)));
    let ev = v.mouse(false);
    apply(&mut v, ev);
    assert_eq!(v.props["items"][0]["id"], "b");
    v.sync(Range, &json!({"min":5,"max":105,"step":5,"value":5}));
    render(&mut v, false);
    let ev = click_at(&mut v, 0);
    apply(&mut v, ev);
    assert_eq!(v.props["value"], 55);
}
#[test]
fn tree_emits_only_available_actions() {
    let mut v = ComponentView::new(
        Tree,
        &json!({"nodes":[{"id":"root","children":[{"id":"child"}]}]}),
    );
    render(&mut v, false);
    let ev = click_at(&mut v, 0);
    apply(&mut v, ev);
    assert_eq!(v.state.targets.len(), 3);
    let ev = click_at(&mut v, 2);
    apply(&mut v, ev);
    assert_eq!(v.props["selectedId"], "child");
}
#[test]
fn hold_requires_full_duration_and_release_cancels() {
    let mut v = ComponentView::new(ActionConfirm, &json!({"holdMs":900}));
    render(&mut v, false);
    click_at(&mut v, 0);
    assert!(v.tick().is_empty());
    v.mouse(true);
    v.state.hold = Some(Instant::now() - std::time::Duration::from_secs(1));
    assert_eq!(v.tick(), vec![action("confirm", Value::Null)]);
    assert!(v.tick().is_empty());
}

#[test]
fn suggest_popup_keeps_editor_focus_and_commits_selection() {
    let mut v = ComponentView::new(
        SuggestInput,
        &json!({"suggestions":["Home","Help","Settings"]}),
    );
    render(&mut v, false);
    let ev = click_at(&mut v, 0);
    apply(&mut v, ev);
    assert!(v.state.editing());
    let ev = v.insert("He");
    apply(&mut v, ev);
    assert_eq!(v.state.targets.len(), 2);
    let ev = v.key(KeyCode::ArrowDown, true, ModifiersState::empty(), None);
    apply(&mut v, ev);
    let ev = v.key(KeyCode::Enter, true, ModifiersState::empty(), None);
    apply(&mut v, ev);
    assert_eq!(v.props["value"], "Help");
    assert!(!open(&v.props));
}
#[test]
fn popup_outside_and_escape_respect_dismissal_policy() {
    let mut v = ComponentView::new(Dialog, &json!({"open":true,"closeOnEsc":false}));
    render(&mut v, false);
    let ev = v.key(KeyCode::Escape, true, ModifiersState::empty(), None);
    apply(&mut v, ev);
    assert!(open(&v.props));
    v.pointer(Some((8., 12.)));
    let ev = v.mouse(true);
    apply(&mut v, ev);
    assert!(!open(&v.props));
    let ev = click_at(&mut v, 0);
    apply(&mut v, ev);
    assert!(open(&v.props));
}
#[test]
fn calendar_can_navigate_leap_day_and_time_commits_once() {
    let mut v = ComponentView::new(
        DatePicker,
        &json!({"value":"2028-01-01","open":true,"min":"2028-02-29","max":"2028-03-01"}),
    );
    render(&mut v, false);
    let ev = click_at(&mut v, 2);
    apply(&mut v, ev);
    let ev = click_at(&mut v, 3);
    apply(&mut v, ev);
    assert_eq!(v.props["value"], "2028-02-29");
    assert!(!open(&v.props));
    v.sync(
        TimePicker,
        &json!({"open":true,"value":"09:30","minuteStep":5}),
    );
    render(&mut v, false);
    let ev = click_at(&mut v, 3);
    apply(&mut v, ev);
    assert_eq!(v.props["value"], "09:30");
    let ev = click_at(&mut v, 5);
    apply(&mut v, ev);
    assert_eq!(v.props["value"], "09:35");
}
#[test]
fn command_query_escape_and_item_id() {
    let mut v = ComponentView::new(
        CommandPalette,
        &json!({"items":[{"id":"foo","label":"文件"},{"id":"bar","label":"同步"}]}),
    );
    render(&mut v, false);
    let ev = v.insert("同");
    apply(&mut v, ev);
    assert_eq!(v.props["query"], "同");
    let ev = v.key(KeyCode::Enter, true, ModifiersState::empty(), None);
    assert_eq!(ev, vec![action("activate", json!("bar"))]);
    let ev = v.key(KeyCode::Escape, true, ModifiersState::empty(), None);
    apply(&mut v, ev);
    assert_eq!(v.props["query"], "");
}

#[test]
fn tree_labels_toggle_and_drags_identify_both_nodes() {
    let mut v = ComponentView::new(
        Tree,
        &json!({"nodes":[{"id":"folder","children":[{"id":"a"},{"id":"b"}]}]}),
    );
    render(&mut v, false);
    let ev = click_at(&mut v, 1);
    apply(&mut v, ev);
    assert_eq!(v.props["expandedIds"], json!(["folder"]));
    assert!(click_at(&mut v, 2).contains(&action("select", json!("a"))));
    assert!(click_at(&mut v, 2).contains(&action("activate", json!("a"))));
    assert_eq!(v.context_menu(), vec![action("contextmenu", json!("a"))]);
    v.mouse(true);
    let dest = v.state.targets[3].bounds;
    let events = v.pointer(Some((dest.cx(), dest.cy())));
    assert_eq!(events[0].name, "gt-dragstart");
    let events = v.mouse(false);
    assert_eq!(events[0].name, "gt-drop");
    assert_eq!(events[0].value["draggedNode"]["id"], "a");
    assert_eq!(events[0].value["node"]["id"], "b");
    assert_eq!(events[0].value["position"], "inside");
    assert_eq!(events[1].name, "gt-dragend");
}

#[test]
fn date_picker_with_empty_bounds_commits_selected_date() {
    let mut view = ComponentView::new(
        DatePicker,
        &json!({"open":true,"value":"2026-11-14","min":"","max":"","clearable":true}),
    );
    render(&mut view, false);
    let day = view
        .state
        .targets
        .iter()
        .position(|t| t.intent == emit("change", json!("2026-11-18")))
        .unwrap();
    let events = click_at(&mut view, day);
    apply(&mut view, events);
    assert_eq!(view.props["value"], "2026-11-18");
    assert!(!open(&view.props));
}

#[test]
fn switch_click_after_refresh_uses_button_coordinates_at_each_scale() {
    let t = ThemePalette::from_mode(ThemeMode::Dark);
    for scale in [1., 1.25, 1.5, 2.] {
        let mut v = ComponentView::new(Button, &json!({"label":"Save"}));
        v.render(640, 480, 1., t);
        v.pointer(Some((312., 224.)));
        v.sync(Switch, &json!({"checked":true}));
        v.pointer(None);
        let (w, h) = ((624. * scale) as u32, (448. * scale) as u32);
        v.prepare_input(w, h, scale, t);
        let point = (w as f32 / 2. / scale, h as f32 / 2. / scale);
        v.mouse_at(point, true);
        let actions = v.mouse_at(point, false);
        assert_eq!(actions, vec![action("activate", Value::Null)]);
        apply(&mut v, actions);
        assert_eq!(v.props["checked"], false);
        v.prepare_input(w, h, scale, t);
        v.mouse_at(point, true);
        assert!(v.mouse_at((20., 20.), false).is_empty());
        v.sync(Switch, &json!({"disabled":true}));
        v.prepare_input(w, h, scale, t);
        v.mouse_at(point, true);
        assert!(v.mouse_at(point, false).is_empty());
    }
}
#[test]
fn command_palette_centers_editor_and_five_rows_in_dark_mode() {
    let p = json!({"items":[{"id":"file","label":"文件"},{"id":"sync","label":"同步"},{"id":"search","label":"搜索"},{"id":"add","label":"新建"},{"id":"star","label":"收藏"}]});
    let mut v = ComponentView::new(CommandPalette, &p);
    v.render(780, 560, 1.25, ThemePalette::from_mode(ThemeMode::Dark));
    let top = v.state.targets[0].bounds;
    let panel = v.state.popup.unwrap();
    assert_eq!(v.state.targets.len(), 6);
    assert_eq!(top.cx(), 312.);
    assert_eq!(panel.cx(), 312.);
    assert!((top.y - (448. - panel.bottom())).abs() < 1.);
    for i in 1..=5 {
        let row = v.state.targets[i].bounds;
        assert!(row.y >= panel.y && row.bottom() <= panel.bottom());
        assert!(click_at(&mut v, i).contains(&action("activate", p["items"][i - 1]["id"].clone())));
    }
}
fn transfer_view() -> ComponentView {
    let p = json!({"items":[{"key":"one","label":"First"},{"key":"two","label":"Pinned","locked":true},{"key":"three","label":"Disabled","disabled":true},{"key":"four","label":"Fourth"}],"modelValue":["two"]});
    let mut v = ComponentView::new(TransferBox, &p);
    render(&mut v, false);
    v
}
fn transfer_click(v: &mut ComponentView, intent: Intent) {
    let i = v
        .state
        .targets
        .iter()
        .position(|t| t.intent == intent)
        .unwrap_or_else(|| panic!("missing transfer control {intent:?}"));
    let events = click_at(v, i);
    apply(v, events);
}
#[test]
fn transfer_bulk_operations_and_order_buttons_follow_model_value() {
    let mut v = transfer_view();
    assert!(!v
        .state
        .targets
        .iter()
        .any(|t| t.intent == emit("transfer", json!("three"))
            || t.intent == emit("transfer", json!("two"))
            || t.intent == click("transfer-remove-all")));
    transfer_click(&mut v, click("transfer-add-all"));
    assert_eq!(v.props["modelValue"], json!(["two", "one", "four"]));
    assert!(!v
        .state
        .targets
        .iter()
        .any(|t| t.intent == click("transfer-add-all")
            || t.intent == emit("transfer-up", json!("two"))
            || t.intent == emit("transfer-down", json!("four"))));
    transfer_click(&mut v, emit("transfer-down", json!("two")));
    assert_eq!(v.props["modelValue"], json!(["one", "two", "four"]));
    transfer_click(&mut v, emit("transfer-up", json!("two")));
    assert_eq!(v.props["modelValue"], json!(["two", "one", "four"]));
    transfer_click(&mut v, click("transfer-remove-all"));
    assert_eq!(v.props["modelValue"], json!(["two"]));
}
#[test]
fn transfer_drag_inserts_reorders_and_blocks_locked_removal() {
    let mut v = transfer_view();
    let drag = |v: &mut ComponentView, from: (f32, f32), to: (f32, f32)| {
        v.mouse_at(from, true);
        v.pointer(Some(to));
        let events = v.mouse_at(to, false);
        apply(v, events);
    };
    // At 640 x 480 the first row spans y=156..196 with a 42px pitch.
    drag(&mut v, (100., 176.), (430., 166.));
    assert_eq!(v.props["modelValue"], json!(["one", "two"]));
    drag(&mut v, (430., 218.), (100., 176.));
    assert_eq!(v.props["modelValue"], json!(["one", "two"]));
    drag(&mut v, (430., 176.), (430., 232.));
    assert_eq!(v.props["modelValue"], json!(["two", "one"]));
    drag(&mut v, (430., 218.), (100., 176.));
    assert_eq!(v.props["modelValue"], json!(["two"]));
    drag(&mut v, (100., 260.), (430., 176.));
    assert_eq!(v.props["modelValue"], json!(["two"]));
}

#[test]
fn textarea_drag_respects_axes_preserves_selection_and_never_jumps_on_press() {
    for (mode, dx, dy) in [
        ("vertical", 0., 38.),
        ("horizontal", 52., 0.),
        ("both", 52., 38.),
        ("none", 0., 0.),
    ] {
        let mut v = ComponentView::new(Textarea, &json!({"value":"notes","resize":mode,"rows":4}));
        render(&mut v, false);
        click_at(&mut v, 0);
        v.key(KeyCode::KeyA, true, ModifiersState::CONTROL, None);
        let before = v.state.targets[0].bounds;
        if mode == "none" {
            assert_eq!(v.state.targets.len(), 1);
            continue;
        }
        let grip = v.state.targets[1].bounds;
        let start = (grip.x + 3., grip.y + 4.);
        assert!(v.mouse_at(start, true).is_empty());
        render(&mut v, false);
        assert_eq!(v.state.targets[0].bounds, before);
        let end = (start.0 + 52., start.1 + 38.);
        v.pointer(Some(end));
        render(&mut v, false);
        v.pointer(None);
        v.mouse_at(end, false);
        render(&mut v, false);
        assert_eq!(
            v.state.targets[0].bounds,
            rect(before.x, before.y, before.width + dx, before.height + dy)
        );
        assert!(v.state.editing());
        assert_eq!(v.state.edit.selection.range(), 0..5);
    }
}
#[test]
fn color_draft_stays_local_until_valid_commit_and_survives_motion_updates() {
    let mut p = json!({"value":"#123456","open":true,"allowTransparent":true,"allowEmpty":true,"showInput":true});
    let mut v = ComponentView::new(ColorPicker, &p);
    render(&mut v, true);
    assert!(v.state.editing());
    assert!(v.insert("#x").is_empty());
    assert!(v
        .key(KeyCode::Enter, true, ModifiersState::empty(), None)
        .is_empty());
    v.key(KeyCode::KeyA, true, ModifiersState::CONTROL, None);
    v.insert("#fa3");
    p["reducedMotion"] = true.into();
    v.sync(ColorPicker, &p);
    render(&mut v, true);
    assert_eq!(v.state.edit.value, "#fa3");
    assert_eq!(v.props["value"], "#123456");
    let ev = v.key(KeyCode::Enter, true, ModifiersState::empty(), None);
    apply(&mut v, ev);
    assert_eq!(v.props["value"], "#fa3");
    assert!(!open(&v.props));
    assert_eq!(colors::parse("#fa3"), colors::parse("#ffaa33"));
    assert_eq!(colors::parse("#abcd"), colors::parse("#aabbccdd"));
    assert!(colors::commit(&json!({}), "transparent").is_empty());
    assert!(colors::commit(&json!({}), "").is_empty());
    assert_eq!(
        colors::commit(&p, " transparent "),
        vec![action("change", json!("transparent"))]
    );
    let ev = click_at(&mut v, 0);
    apply(&mut v, ev);
    v.insert("#ff0099");
    let ev = v.key(KeyCode::Escape, true, ModifiersState::empty(), None);
    apply(&mut v, ev);
    assert_eq!(v.state.edit.value, "#fa3");
    let ev = click_at(&mut v, 0);
    apply(&mut v, ev);
    let reset = v
        .state
        .targets
        .iter()
        .position(|t| t.intent == emit("change", json!("")))
        .unwrap();
    let ev = click_at(&mut v, reset);
    apply(&mut v, ev);
    assert_eq!(v.props["value"], "");
}
#[test]
fn wheel_uses_its_own_position_and_only_scrolls_inside_the_viewport() {
    let mut v = ComponentView::new(Scrollbar, &json!({"smoothWheel":true,"reducedMotion":true}));
    render(&mut v, false);
    assert!(v.wheel_at((10., 10.), -30.).is_empty());
    let events = v.wheel_at((320., 240.), -60.);
    apply(&mut v, events);
    assert_eq!(v.state.scroll_position, 60.);
    assert!(v.wheel_at((320., 240.), 0.).is_empty());
    v.sync(Textarea, &json!({"rows":2,"value":"a\nb\nc\nd\ne"}));
    render(&mut v, false);
    v.wheel_at((320., 240.), -15.);
    assert_eq!(v.state.scroll, 0);
    v.wheel_at((320., 240.), -15.);
    render(&mut v, false);
    assert_eq!(v.state.edit_lines[0].2, "b");
    v.wheel_at((320., 240.), -180.);
    render(&mut v, false);
    assert_eq!(v.state.edit_lines[0].2, "d");
}
#[test]
fn overlay_traps_tab_and_restores_trigger_focus_after_dismissal() {
    let mut v = ComponentView::new(Dialog, &json!({"open":true,"closeOnMask":false}));
    render(&mut v, false);
    assert_eq!(v.state.focus, Some(0));
    v.key(KeyCode::Tab, true, ModifiersState::SHIFT, None);
    assert_eq!(v.state.focus, Some(1));
    let ev = v.mouse_at((1., 1.), true);
    apply(&mut v, ev);
    assert_eq!(v.state.focus, Some(1));
    assert!(open(&v.props));
    let ev = v.key(KeyCode::Escape, true, ModifiersState::empty(), None);
    apply(&mut v, ev);
    assert_eq!(v.state.focus, Some(0));
    assert!(!open(&v.props));
    let ev = v.key(KeyCode::Enter, true, ModifiersState::empty(), None);
    apply(&mut v, ev);
    assert!(open(&v.props));
    v.sync(
        Select,
        &json!({"open":true,"options":["a","b","c"],"value":"b"}),
    );
    render(&mut v, false);
    assert_eq!(v.state.focus, Some(2));
    let ev = v.window_blur();
    apply(&mut v, ev);
    assert!(!open(&v.props));
}
#[test]
fn reduced_motion_stops_continuous_effects_and_preserves_hold_timing() {
    for (kind, mut p) in [
        (LiquidProgress, json!({"value":64})),
        (StateCard, json!({"state":"loading"})),
        (StatusBeacon, json!({"status":"connecting"})),
        (SkeletonMorph, json!({"loading":true})),
        (StreamText, json!({"streaming":true,"text":"hello"})),
    ] {
        let mut v = ComponentView::new(kind, &p);
        assert!(v.animating());
        p["reducedMotion"] = true.into();
        v.sync(kind, &p);
        assert!(!v.animating());
        let a = render(&mut v, false);
        v.state.epoch = Some(Instant::now() - std::time::Duration::from_millis(667));
        let b = render(&mut v, false);
        assert_eq!(a.pixels.data(), b.pixels.data(), "{}", kind.id());
    }
    let mut v = ComponentView::new(Switch, &json!({"checked":false}));
    v.sync(Switch, &json!({"checked":true,"reducedMotion":true}));
    assert_eq!(v.state.transition(), 1.);
    v.sync(ActionConfirm, &json!({"holdMs":900,"reducedMotion":true}));
    render(&mut v, false);
    v.mouse_at((320., 240.), true);
    assert!(v.tick().is_empty());
    assert!(!v.animating());
    v.state.hold = Some(Instant::now() - std::time::Duration::from_secs(1));
    assert_eq!(v.tick(), vec![action("confirm", Value::Null)]);
}
