use guyantools_native_ui_kit_wgpu::{
    AccessibilityRole, ComponentKind, ComponentNode, FocusManager, LayoutTree, Rect,
    TextInputState, TextSelection, WgpuKitAdapter, WgpuRenderer, WidgetAction, WidgetModel,
};
use serde_json::json;

#[test]
fn hit_testing_uses_topmost_enabled_node() {
    let mut tree = LayoutTree::default();
    tree.push(ComponentNode {
        id: "background".into(),
        kind: ComponentKind::Card,
        bounds: Rect {
            x: 0.0,
            y: 0.0,
            width: 100.0,
            height: 100.0,
        },
        focusable: false,
        disabled: false,
    });
    tree.push(ComponentNode {
        id: "button".into(),
        kind: ComponentKind::Button,
        bounds: Rect {
            x: 10.0,
            y: 10.0,
            width: 40.0,
            height: 30.0,
        },
        focusable: true,
        disabled: false,
    });
    assert_eq!(tree.hit_test(20.0, 20.0).unwrap().id, "button");
}

#[test]
fn focus_manager_wraps_and_skips_nothing_but_preserves_order() {
    let mut focus = FocusManager::default();
    focus.sync(["first".into(), "second".into()]);
    assert_eq!(focus.focus_next(), Some("first"));
    assert_eq!(focus.focus_next(), Some("second"));
    assert_eq!(focus.focus_next(), Some("first"));
    assert_eq!(focus.focus_previous(), Some("second"));
}

#[test]
fn text_input_commits_ime_composition() {
    let mut input = TextInputState::default();
    input.begin_composition("你");
    assert_eq!(input.composition.as_deref(), Some("你"));
    input.commit_composition();
    assert_eq!(input.value(), "你");
    assert_eq!(input.composition, None);
    assert_eq!(input.selection(), TextSelection::collapsed(1));
}

#[test]
fn wgpu_kit_declares_all_p0_components() {
    for id in [
        "text",
        "button",
        "icon-button",
        "card",
        "panel-header",
        "input",
        "checkbox",
        "switch",
        "tabs",
        "menu",
        "menu-item",
        "tooltip",
        "dialog",
        "select",
        "setting-row",
    ] {
        assert!(WgpuKitAdapter::component_kind(id).is_some(), "missing {id}");
    }
}

#[test]
fn wgpu_kit_uses_shared_tokens_and_activation_keys() {
    assert_eq!(
        WgpuKitAdapter::theme_surface(guyantools_ui_tokens::ThemeMode::Light),
        "#ffffff"
    );
    assert!(WgpuKitAdapter::handles_activation_key(
        winit::keyboard::KeyCode::Enter
    ));
    assert!(!WgpuKitAdapter::handles_activation_key(
        winit::keyboard::KeyCode::Escape
    ));
}

#[test]
fn widget_actions_update_component_state_and_emit_declared_events() {
    let mut checkbox = WidgetModel::new(ComponentKind::Checkbox, json!({"checked": false}));
    checkbox.dispatch(WidgetAction::Focus).unwrap();
    checkbox.dispatch(WidgetAction::Activate).unwrap();

    let snapshot = checkbox.snapshot();
    assert_eq!(snapshot.state, "checked");
    assert_eq!(snapshot.events, vec!["gt-change"]);
    assert!(snapshot.focused);

    let mut dialog = WidgetModel::new(ComponentKind::Dialog, json!({"open": true}));
    dialog
        .dispatch(WidgetAction::Key(winit::keyboard::KeyCode::Escape))
        .unwrap();
    assert_eq!(dialog.snapshot().state, "closed");
    assert_eq!(dialog.snapshot().events, vec!["gt-open-change"]);
}

#[test]
fn widget_snapshot_contains_structured_accessibility_state() {
    let button = WidgetModel::new(
        ComponentKind::Button,
        json!({"label": "Save", "disabled": false}),
    );
    let accessibility = button.accessibility_snapshot();
    assert_eq!(accessibility.role, AccessibilityRole::Button);
    assert_eq!(accessibility.name, "Save");
    assert!(accessibility.states.contains(&"enabled".to_owned()));
}

