//! Shared component-family reducer contract.
//!
//! The three UI kits convert platform input into Action, call reduce, render the
//! returned state, and forward Event. Business decisions stay here instead of
//! being reimplemented in each renderer.
use serde_json::Value;

#[derive(Debug, Clone, PartialEq)]
pub enum Action {
    Named { name: String, value: Value },
}

impl Action {
    pub fn named(name: impl Into<String>, value: Value) -> Self {
        Self::Named {
            name: name.into(),
            value,
        }
    }

    fn parts(self) -> (String, Value) {
        match self {
            Self::Named { name, value } => (name, value),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    pub name: String,
    pub detail: Value,
}

pub fn family(component: &str) -> Option<&'static str> {
    crate::generated::family(component)
}

pub fn reduce(component: &str, props: &mut Value, action: Action) -> Vec<Event> {
    let (name, value) = action.parts();
    crate::gallery::reduce(component, props, &name, value)
        .into_iter()
        .map(|(name, detail)| Event { name, detail })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn classifies_the_shared_component_families() {
        assert_eq!(family("input"), Some("form"));
        assert_eq!(family("dialog"), Some("popup"));
        assert_eq!(family("tabs"), Some("navigation"));
        assert_eq!(family("tree"), Some("hierarchy"));
        assert_eq!(family("button"), Some("action"));
    }

    #[test]
    fn form_reducer_emits_the_web_input_event() {
        let mut props = json!({"value":"before","disabled":false});
        let events = reduce("input", &mut props, Action::named("input", json!("after")));
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].name, "gt-input");
        assert_eq!(events[0].detail, json!({"value":"after"}));
        assert_eq!(props["value"], "after");
    }

    #[test]
    fn popup_reducer_keeps_close_policy_in_one_place() {
        let mut props = json!({"open":true,"closeOnEsc":true,"persistent":false});
        let events = reduce(
            "dialog",
            &mut props,
            Action::named("close", json!("escape")),
        );
        assert_eq!(events[0].name, "gt-open-change");
        assert_eq!(events[0].detail, json!({"open":false,"reason":"escape"}));
        assert_eq!(props["open"], false);
    }

    #[test]
    fn hierarchy_reducer_preserves_reorder_event_shape() {
        let mut props = json!({"items":[{"id":"a"},{"id":"b"},{"id":"c"}]});
        let events = reduce(
            "reorder-list",
            &mut props,
            Action::named("reorder", json!({"from":0,"to":2})),
        );
        assert_eq!(events[0].name, "gt-reorder");
        assert_eq!(
            events[0].detail,
            json!({"from":0,"to":2,"id":"a","order":["b","c","a"]})
        );
    }
}
