use guyantools_native_ui_contract::{
    gallery::Gallery,
    menu::{panels, MenuPanel},
};
use guyantools_native_ui_kit_wgpu::{
    Action, ComponentKind::Menu, ComponentView, ThemeMode, ThemePalette, WidgetAction, WidgetModel,
};
use serde_json::{json, Value};
use winit::keyboard::{KeyCode, ModifiersState};

fn nested() -> Value {
    json!({"visible":true,"x":615,"y":450,"items":[
        {"id":"open","label":"Open","icon":"◇"},
        {"divider":true},
        {"id":"more","label":"More","children":[
            {"label":"Locked","disabled":true},
            {"id":"export","label":"Export","children":[
                {"id":"pdf","label":"PDF"},
                {"id":"delete","label":"Delete","danger":true}
            ]}
        ]}
    ]})
}

fn point(panel: &MenuPanel, index: usize) -> (f32, f32) {
    let row = panel.rows.iter().find(|row| row.index == index).unwrap();
    (
        panel.x + panel.width / 2.,
        panel.y + row.y + row.height / 2.,
    )
}

fn click(view: &mut ComponentView, pos: (f32, f32)) -> Vec<Action> {
    let mut actions = view.mouse_at(pos, true);
    actions.extend(view.mouse_at(pos, false));
    actions
}

fn dispatch(view: &mut ComponentView, gallery: &mut Gallery, actions: Vec<Action>) {
    for action in actions {
        gallery.dispatch(action.name, action.value);
    }
    view.sync(Menu, gallery.props());
    view.prepare_input(1280, 960, 2., ThemePalette::from_mode(ThemeMode::Light));
}

#[test]
fn menu_gallery_hover_then_click_uses_logical_panels_before_redraw() {
    let mut gallery = Gallery::default();
    assert!(gallery.set_story(json!({"component":"menu","props":nested()})));
    let mut view = ComponentView::new(Menu, gallery.props());
    dispatch(&mut view, &mut gallery, vec![]);
    let root = &panels(gallery.props(), 640., 480.)[0];
    let actions = view.pointer(Some(point(root, 2)));
    assert_eq!(
        actions,
        [Action {
            name: "menu-hover",
            value: json!([0, 2])
        }]
    );
    dispatch(&mut view, &mut gallery, actions);
    let layout = panels(gallery.props(), 640., 480.);
    assert!(layout[0].rows[2].left && layout[1].x < layout[0].x);
    assert!(click(&mut view, point(&layout[1], 0)).is_empty());
    let actions = click(&mut view, point(&layout[1], 1));
    assert_eq!(
        actions,
        [Action {
            name: "menu-pick",
            value: json!([1, 1])
        }]
    );
    dispatch(&mut view, &mut gallery, actions);
    assert_eq!(gallery.props()["menuPath"], json!([2, 1]));

    let layout = panels(gallery.props(), 640., 480.);
    assert_eq!(layout.len(), 3);
    let leaf = point(&layout[2], 1);
    let actions = view.pointer(Some(leaf));
    dispatch(&mut view, &mut gallery, actions);
    assert_eq!(gallery.props()["menuFocus"], 1);
    assert!(view.mouse(true).is_empty());
    let actions = view.mouse(false);
    assert_eq!(
        actions,
        [Action {
            name: "menu-pick",
            value: json!([2, 1])
        }]
    );
    dispatch(&mut view, &mut gallery, actions);
    assert_eq!(gallery.props()["visible"], false);

    let actions = click(&mut view, (320., 240.));
    assert_eq!(
        actions,
        [Action {
            name: "open",
            value: Value::Null
        }]
    );
    dispatch(&mut view, &mut gallery, actions);
    assert_eq!(panels(gallery.props(), 640., 480.).len(), 1);
}

#[test]
fn menu_keys_navigate_without_flattening_or_activating_on_release() {
    use KeyCode::*;
    let mut gallery = Gallery::default();
    assert!(gallery.set_story(json!({"component":"menu","props":nested()})));
    let mut view = ComponentView::new(Menu, gallery.props());
    for (code, key, path, focus) in [
        (Home, "Home", json!([]), json!(0)),
        (ArrowDown, "ArrowDown", json!([]), json!(2)),
        (ArrowRight, "ArrowRight", json!([2]), json!(1)),
        (Space, " ", json!([2, 1]), json!(0)),
        (End, "End", json!([2, 1]), json!(1)),
        (ArrowUp, "ArrowUp", json!([2, 1]), json!(0)),
        (ArrowLeft, "ArrowLeft", json!([2]), json!(1)),
        (Escape, "Escape", json!([]), json!(2)),
        (Enter, "Enter", json!([2]), json!(1)),
        (NumpadEnter, "Enter", json!([2, 1]), json!(0)),
    ] {
        let actions = view.key(code, true, ModifiersState::empty(), None);
        assert_eq!(
            actions,
            [Action {
                name: "menu-key",
                value: json!(key)
            }]
        );
        assert!(view
            .key(code, false, ModifiersState::empty(), None)
            .is_empty());
        dispatch(&mut view, &mut gallery, actions);
        assert_eq!(gallery.props()["menuPath"], path, "{key}");
        assert_eq!(gallery.props()["menuFocus"], focus, "{key}");
    }
    let actions = view.key(Enter, true, ModifiersState::empty(), None);
    dispatch(&mut view, &mut gallery, actions);
    assert_eq!(gallery.props()["visible"], false);
    assert_eq!(
        view.key(Space, true, ModifiersState::empty(), None)[0].name,
        "open"
    );
}

