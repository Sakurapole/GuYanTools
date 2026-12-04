use guyantools_native_ui_contract::adapter::{KitAvailability, NativeKitAdapter};
use guyantools_native_ui_kit_gpui::GpuiKitAdapter;

#[test]
fn gpui_candidate_reports_unavailable_without_claiming_fixture_support() {
    let adapter = GpuiKitAdapter::default();
    assert!(matches!(
        adapter.availability(),
        KitAvailability::Unavailable { .. }
    ));
    assert_eq!(GpuiKitAdapter::p0_component_ids().len(), 15);
}
