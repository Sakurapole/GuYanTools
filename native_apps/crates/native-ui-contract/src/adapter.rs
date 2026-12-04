use crate::{FixtureAction, FixtureInitialState};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FixtureResult {
    pub component: String,
    pub case: String,
    pub events: Vec<String>,
    pub focus: Vec<String>,
    pub accessibility: Vec<String>,
    pub final_state: Value,
    pub screenshot: Option<String>,
}

impl FixtureResult {
    pub fn new(
        component: impl Into<String>,
        case: impl Into<String>,
        events: Vec<&str>,
        focus: Vec<&str>,
        accessibility: Vec<&str>,
        final_state: Value,
    ) -> Self {
        Self {
            component: component.into(),
            case: case.into(),
            events: events.into_iter().map(str::to_owned).collect(),
            focus: focus.into_iter().map(str::to_owned).collect(),
            accessibility: accessibility.into_iter().map(str::to_owned).collect(),
            final_state,
            screenshot: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FixtureResultMismatch {
    Component,
    Case,
    Events,
    Focus,
    Accessibility,
    FinalState,
}

pub fn compare_fixture_result(
    expected: &FixtureResult,
    actual: &FixtureResult,
) -> Result<(), Vec<FixtureResultMismatch>> {
    let mut mismatches = Vec::new();
    if expected.component != actual.component {
        mismatches.push(FixtureResultMismatch::Component);
    }
    if expected.case != actual.case {
        mismatches.push(FixtureResultMismatch::Case);
    }
    if expected.events != actual.events {
        mismatches.push(FixtureResultMismatch::Events);
    }
    if expected.focus != actual.focus {
        mismatches.push(FixtureResultMismatch::Focus);
    }
    if expected.accessibility != actual.accessibility {
        mismatches.push(FixtureResultMismatch::Accessibility);
    }
    if expected.final_state != actual.final_state {
        mismatches.push(FixtureResultMismatch::FinalState);
    }
    if mismatches.is_empty() {
        Ok(())
    } else {
        Err(mismatches)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KitAvailability {
    Available,
    Unavailable { reason: String },
}

pub trait NativeKitAdapter {
    type Error;
    fn availability(&self) -> KitAvailability;
    fn mount(&mut self, initial: &FixtureInitialState) -> Result<(), Self::Error>;
    fn apply_action(&mut self, action: &FixtureAction) -> Result<(), Self::Error>;
    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error>;
    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error>;
    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error>;
}
