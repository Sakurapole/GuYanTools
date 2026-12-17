//! Controlled state for the component examples. Frameworks own hit testing, layout and focus.
use serde_json::{json, Value};

type Events = Vec<(String, Value)>;
fn event(name: &str, detail: Value) -> Events {
    vec![(format!("gt-{name}"), detail)]
}
fn toggle(list: &mut Value, id: Value) {
    if !list.is_array() {
        *list = json!([]);
    }
    let items = list.as_array_mut().unwrap();
    if items.contains(&id) {
        items.retain(|v| v != &id);
    } else {
        items.push(id);
    }
}
fn find_node<'a>(nodes: &'a Value, id: &Value) -> Option<&'a Value> {
    nodes.as_array()?.iter().find_map(|node| {
        if node["id"] == *id {
            Some(node)
        } else {
            find_node(&node["children"], id)
        }
    })
}
fn overlay(kind: &str, p: &mut Value, open: bool, reason: &Value) -> Events {
    if !open
        && (p["persistent"] == true
            || match reason.as_str() {
                Some("escape" | "esc") => p["closeOnEsc"] == false,
                Some("outside") => {
                    p["closeOnOutside"] == false || p["closeOnClickOutside"] == false
                }
                Some("mask") => p["closeOnMask"] == false,
                _ => false,
            })
        && matches!(reason.as_str(), Some("escape" | "esc" | "outside" | "mask"))
    {
        return vec![];
    }
    p["open"] = open.into();
    if kind == "menu" {
        p["visible"] = open.into();
    }
    if kind == "popup-surface" {
        p["modelValue"] = open.into();
    }
    match kind {
        "menu" if !open => event("close", json!({"reason":reason})),
        "select" => event(if open { "focus" } else { "blur" }, Value::Null),
        "command-palette" if !open => event("close", Value::Null),
        "disclosure" => event("open-change", json!({"open":open})),
        _ => {
            let mut events = event("open-change", json!({"open":open,"reason":reason}));
            if kind == "popup-surface" {
                events.extend(event(if open { "open" } else { "close" }, Value::Null));
            }
            if kind == "drawer" && !open {
                events.extend(event("after-close", Value::Null));
            }
            events
        }
    }
}
fn update_value(kind: &str, p: &mut Value, action: &str, mut value: Value) -> Events {
    if p["readOnly"] == true {
        return vec![];
    }
    if matches!(kind, "select" | "tabs" | "font-picker") {
        let items = &p[if kind == "tabs" { "items" } else { "options" }];
        if !items.as_array().is_some_and(|xs| {
            xs.iter()
                .any(|x| (x["value"] == value || *x == value) && x["disabled"] != true)
        }) {
            return vec![];
        }
        if kind != "tabs" {
            p["open"] = false.into();
            p["query"] = json!("");
        }
    }
    if matches!(kind, "range" | "slider-field" | "compare-slider") {
        let Some(n) = value.as_f64() else {
            return vec![];
        };
        let min = p["min"].as_f64().unwrap_or(0.);
        let max = p["max"].as_f64().unwrap_or(100.).max(min);
        let step = p["step"].as_f64().filter(|s| *s > 0.).unwrap_or(1.);
        let n = (min + ((n - min) / step).round() * step).clamp(min, max);
        value = if n.fract() == 0. {
            json!(n as i64)
        } else {
            json!((n * 1e9).round() / 1e9)
        };
    }
    if matches!(kind, "input" | "textarea") {
        if let (Some(limit), Some(text)) = (p["maxLength"].as_u64(), value.as_str()) {
            value = json!(text.chars().take(limit as usize).collect::<String>());
        }
    }
    if matches!(
        kind,
        "date-picker" | "time-picker" | "date-time-picker" | "color-picker"
    ) {
        if let Some(date) = value.as_str().filter(|date| !date.is_empty()) {
            if p["min"]
                .as_str()
                .is_some_and(|min| !min.is_empty() && date < min)
                || p["max"]
                    .as_str()
                    .is_some_and(|max| !max.is_empty() && date > max)
            {
                return vec![];
            }
        }
        p["open"] = false.into();
    }
    p["value"] = value.clone();
    if kind == "suggest-input" && matches!(action, "change" | "select") {
        p["open"] = false.into();
        return vec![
            ("gt-input".into(), json!({"value":value})),
            ("gt-select".into(), json!({"value":value})),
        ];
    }
    event(action, json!({"value":value}))
}

