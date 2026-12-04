use serde::{Deserialize, Serialize};
pub mod adapter;
pub mod component_ids;
pub mod fixture_runner;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ComponentFixture {
    pub component: String,
    pub version: String,
    pub cases: Vec<FixtureCase>,
    pub actions: Vec<FixtureAction>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FixtureCase {
    pub name: String,
    pub initial: FixtureInitialState,
    pub expected: FixtureExpectedState,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FixtureInitialState {
    pub state: String,
    pub props: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FixtureAction {
    #[serde(rename = "type")]
    pub action_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FixtureExpectedState {
    pub events: Vec<String>,
    pub focus: Vec<String>,
    pub accessibility: Vec<String>,
}

pub fn decode_fixture(input: &str) -> Result<ComponentFixture, serde_json::Error> {
    serde_json::from_str(input)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_a_component_fixture() {
        let fixture = decode_fixture(include_str!("../../../../packages/ui-core/native-components/fixtures/button.json")).unwrap();
        assert_eq!(fixture.component, "button");
        assert!(fixture.cases.iter().any(|case| case.name == "default"));
        assert_eq!(fixture.cases[0].expected.events, vec!["gt-click"]);
    }

    #[test]
    fn generated_p0_contract_ids_and_events_are_available() {
        assert_eq!(component_ids::P0_COMPONENT_IDS.len(), 15);
        assert!(component_ids::P0_COMPONENT_EVENTS.iter().any(|(id, events)| *id == "button" && *events == ["gt-click"]));
    }
}
