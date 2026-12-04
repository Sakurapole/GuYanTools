use guyantools_native_ui_contract::decode_fixture;
use guyantools_native_ui_kit_slint::SlintKitAdapter;

fn run_fixture(input: &str) {
    let fixture = decode_fixture(input).unwrap();
    for case in &fixture.cases {
        let mut adapter = SlintKitAdapter::default();
        let result = adapter
            .run_fixture_case(&fixture.component, case, &fixture.actions)
            .unwrap();
        let screenshot = result.screenshot.expect("fixture renders a screenshot");
        let image = std::fs::read(screenshot).expect("fixture screenshot is readable");
        assert!(image.starts_with(b"P6\n420 260\n255\n"));
        assert!(image.len() > 420 * 260 * 3);
    }
}

#[test]
fn all_p0_slint_fixtures_execute() {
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