pub(super) fn apply(kind: &str, p: &mut Value, action: &str, value: Value) -> Events {
    if p["disabled"] == true {
        return vec![];
    }
    let action = action.strip_prefix("gt-").unwrap_or(action);
    match action {
        "activate" | "change"
            if matches!(kind, "switch" | "checkbox" | "radio" | "setting-row") =>
        {
            let checked = kind == "radio" || value.as_bool().unwrap_or(p["checked"] != true);
            p["checked"] = checked.into();
            let mut detail = json!({"checked":checked});
            if kind == "checkbox" {
                p["indeterminate"] = false.into();
                detail["indeterminate"] = false.into();
            }
            if kind == "radio" {
                detail["value"] = p["value"].clone();
            }
            event("change", detail)
        }
        "activate" if kind == "expandable-card" || kind == "toast-stack" => {
            p["expanded"] = json!(p["expanded"] != true);
            event("expanded-change", json!({"expanded":p["expanded"]}))
        }
        "activate"
            if matches!(kind, "magnetic-dock" | "command-palette" | "radial-menu")
                && !value.is_null() =>
        {
            if !p["items"]
                .as_array()
                .is_some_and(|xs| xs.iter().any(|x| x["id"] == value && x["disabled"] != true))
            {
                return vec![];
            }
            if kind == "radial-menu" {
                p["open"] = false.into();
            }
            event("activate", json!({"id":value}))
        }
        "activate"
            if matches!(
                kind,
                "select"
                    | "font-picker"
                    | "menu"
                    | "dialog"
                    | "drawer"
                    | "popup-surface"
                    | "tooltip"
                    | "disclosure"
                    | "date-picker"
                    | "time-picker"
                    | "date-time-picker"
                    | "color-picker"
                    | "radial-menu"
            ) =>
        {
            overlay(kind, p, p["open"] != true, &value)
        }
        "open" | "close" => overlay(kind, p, action == "open", &value),
        "query" => {
            p["query"] = value.clone();
            event("input", json!({"value":value}))
        }
        "clear" if p["clearable"] != false => {
            let mut emitted = update_value(kind, p, "change", json!(""));
            if kind == "date-picker" {
                emitted.extend(event("clear", Value::Null));
            }
            emitted
        }
        "toggle" | "select" | "activate" | "contextmenu"
            if matches!(kind, "tree" | "tree-node-item") =>
        {
            let node = if kind == "tree" {
                find_node(&p["nodes"], &value)
            } else if p["node"]["id"] == value {
                Some(&p["node"])
            } else {
                find_node(&p["node"]["children"], &value)
            };
            let Some(node) = node.filter(|n| n["disabled"] != true).cloned() else {
                return vec![];
            };
            if action == "toggle" {
                if !node["children"].as_array().is_some_and(|xs| !xs.is_empty()) {
                    return vec![];
                }
                toggle(&mut p["expandedIds"], value);
                if kind == "tree" {
                    return event("expanded-change", json!({"value":p["expandedIds"]}));
                }
            } else if matches!(action, "select" | "activate") {
                if node["selectable"] == false {
                    return vec![];
                }
                p["selectedId"] = value;
            }
            event(action, json!({"node":node}))
        }
        "input" | "change" | "select" => update_value(kind, p, action, value),
        name if kind == "transfer-box" && name.starts_with("transfer") => transfer(p, name, value),
        "reorder" => {
            let (Some(from), Some(to), Some(items)) = (
                value["from"].as_u64(),
                value["to"].as_u64(),
                p["items"].as_array_mut(),
            ) else {
                return vec![];
            };
            if from == to || from.max(to) >= items.len() as u64 {
                return vec![];
            }
            let row = items.remove(from as usize);
            let id = row["id"].clone();
            items.insert(to as usize, row);
            event(
                "reorder",
                json!({"from":from,"to":to,"id":id,"order":items.iter().map(|i|&i["id"]).collect::<Vec<_>>()}),
            )
        }
        "dismiss" => {
            let id = value.get("id").unwrap_or(&value);
            let Some(items) = p["items"].as_array_mut() else {
                return vec![];
            };
            let Some(index) = items.iter().position(|i| &i["id"] == id) else {
                return vec![];
            };
            items.remove(index);
            event("dismiss", json!({"id":id,"undo":value["undo"]==true}))
        }
        "activate" | "click" => event("click", json!({"disabled":false})),
        "remove" if p["removable"] == false => vec![],
        "scroll" => {
            p["scrollTop"] = value["scrollTop"].clone();
            event("scroll", value)
        }
        "advance" => {
            advance(kind, p);
            event("advance", Value::Null)
        }
        _ => event(action, value),
    }
}

