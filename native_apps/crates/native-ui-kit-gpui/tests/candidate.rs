use gpui::{Modifiers, TestAppContext};
use guyantools_native_ui_contract::adapter::{KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::{decode_fixture, FixtureAction};
use guyantools_native_ui_kit_gpui::{GpuiKitAdapter, P0Gallery};

#[test]
fn gpui_candidate_exposes_all_contract_components() {
    let adapter = GpuiKitAdapter::default();
    assert!(matches!(adapter.availability(), KitAvailability::Available));
    assert_eq!(GpuiKitAdapter::p0_component_ids().len(), 15);
}

#[test]
fn gpui_button_fixture_emits_click_only_when_enabled() {
    let fixture = decode_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/button.json"
    ))
    .unwrap();
    let mut adapter = GpuiKitAdapter::default();
    for case in &fixture.cases {
        let result = adapter
            .run_fixture_case(&fixture.component, case, &fixture.actions)
            .unwrap();
        assert_eq!(result.events, case.expected.events);
        assert_eq!(result.focus, case.expected.focus);
        assert_eq!(result.accessibility, case.expected.accessibility);
    }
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
