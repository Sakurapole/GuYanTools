//! Plugin-owned desktop instances. All operations use the authenticated
//! runtime identity. Run these blocking methods away from the UI thread.
use super::{AppError, GuyanApp};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub instance_id: String,
    pub widget_id: String,
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Instance {
    pub instance_id: String,
    pub widget_id: String,
    pub render: String,
    pub title: String,
    pub bounds: Bounds,
    pub visible: bool,
    pub active: bool,
    pub locked: bool,
    pub folded: bool,
    pub click_through: bool,
    pub text: Option<String>,
    pub appearance: Option<Value>,
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CardContext {
    #[serde(flatten)]
    pub instance: Instance,
    pub trigger: String,
    pub action: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct CardView {
    #[serde(skip_serializing_if = "String::is_empty")]
    pub value: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub message: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub body: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<Row>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refresh_after_ms: Option<u32>,
}
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Row {
    pub label: String,
    pub value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<u8>,
}

pub struct Desktop<'a>(&'a GuyanApp);
impl GuyanApp {
    pub fn desktop(&self) -> Desktop<'_> {
        Desktop(self)
    }
}
impl Desktop<'_> {
    fn call(&self, q: Value) -> Result<Value, AppError> {
        self.0.request("runtime.desktop.instances", q)
    }
    pub fn list(&self) -> Result<Vec<Instance>, AppError> {
        Ok(serde_json::from_value(self.call(json!({"op":"list"}))?)?)
    }
    pub fn get(&self, id: &str) -> Result<Instance, AppError> {
        Ok(serde_json::from_value(
            self.call(json!({"op":"get","instanceId":id}))?,
        )?)
    }
    pub fn pin(&self, widget: &str) -> Result<Instance, AppError> {
        Ok(serde_json::from_value(
            self.call(json!({"op":"pin","widgetId":widget}))?,
        )?)
    }
    pub fn unpin(&self, id: &str) -> Result<(), AppError> {
        self.call(json!({"op":"unpin","instanceId":id})).map(|_| ())
    }
    pub fn update(&self, id: &str, patch: Value) -> Result<Instance, AppError> {
        Ok(serde_json::from_value(self.call(
            json!({"op":"update","instanceId":id,"patch":patch}),
        )?)?)
    }
    pub fn set_bounds(&self, id: &str, bounds: Bounds) -> Result<Instance, AppError> {
        self.update(id, json!({"bounds":bounds}))
    }
    pub fn set_visible(&self, id: &str, visible: bool) -> Result<Instance, AppError> {
        self.update(id, json!({"visible":visible}))
    }
    pub fn set_appearance(&self, id: &str, appearance: Value) -> Result<Instance, AppError> {
        self.update(id, json!({"appearance":appearance}))
    }
    pub fn publish(&self, id: &str, view: CardView) -> Result<(), AppError> {
        self.call(json!({"op":"publish","instanceId":id,"view":view}))
            .map(|_| ())
    }
    pub fn refresh(&self, id: &str) -> Result<(), AppError> {
        self.call(json!({"op":"refresh","instanceId":id}))
            .map(|_| ())
    }
}