fn transfer(p: &mut Value, action: &str, value: Value) -> Events {
    let Some(items) = p["items"].as_array() else {
        return vec![];
    };
    let lookup = |key: &Value| items.iter().find(|item| &item["key"] == key);
    let mut next = Vec::new();
    for key in p["modelValue"].as_array().into_iter().flatten() {
        if lookup(key).is_some() && !next.contains(key) {
            next.push(key.clone());
        }
    }
    match action {
        "transfer" => {
            let Some(item) = lookup(&value) else {
                return vec![];
            };
            if next.contains(&value) {
                if item["locked"] == true {
                    return vec![];
                }
                next.retain(|key| key != &value);
            } else if item["disabled"] != true {
                next.push(value);
            } else {
                return vec![];
            }
        }
        "transfer-add-all" => {
            for item in items {
                if item["disabled"] != true && !next.contains(&item["key"]) {
                    next.push(item["key"].clone());
                }
            }
        }
        "transfer-remove-all" => {
            next.retain(|key| lookup(key).is_some_and(|item| item["locked"] == true))
        }
        "transfer-up" | "transfer-down" | "transfer-move" => {
            let (from, to) = if action == "transfer-move" {
                let (Some(from), Some(to)) = (value["from"].as_u64(), value["to"].as_u64()) else {
                    return vec![];
                };
                (from as usize, to as usize)
            } else {
                let Some(i) = next.iter().position(|key| key == &value) else {
                    return vec![];
                };
                (
                    i,
                    if action == "transfer-up" {
                        i.saturating_sub(1)
                    } else {
                        i + 1
                    },
                )
            };
            if from == to || from.max(to) >= next.len() {
                return vec![];
            }
            let item = next.remove(from);
            next.insert(to, item);
        }
        _ => return vec![],
    }
    p["modelValue"] = Value::Array(next);
    event("change", json!({"value":p["modelValue"]}))
}

fn advance(kind: &str, p: &mut Value) {
    let n = p["iteration"].as_u64().unwrap_or(0).wrapping_add(1) as usize;
    p["iteration"] = json!(n);
    match kind {
        "animated-number" => p["value"] = json!([128.6, 962.3][n % 2]),
        "morph-icon" => p["shape"] = json!(["play", "pause", "check", "close", "plus"][n % 5]),
        "progress-ring" => {
            p["value"] = json!([42, 83, 100, 30][n % 4]);
            p["failed"] = json!(n % 4 == 3);
        }
        "liquid-progress" => p["value"] = json!([34, 75, 100, 0][n % 4]),
        "skeleton-morph" => p["loading"] = json!(p["loading"] != true),
        "status-beacon" => p["status"] = json!(["connecting", "online", "error", "offline"][n % 4]),
        "animated-timeline" => {
            p["current"] = json!(n % (p["steps"].as_array().map_or(0, Vec::len) + 1))
        }
        "stream-text" => {
            p["text"] = json!(format!(
                "{}\n已解析第 {n} 个文件",
                p["text"].as_str().unwrap_or("")
            ))
        }
        "toast-stack" => {
            if let Some(items) = p["items"].as_array_mut() {
                items.insert(
                    0,
                    json!({"id":format!("new{n}"),"message":format!("新任务 {n}")}),
                );
            }
        }
        "shared-layout" => {
            if let Some(xs) = p["items"].as_array_mut().filter(|xs| !xs.is_empty()) {
                xs.rotate_right(1);
            }
        }
        "activity-wave" => {
            if let Some(xs) = p["samples"].as_array_mut().filter(|xs| !xs.is_empty()) {
                xs.rotate_left(1);
            }
        }
        _ => {}
    }
}
