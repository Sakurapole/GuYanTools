use guyantools_native_ui_contract::decode_fixture;
use guyantools_native_ui_kit_wgpu::WgpuKitAdapter;

fn run_fixture(input: &str) {
    let fixture = decode_fixture(input).unwrap();
    for case in &fixture.cases {
        let mut adapter = WgpuKitAdapter::default();
        adapter
            .run_fixture_case(&fixture.component, case, &fixture.actions)
            .unwrap();
    }
}

#[test]
fn all_p0_wgpu_fixtures_execute() {
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/button.json"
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
        "../../../../packages/ui-core/native-components/fixtures/dialog.json"
    ));
    run_fixture(include_str!(
        "../../../../packages/ui-core/native-components/fixtures/select.json"
    ));
}