#[test]
fn text_input_supports_selection_editing_and_ime_replacement() {
    let mut input = TextInputState::with_value("hello");
    input.set_selection(TextSelection::new(1, 4));
    input.begin_composition("\u{4f60}");
    input.commit_composition();
    assert_eq!(input.value(), "h\u{4f60}o");
    assert_eq!(input.selection(), TextSelection::collapsed(2));

    let metrics = input.measure(14.0);
    assert!(metrics.width > 0.0);
    assert_eq!(input.hit_test(metrics.width / 2.0), 2);
    input.set_selection(TextSelection::new(0, 1));
    assert!(!input.selection_rects(14.0).is_empty());
}

#[test]
fn wgpu_renderer_produces_non_blank_bmp_frame_when_adapter_is_available() {
    let Ok(renderer) = WgpuRenderer::new() else {
        return;
    };
    let mut scene = renderer.scene(160, 80);
    scene.push_widget(
        WidgetModel::new(ComponentKind::Button, json!({"label": "Save"})),
        Rect {
            x: 16.0,
            y: 16.0,
            width: 96.0,
            height: 40.0,
        },
    );
    let frame = renderer.render(&scene).unwrap();
    assert_eq!((frame.width(), frame.height()), (160, 80));
    assert!(frame
        .pixels()
        .as_chunks::<4>()
        .0
        .iter()
        .any(|pixel| *pixel != [255, 255, 255, 255]));
    let bmp = frame.to_bmp_bytes();
    assert_eq!(&bmp[0..2], b"BM");
    assert_eq!(u32::from_le_bytes(bmp[18..22].try_into().unwrap()), 160);
    assert_eq!(u32::from_le_bytes(bmp[22..26].try_into().unwrap()), 80);
}

#[test]
fn adapter_can_write_fixture_bmp_when_mounted() {
    let Ok(renderer) = WgpuRenderer::new() else {
        return;
    };
    drop(renderer);
    let fixture = guyantools_native_ui_contract::decode_design_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/button.json"
    ))
    .unwrap();
    let mut adapter = WgpuKitAdapter::default();
    adapter
        .run_design_sample(&fixture.component, &fixture.samples[0])
        .unwrap();
    let path = std::env::temp_dir().join(format!("guyantools-wgpu-kit-{}.bmp", std::process::id()));
    let path = adapter.save_screenshot(96, 64, &path).unwrap();
    let bytes = std::fs::read(&path).unwrap();
    assert_eq!(&bytes[..2], b"BM");
    assert!(bytes.len() > 54);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn design_samples_use_their_theme_and_render_a_frame() {
    use guyantools_native_ui_contract::DesignSample;
    let light = DesignSample {
        name: "light-default".into(),
        theme: "light".into(),
        visual_state: "normal".into(),
        token_refs: vec!["color-surface".into()],
    };
    let dark = DesignSample {
        name: "dark-default".into(),
        theme: "dark".into(),
        visual_state: "normal".into(),
        token_refs: vec!["color-surface".into()],
    };
    let mut kit = WgpuKitAdapter::default();
    let light_result = kit.run_design_sample("button", &light).unwrap();
    let light_path = kit
        .save_screenshot(
            96,
            64,
            std::env::temp_dir().join(format!("guyantools-wgpu-light-{}.bmp", std::process::id())),
        )
        .unwrap();
    let light_bytes = std::fs::read(&light_path).unwrap();
    let dark_result = kit.run_design_sample("button", &dark).unwrap();
    let dark_path = kit
        .save_screenshot(
            96,
            64,
            std::env::temp_dir().join(format!("guyantools-wgpu-dark-{}.bmp", std::process::id())),
        )
        .unwrap();
    let dark_bytes = std::fs::read(&dark_path).unwrap();
    assert_eq!(light_result.case, "light-default");
    assert_eq!(dark_result.case, "dark-default");
    assert_ne!(&light_bytes[54..58], &dark_bytes[54..58]);
    std::fs::remove_file(light_path).unwrap();
    std::fs::remove_file(dark_path).unwrap();
}
