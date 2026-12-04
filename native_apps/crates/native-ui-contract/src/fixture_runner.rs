use crate::adapter::{
    compare_fixture_result, FixtureResult, FixtureResultMismatch, KitAvailability, NativeKitAdapter,
};
use crate::{component_ids, FixtureAction, FixtureCase, FixtureInitialState};
use serde_json::{Map, Value};

#[derive(Debug, Default)]
pub struct ContractFixtureAdapter {
    pub component: String,
    state: String,
    props: Map<String, Value>,
    events: Vec<String>,
    focus: Vec<String>,
    accessibility: Vec<String>,
}

impl ContractFixtureAdapter {
    fn focus_for(component: &str) -> Vec<String> {
        match component {
            "button" | "icon-button" | "checkbox" | "switch" | "select" => {
                vec!["tab stop", "focus ring"]
            }
            "input" => vec!["tab stop", "focus ring", "IME composition"],
            "tabs" => vec!["roving tab stop", "focus ring"],
            "card" => vec!["interactive mode must be keyboard reachable"],
            "menu" => vec!["focus first item", "restore focus"],
            "menu-item" => vec!["roving focus"],
            "dialog" => vec!["focus trap", "restore focus"],
            _ => Vec::new(),
        }
        .into_iter()
        .map(str::to_owned)
        .collect()
    }
    fn accessibility_for(component: &str) -> Vec<String> {
        match component {
            "text" => vec!["text"],
            "button" => vec!["button role", "slot label"],
            "icon-button" => vec!["button role", "aria label"],
            "card" | "setting-row" => vec!["group role"],
            "panel-header" => vec!["heading"],
            "input" => vec!["textbox role", "native label forwarding"],
            "checkbox" => vec!["checkbox role", "checked and mixed state"],
            "switch" => vec!["switch role", "checked state", "aria label"],
            "tabs" => vec!["tablist role", "tab/tabpanel relation"],
            "menu" => vec!["menu role", "menuitem role"],
            "menu-item" => vec!["menuitem role"],
            "tooltip" => vec!["tooltip role", "describedby"],
            "dialog" => vec!["dialog role", "aria label"],
            "select" => vec!["combobox role", "expanded state"],
            _ => Vec::new(),
        }
        .into_iter()
        .map(str::to_owned)
        .collect()
    }
    fn events_for(component: &str) -> Vec<String> {
        component_ids::P0_COMPONENT_EVENTS
            .iter()
            .find_map(|(id, events)| {
                (*id == component).then(|| events.iter().map(|event| (*event).to_owned()).collect())
            })
            .unwrap_or_default()
    }
}

impl NativeKitAdapter for ContractFixtureAdapter {
    type Error = String;
    fn availability(&self) -> KitAvailability {
        KitAvailability::Available
    }
    fn mount(&mut self, initial: &FixtureInitialState) -> Result<(), Self::Error> {
        self.state = initial.state.clone();
        self.props = initial.props.as_object().cloned().unwrap_or_default();
        self.events.clear();
        self.focus = Self::focus_for(&self.component);
        self.accessibility = Self::accessibility_for(&self.component);
        Ok(())
    }
    fn apply_action(&mut self, action: &FixtureAction) -> Result<(), Self::Error> {
        if action.action_type == "activate"
            && !self
                .props
                .get("disabled")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        {
            self.events = Self::events_for(&self.component);
        }
        Ok(())
    }
    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error> {
        let mut state = Map::new();
        state.insert("state".into(), Value::String(self.state.clone()));
        state.insert("props".into(), Value::Object(self.props.clone()));
        Ok(FixtureResult {
            component: self.component.clone(),
            case: String::new(),
            events: self.events.clone(),
            focus: self.focus.clone(),
            accessibility: self.accessibility.clone(),
            final_state: Value::Object(state),
            screenshot: None,
        })
    }
    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error> {
        Ok(self.accessibility.clone())
    }
    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error> {
        Ok(None)
    }
}

pub fn run_fixture_case<A: NativeKitAdapter>(
    adapter: &mut A,
    component: &str,
    case: &FixtureCase,
    actions: &[FixtureAction],
) -> Result<FixtureResult, String>
where
    A::Error: std::fmt::Display,
{
    adapter
        .mount(&case.initial)
        .map_err(|error| error.to_string())?;
    for action in actions {
        adapter
            .apply_action(action)
            .map_err(|error| error.to_string())?;
    }
    let mut result = adapter
        .snapshot_semantics()
        .map_err(|error| error.to_string())?;
    result.component = component.to_owned();
    result.case = case.name.clone();
    result.accessibility = adapter
        .snapshot_accessibility()
        .map_err(|error| error.to_string())?;
    result.screenshot = adapter
        .capture_screenshot()
        .map_err(|error| error.to_string())?;
    validate_declared_contract(&result, case)?;
    Ok(result)
}

pub fn validate_declared_contract(
    result: &FixtureResult,
    case: &FixtureCase,
) -> Result<(), String> {
    let mut expected = result.clone();
    expected.events = case.expected.events.clone();
    expected.focus = case.expected.focus.clone();
    expected.accessibility = case.expected.accessibility.clone();
    match compare_fixture_result(&expected, result) {
        Ok(()) => Ok(()),
        Err(mismatches) => Err(format_mismatches(&mismatches)),
    }
}

fn format_mismatches(mismatches: &[FixtureResultMismatch]) -> String {
    mismatches
        .iter()
        .map(|mismatch| format!("{mismatch:?}"))
        .collect::<Vec<_>>()
        .join(", ")
}
