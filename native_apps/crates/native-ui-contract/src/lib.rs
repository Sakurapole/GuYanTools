use serde::{Deserialize, Serialize};
pub mod adapter;
pub mod component_ids;
pub mod fixture_runner;
pub mod gallery;
pub mod menu;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ComponentDesignFixture {
    pub component: String,
    pub version: String,
    pub samples: Vec<DesignSample>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DesignSample {
    pub name: String,
    pub theme: String,
    #[serde(rename = "visualState")]
    pub visual_state: String,
    #[serde(rename = "tokenRefs")]
    pub token_refs: Vec<String>,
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

pub fn decode_design_fixture(input: &str) -> Result<ComponentDesignFixture, serde_json::Error> {
    serde_json::from_str(input)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_design_samples_without_shared_behavior_expectations() {
        let fixture = decode_design_fixture(include_str!(
            "../../../../packages/ui-core/native-components/fixtures/button.json"
        ))
        .unwrap();
        assert_eq!(fixture.component, "button");
        assert!(fixture
            .samples
            .iter()
            .any(|sample| sample.name == "light-normal"));
        assert!(fixture
            .samples
            .iter()
            .any(|sample| sample.name == "dark-normal"));
        assert!(fixture
            .samples
            .iter()
            .all(|sample| !sample.token_refs.is_empty()));
        assert_eq!(component_ids::DESIGN_LANGUAGE_VERSION, fixture.version);
    }

    #[test]
    fn generated_p0_design_component_ids_are_available() {
        assert_eq!(component_ids::P0_COMPONENT_IDS.len(), 15);
        assert!(component_ids::P0_COMPONENT_IDS.contains(&"button"));
    }
}
