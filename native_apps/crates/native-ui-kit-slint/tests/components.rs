use guyantools_native_ui_contract::adapter::NativeKitAdapter;
use guyantools_native_ui_contract::{FixtureAction, FixtureInitialState};
use guyantools_native_ui_kit_slint::SlintKitAdapter;
use serde_json::json;

#[test]
fn slint_kit_adapter_is_available_and_exposes_contract_surface() {
    let mut adapter = SlintKitAdapter::default();
    assert!(matches!(
        adapter.availability(),
        guyantools_native_ui_contract::adapter::KitAvailability::Available
    ));
    adapter
        .mount(&FixtureInitialState {
            state: "normal".into(),
            props: json!({}),
        })
        .unwrap();
    adapter
        .apply_action(&FixtureAction {
            action_type: "focus".into(),
        })
        .unwrap();
    adapter
        .apply_action(&FixtureAction {
            action_type: "activate".into(),
        })
        .unwrap();
    let result = adapter.snapshot_semantics().unwrap();
    assert_eq!(result.events, vec!["gt-click"]);
    assert_eq!(
        adapter.snapshot_accessibility().unwrap(),
        vec!["button role", "slot label"]
    );
    assert!(adapter.capture_screenshot().unwrap().is_some());
}

#[test]
fn adapter_reports_initial_state_and_disabled_actions_from_slint_state() {
    let mut adapter = SlintKitAdapter::for_component("checkbox");
    adapter
        .mount(&FixtureInitialState {
            state: "unchecked".into(),
            props: json!({ "checked": false }),
        })
        .unwrap();
    adapter
        .apply_action(&FixtureAction {
            action_type: "activate".into(),
        })
        .unwrap();
    let result = adapter.snapshot_semantics().unwrap();
    assert_eq!(result.events, vec!["gt-change"]);
    assert_eq!(result.final_state["state"], "checked");
    assert_eq!(result.final_state["props"]["checked"], true);

    let mut disabled = SlintKitAdapter::for_component("button");
    disabled
        .mount(&FixtureInitialState {
            state: "disabled".into(),
            props: json!({ "disabled": true }),
        })
        .unwrap();
    disabled
        .apply_action(&FixtureAction {
            action_type: "activate".into(),
        })
        .unwrap();
    assert!(disabled.snapshot_semantics().unwrap().events.is_empty());
}

#[test]
fn input_emits_both_native_change_events_and_mutates_value() {
    let mut adapter = SlintKitAdapter::for_component("input");
    adapter
        .mount(&FixtureInitialState {
            state: "normal".into(),
            props: json!({ "value": "before", "nextValue": "after" }),
        })
        .unwrap();
    adapter
        .apply_action(&FixtureAction {
            action_type: "activate".into(),
        })
        .unwrap();
    let result = adapter.snapshot_semantics().unwrap();
    assert_eq!(result.events, vec!["gt-input", "gt-change"]);
    assert_eq!(result.final_state["props"]["value"], "after");
}

#[test]
fn theme_tokens_include_spacing_and_typography_and_change_rendered_surface() {
    let light =
        guyantools_native_ui_kit_slint::theme_tokens(guyantools_ui_tokens::ThemeMode::Light);
    let dark = guyantools_native_ui_kit_slint::theme_tokens(guyantools_ui_tokens::ThemeMode::Dark);
    assert_eq!(light.font_family, "Inter, 'Segoe UI', sans-serif");
    assert!(light.spacing_md > 0.0);
    assert_ne!(light.surface, dark.surface);
}

#[test]
fn software_renderer_writes_nonblank_ppm_and_light_dark_surfaces_differ() {
    use guyantools_native_ui_contract::adapter::NativeKitAdapter;
    use guyantools_native_ui_contract::FixtureInitialState;

    let initial = FixtureInitialState {
        state: "normal".into(),
        props: json!({ "label": "Render fixture" }),
    };
    let mut light = SlintKitAdapter::with_theme("button", guyantools_ui_tokens::ThemeMode::Light);
    light.mount(&initial).unwrap();
    let light_path = light.capture_screenshot().unwrap().unwrap();
    light.set_theme_mode(guyantools_ui_tokens::ThemeMode::Dark);
    light.mount(&initial).unwrap();
    let dark_path = light.capture_screenshot().unwrap().unwrap();
    let light_image = std::fs::read(light_path).unwrap();
    let dark_image = std::fs::read(dark_path).unwrap();
    assert!(light_image.starts_with(b"P6\n420 260\n255\n"));
    assert!(light_image.len() > 420 * 260 * 3);
    assert_ne!(light_image, dark_image);
}
