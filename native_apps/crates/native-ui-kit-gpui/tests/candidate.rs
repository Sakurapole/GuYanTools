use gpui::{Modifiers, TestAppContext};
use guyantools_native_ui_contract::adapter::{KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::FixtureAction;
use guyantools_native_ui_kit_gpui::{GpuiKitAdapter, P0Gallery};
use guyantools_ui_tokens::ThemeMode;

#[test]
fn gpui_candidate_exposes_all_contract_components() {
    let adapter = GpuiKitAdapter::default();
    assert!(matches!(adapter.availability(), KitAvailability::Available));
    assert_eq!(GpuiKitAdapter::p0_component_ids().len(), 15);
}

#[test]
fn gpui_theme_adapter_resolves_shared_light_and_dark_tokens() {
    let light = guyantools_native_ui_kit_gpui::theme_tokens(ThemeMode::Light);
    let dark = guyantools_native_ui_kit_gpui::theme_tokens(ThemeMode::Dark);
    assert_eq!(light.surface, 0xffffff);
    assert_eq!(dark.surface, 0x182532);
    assert_eq!(light.control_height_md, 36.0);
    assert_ne!(light.background, dark.background);
}

#[gpui::test]
async fn gpui_gallery_renders_in_a_real_test_window(cx: &mut TestAppContext) {
    let emitted = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let (emitted_for_view, emitted_for_test) = (emitted.clone(), emitted.clone());
    let (_view, cx) = cx.add_window_view(move |window, cx| {
        P0Gallery::new_with_events(window, cx, emitted_for_view)
    });
    assert!(cx.debug_bounds("#gpui-kit-root").is_some());
    let button = cx.debug_bounds("#button").expect("button element rendered");
    assert!(cx.debug_bounds("#input").is_some());
    cx.simulate_click(button.center(), Modifiers::none());
    assert_eq!(*emitted_for_test.lock().unwrap(), vec!["gt-click"]);
}

#[test]
fn fixture_adapter_rejects_unknown_actions() {
    let mut adapter = GpuiKitAdapter::default();
    let result = adapter.apply_action(&FixtureAction {
        action_type: "unknown-action".into(),
    });
    assert!(result.is_err());
}