#[test]
fn menu_child_padding_blocks_underlying_rows_and_only_outside_dismisses() {
    let p = json!({"open":true,"x":10,"y":10,"menuPath":[0],"items":[
        {"label":"More","children":[{"label":"Locked","disabled":true},{"divider":true},"Leaf"]},
        "Other", "Last"
    ]});
    let mut view = ComponentView::new(Menu, &p);
    view.render(330, 300, 1.5, ThemePalette::from_mode(ThemeMode::Dark));
    let layout = panels(&p, 220., 200.);
    let child = &layout[1];
    let padding = (child.x + 12., child.y + child.height - 2.);
    assert!(padding.0 < layout[0].x + layout[0].width);
    assert!(click(&mut view, padding).is_empty());
    assert!(click(&mut view, point(child, 0)).is_empty());
    assert!(click(&mut view, point(child, 1)).is_empty());
    assert!(click(&mut view, (layout[0].x + 2., layout[0].y + 2.)).is_empty());
    let outside = Action {
        name: "close",
        value: json!("outside"),
    };
    assert_eq!(click(&mut view, (0., 0.)), [outside.clone()]);
    assert_eq!(view.window_blur(), [outside]);
}

#[test]
fn menu_flat_scrolled_row_keeps_original_index_and_model_emits_leaf_then_close() {
    let p = json!({"open":true,"maxHeight":50,"items":["First", "Second", "Third"]});
    let mut model = WidgetModel::new(Menu, p);
    model.dispatch(WidgetAction::Key(KeyCode::End)).unwrap();
    let snapshot = model.snapshot();
    assert!(snapshot.events.is_empty());
    let layout = panels(&snapshot.props, 640., 480.);
    assert_eq!(layout[0].rows[0].index, 2);
    let mut view = ComponentView::new(Menu, &snapshot.props);
    view.render(640, 480, 1., ThemePalette::from_mode(ThemeMode::Light));
    let actions = click(&mut view, point(&layout[0], 2));
    assert_eq!(
        actions,
        [Action {
            name: "menu-pick",
            value: json!([0, 2])
        }]
    );
    model.dispatch(WidgetAction::SelectIndex(2)).unwrap();
    assert_eq!(model.snapshot().events, ["gt-click", "gt-close"]);
    assert_eq!(model.snapshot().state, "closed");
}

#[test]
fn menu_icon_gutter_aligns_label_ink_only_within_its_panel() {
    let p = json!({"visible":true,"open":false,"x":12,"y":12,"menuPath":[2],"items":[
        {"label":"Menu","icon":"◇"}, "Menu", {"label":"More","children":["Menu"]}
    ]});
    let layout = panels(&p, 640., 480.);
    let mut view = ComponentView::new(Menu, &p);
    let frame = view.render(640, 480, 1., ThemePalette::from_mode(ThemeMode::Light));
    let pixel = |x: usize, y: usize| {
        let offset = 4 * (y * frame.width() as usize + x);
        &frame.pixels()[offset..offset + 4]
    };
    // Compare the first column of actual glyph ink, independent of the system font.
    let first_ink = |panel: &MenuPanel, index: usize, start: usize| {
        let x = panel.x as usize;
        let y = point(panel, index).1 as usize;
        let surface = pixel(x + 7, y);
        (start..80)
            .find(|col| (y - 11..y + 11).any(|line| pixel(x + col, line) != surface))
            .unwrap()
    };
    let label = first_ink(&layout[0], 0, 34);
    assert!(first_ink(&layout[0], 0, 8) < label);
    assert_eq!(first_ink(&layout[0], 1, 8), label);
    assert!(first_ink(&layout[1], 0, 8) < label);
}

#[test]
fn menu_model_honors_visible_over_open_and_escape_pops_before_closing() {
    let mut p = nested();
    p["open"] = false.into();
    let mut model = WidgetModel::new(Menu, p);
    assert_eq!(model.snapshot().state, "open");
    model.dispatch(WidgetAction::SelectIndex(2)).unwrap();
    assert_eq!(model.snapshot().props["menuPath"], json!([2]));
    model.dispatch(WidgetAction::Key(KeyCode::Escape)).unwrap();
    assert_eq!(model.snapshot().props["menuFocus"], 2);
    assert!(model.snapshot().events.is_empty());
    model.dispatch(WidgetAction::Key(KeyCode::Escape)).unwrap();
    assert_eq!(model.snapshot().events, ["gt-close"]);
    assert_eq!(model.snapshot().state, "closed");
}
