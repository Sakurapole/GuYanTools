use guyantools_native_ui_contract::decode_fixture;
use guyantools_native_ui_kit_gpui::GpuiKitAdapter;

fn run_fixture(input: &str) {
    let fixture = decode_fixture(input).expect("valid native component fixture");
    let mut adapter = GpuiKitAdapter::default();
    for case in &fixture.cases {
        let result = adapter
            .run_fixture_case(&fixture.component, case, &fixture.actions)
            .unwrap_or_else(|error| panic!("{}:{} failed: {error}", fixture.component, case.name));
        assert_eq!(
            result.events, case.expected.events,
            "{}:{} events",
            fixture.component, case.name
        );
        assert_eq!(
            result.focus, case.expected.focus,
            "{}:{} focus",
            fixture.component, case.name
        );
        assert_eq!(
            result.accessibility, case.expected.accessibility,
            "{}:{} accessibility",
            fixture.component, case.name
        );
    }
}

#[test]
fn all_p0_fixtures_execute_on_gpui_adapter() {
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/text.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/button.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/icon-button.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/card.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/panel-header.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/input.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/checkbox.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/switch.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/tabs.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/menu.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/menu-item.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/tooltip.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/dialog.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/select.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/setting-row.json"
    ));
}
