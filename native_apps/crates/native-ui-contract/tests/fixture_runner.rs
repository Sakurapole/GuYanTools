use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::fixture_runner::run_fixture_case;
use guyantools_native_ui_contract::{
    FixtureAction, FixtureCase, FixtureExpectedState, FixtureInitialState,
};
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
            self.events = vec!["gt-click".into()];
        }
        Ok(())
    }
    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error> {
        Ok(FixtureResult {
            component: "button".into(),
            case: String::new(),
            events: self.events.clone(),
            focus: vec!["tab stop".into()],
            accessibility: vec!["button role".into()],
            final_state: json!({"disabled":false}),
            screenshot: None,
        })
    }
    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error> {
        Ok(vec!["button role".into()])
    }
    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error> {
        Ok(None)
    }
}

#[test]
fn runner_mounts_executes_actions_and_checks_declared_contract_outputs() {
    let case = FixtureCase {
        name: "default".into(),
        initial: FixtureInitialState {
            state: "normal".into(),
            props: json!({}),
        },
        expected: FixtureExpectedState {
            events: vec!["gt-click".into()],
            focus: vec!["tab stop".into()],
            accessibility: vec!["button role".into()],
        },
    };
    let actions = vec![
        FixtureAction {
            action_type: "focus".into(),
        },
        FixtureAction {
            action_type: "activate".into(),
        },
    ];
    let mut kit = RecordingKit::default();
    let result = run_fixture_case(&mut kit, "button", &case, &actions).unwrap();
    assert_eq!(result.case, "default");
    assert_eq!(kit.actions, vec!["focus", "activate"]);
}

#[test]
fn runner_rejects_semantic_results_that_do_not_match_the_fixture() {
    let case = FixtureCase {
        name: "default".into(),
        initial: FixtureInitialState {
            state: "normal".into(),
            props: json!({}),
        },
        expected: FixtureExpectedState {
            events: vec!["gt-click".into()],
            focus: vec!["tab stop".into()],
            accessibility: vec!["button role".into()],
        },
    };
    let mut kit = RecordingKit {
        actions: Vec::new(),
        events: Vec::new(),
    };
    assert_eq!(
        run_fixture_case(&mut kit, "button", &case, &[]).unwrap_err(),
        "Events"
    );
}
