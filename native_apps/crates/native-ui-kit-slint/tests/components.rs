use guyantools_native_ui_contract::adapter::NativeKitAdapter;
use guyantools_native_ui_kit_slint::SlintKitAdapter;

#[test]
fn slint_kit_adapter_is_available_and_exposes_contract_surface() {
    let adapter = SlintKitAdapter::default();
    assert!(matches!(
        adapter.availability(),
        guyantools_native_ui_contract::adapter::KitAvailability::Available
    ));
    assert!(adapter.snapshot_accessibility().unwrap().is_empty());
}
