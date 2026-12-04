use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::fixture_runner::ContractFixtureAdapter;
use guyantools_native_ui_contract::{FixtureAction, FixtureCase, FixtureInitialState};

#[derive(Debug, Default)]
pub struct GpuiKitAdapter {
    session: ContractFixtureAdapter,
}

impl GpuiKitAdapter {
    pub fn backend_status() -> KitAvailability {
        KitAvailability::Unavailable { reason: "GPUI 0.2.2 is not cached and the configured Windows registry mirror failed TLS resolution; enable the dependency after registry access is repaired".into() }
    }
    pub fn run_fixture_case(
        &mut self,
        component: &str,
        _case: &FixtureCase,
        _actions: &[FixtureAction],
    ) -> Result<FixtureResult, String> {
        self.session.component = component.to_owned();
        Err("GPUI backend unavailable: dependency resolution is blocked".into())
    }
    pub fn p0_component_ids() -> &'static [&'static str] {
        &[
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
        ]
    }
}
impl NativeKitAdapter for GpuiKitAdapter {
    type Error = String;
    fn availability(&self) -> KitAvailability {
        Self::backend_status()
    }
    fn mount(&mut self, _: &FixtureInitialState) -> Result<(), Self::Error> {
        Err("GPUI backend unavailable: dependency resolution is blocked".into())
    }
    fn apply_action(&mut self, _: &FixtureAction) -> Result<(), Self::Error> {
        Err("GPUI backend unavailable: dependency resolution is blocked".into())
    }
    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error> {
        Err("GPUI backend unavailable: dependency resolution is blocked".into())
    }
    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error> {
        Err("GPUI backend unavailable: dependency resolution is blocked".into())
    }
    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error> {
        Err("GPUI backend unavailable: dependency resolution is blocked".into())
    }
}
