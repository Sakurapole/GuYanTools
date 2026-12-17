use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::fixture_runner::execute_actions;
use guyantools_native_ui_contract::{FixtureAction, FixtureInitialState};
use serde_json::json;

#[derive(Default)]
struct RecordingKit {
    actions: Vec<String>,
    events: Vec<String>,
}
impl NativeKitAdapter for RecordingKit {
    type Error = String;
    fn availability(&self) -> KitAvailability {
        KitAvailability::Available
    }
    fn mount(&mut self, _: &FixtureInitialState) -> Result<(), Self::Error> {
        self.actions.clear();
        Ok(())
    }
    fn apply_action(&mut self, action: &FixtureAction) -> Result<(), Self::Error> {
        self.actions.push(action.action_type.clone());
        if action.action_type == "activate" {
            self.events.push("activated".into());
        }
        Ok(())
    }
    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error> {
        Ok(FixtureResult {
            component: "button".into(),
            case: "local-test".into(),
            events: self.events.clone(),
            focus: vec![],
            accessibility: vec![],
            final_state: json!({}),
            screenshot: None,
        })
    }
    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error> {
        Ok(Vec::new())
    }
    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error> {
        Ok(None)
    }
}

#[test]
fn runner_executes_local_behavior_actions_without_cross_framework_expectations() {
    let mut kit = RecordingKit::default();
    let result = execute_actions(
        &mut kit,
        &FixtureInitialState {
            state: "normal".into(),
            props: json!({}),
        },
        &[FixtureAction {
            action_type: "activate".into(),
        }],
    )
    .unwrap();
    assert_eq!(result.events, vec!["activated"]);
    assert_eq!(kit.actions, vec!["activate"]);
}
