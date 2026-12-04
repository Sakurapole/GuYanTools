use guyantools_native_ui_contract::decode_design_fixture;
use guyantools_native_ui_kit_slint::SlintKitAdapter;

fn run_fixture(input: &str) {
    let fixture = decode_design_fixture(input).expect("valid design fixture");
    let mut adapter = SlintKitAdapter::default();
    for sample in &fixture.samples {
        adapter
            .run_design_sample(&fixture.component, sample)
            .unwrap_or_else(|error| {
                panic!("{}:{} failed: {error}", fixture.component, sample.name)
            });
    }
}

#[test]
fn all_p0_design_samples_execute() {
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
