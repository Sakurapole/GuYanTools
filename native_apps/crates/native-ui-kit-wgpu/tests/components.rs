use guyantools_native_ui_kit_wgpu::{
    ComponentKind, ComponentNode, FocusManager, LayoutTree, Rect, TextInputState, WgpuKitAdapter,
};
use guyantools_ui_tokens;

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
    assert_eq!(
        input,
        TextInputState {
            value: "你".into(),
            composition: None
        }
    );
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
