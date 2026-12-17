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

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KitAvailability {
    Available,
    Unavailable { reason: String },
}

// Optional harness API for framework-local behavior tests. Shared design fixtures never compare these fields.
pub trait NativeKitAdapter {
    type Error;
    fn availability(&self) -> KitAvailability;
    fn mount(&mut self, initial: &FixtureInitialState) -> Result<(), Self::Error>;
    fn apply_action(&mut self, action: &FixtureAction) -> Result<(), Self::Error>;
    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error>;
    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error>;
    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error>;
}
