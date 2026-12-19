use super::interaction::apply;
use super::*;

#[test]
fn generated_is_opt_in_and_rejects_unknown_or_stale_stories() {
    let mut g = Gallery::default();
    assert!(!g.generated());
    for id in [
        "switch",
        "radio",
        "checkbox",
        "button",
        "icon-button",
        "setting-row",
        "card",
        "toolbar",
        "panel-header",
    ] {
        assert!(g.set_story(
            json!({"component":id,"revision":2,"props":{},"implementation":"generated"})
        ));
        assert!(g.generated());
    }
    assert!(!g.set_story(
        json!({"component":"tabs","revision":3,"props":{},"implementation":"generated"})
    ));
    assert!(!g.set_story(
        json!({"component":"input","revision":4,"props":{},"implementation":"generated"})
    ));
    assert!(!g.set_story(json!({"component":"button","revision":1,"props":{}})));
    assert!(g.generated());
    assert!(g.set_story(json!({"component":"checkbox","revision":3,"props":{"indeterminate":true},"implementation":"generated"})));
    g.dispatch("change", json!(true));
    assert_eq!(g.props(), &json!({"indeterminate":false,"checked":true}));
    assert!(g.set_story(json!({"component":"tabs","revision":4,"props":{}})));
    assert!(!g.generated());
}

#[test]
fn stale_story_cannot_replace_selected_component() {
    let mut g = Gallery::default();
    assert!(g.set_story(
        json!({"component":"switch","dark":true,"revision":5,"props":{"checked":true}})
    ));
    assert!(!g.set_story(json!({"component":"button","revision":4,"props":{}})));
    assert!(g.is_dark());
    g.dispatch("activate", Value::Null);
    assert_eq!(g.props()["checked"], false);
}
#[test]
fn form_constraints_and_event_details() {
    let mut p = json!({"checked":false,"indeterminate":true});
    assert_eq!(
        apply("checkbox", &mut p, "activate", Value::Null),
        vec![(
            "gt-change".into(),
            json!({"checked":true,"indeterminate":false})
        )]
    );
    let mut p = json!({"value":"a","options":[{"value":"a"},{"value":"b","disabled":true},{"value":"c"}],"open":true});
    assert!(apply("select", &mut p, "change", json!("b")).is_empty());
    assert_eq!(p["value"], "a");
    apply("select", &mut p, "change", json!("c"));
    assert_eq!(p["open"], false);
    let mut p = json!({"step":5,"min":10,"max":40});
    apply("range", &mut p, "change", json!(27));
    assert_eq!(p["value"], 25);
    apply("range", &mut p, "change", json!(65));
    assert_eq!(p["value"], 40);
    let mut p = json!({"readOnly":true,"value":"原值"});
    assert!(apply("input", &mut p, "input", json!("x")).is_empty());
    assert_eq!(p["value"], "原值");
}
#[test]
fn dismiss_reasons_and_locked_rows() {
    let mut p = json!({"open":true,"closeOnEsc":false});
    assert!(apply("dialog", &mut p, "close", json!("escape")).is_empty());
    assert_eq!(p["open"], true);
    apply("dialog", &mut p, "close", json!("button"));
    assert_eq!(p["open"], false);
    let mut p = json!({"items":[{"key":"a","locked":true},{"key":"b"}],"modelValue":["a"]});
    assert!(apply("transfer-box", &mut p, "transfer", json!("a")).is_empty());
    apply("transfer-box", &mut p, "transfer", json!("b"));
    assert_eq!(p["modelValue"], json!(["a", "b"]));
}
#[test]
fn nested_tree_and_reorder() {
    let mut p = json!({"nodes":[{"id":"root","children":[{"id":"child"}]}]});
    apply("tree", &mut p, "toggle", json!("root"));
    assert_eq!(p["expandedIds"], json!(["root"]));
    apply("tree", &mut p, "select", json!("child"));
    assert_eq!(p["selectedId"], "child");
    let mut p = json!({"items":[{"id":"a"},{"id":"b"}]});
    let event = apply("reorder-list", &mut p, "reorder", json!({"from":0,"to":1}));
    assert_eq!(event[0].1["order"], json!(["b", "a"]));
    assert!(apply("reorder-list", &mut p, "reorder", json!({"from":0,"to":8})).is_empty());
}

#[test]
fn transfer_preserves_order_and_locked_items() {
    let mut p = json!({"items":[{"key":"a","locked":true},{"key":"b"},{"key":"c","disabled":true},{"key":"d"}],"modelValue":["a","a","unknown"]});
    apply("transfer-box", &mut p, "transfer-add-all", Value::Null);
    assert_eq!(p["modelValue"], json!(["a", "b", "d"]));
    apply("transfer-box", &mut p, "transfer-up", json!("d"));
    assert_eq!(p["modelValue"], json!(["a", "d", "b"]));
    apply(
        "transfer-box",
        &mut p,
        "transfer-move",
        json!({"from":2,"to":0}),
    );
    assert_eq!(p["modelValue"], json!(["b", "a", "d"]));
    apply("transfer-box", &mut p, "transfer-remove-all", Value::Null);
    assert_eq!(p["modelValue"], json!(["a"]));
}
#[test]
fn optional_date_limits_do_not_block_selection() {
    let mut p = json!({"min":"","max":""});
    apply("date-picker", &mut p, "change", json!("2026-12-16"));
    assert_eq!(p["value"], "2026-12-16");
    p["min"] = json!("2026-12-16");
    assert!(apply("date-picker", &mut p, "change", json!("2026-12-15")).is_empty());
}
