//! Cascading menu state shared by the native kits. Each open level is addressed by
//! a row index in its parent, so sibling groups can reuse the same action ids.
use serde_json::{json, Value};

mod layout;
#[cfg(test)]
mod tests;
pub use layout::{panels, MenuPanel, MenuRow};

type Events = Vec<(String, Value)>;

/// The Web Component uses visible; older native callers may supply only open.
pub fn visible(p: &Value) -> bool {
    p["visible"].as_bool().unwrap_or(p["open"] == true)
}
fn divider(row: &Value) -> bool {
    row["divider"] == true || row["type"] == "divider"
}
fn enabled(row: &Value) -> bool {
    (row.is_object() || row.is_string()) && !divider(row) && row["disabled"] != true
}
fn children(row: &Value) -> Option<&[Value]> {
    row["children"]
        .as_array()
        .filter(|items| !items.is_empty())
        .map(Vec::as_slice)
}
fn label(row: &Value) -> &str {
    row["label"]
        .as_str()
        .or_else(|| row.as_str())
        .or_else(|| row["id"].as_str())
        .unwrap_or("")
}
fn id(row: &Value) -> Value {
    if !row["id"].is_null() {
        row["id"].clone()
    } else {
        json!(label(row))
    }
}

/// Discard a stale suffix if a host replaces, disables or removes a branch.
fn levels(p: &Value) -> Vec<(&[Value], Option<usize>)> {
    let mut items = p["items"].as_array().map_or(&[][..], Vec::as_slice);
    let mut levels = Vec::new();
    for index in p["menuPath"].as_array().into_iter().flatten() {
        let Some(index) = index.as_u64().map(|n| n as usize) else {
            break;
        };
        let Some(submenu) = items
            .get(index)
            .filter(|row| enabled(row))
            .and_then(children)
        else {
            break;
        };
        levels.push((items, Some(index)));
        items = submenu;
    }
    let focus = p["menuFocus"]
        .as_u64()
        .map(|n| n as usize)
        .filter(|&i| items.get(i).is_some_and(enabled));
    levels.push((items, focus));
    levels
}

fn set_path(p: &mut Value, path: &[usize], focus: Option<usize>) {
    p["menuPath"] = json!(path);
    p["menuFocus"] = json!(focus);
}

fn show(p: &mut Value, open: bool, reason: &str) -> Events {
    if !open
        && (matches!(reason, "escape" | "esc") && p["closeOnEsc"] == false
            || reason == "outside"
                && (p["closeOnOutside"] == false || p["closeOnClickOutside"] == false)
            || reason == "mask" && p["closeOnMask"] == false
            || matches!(reason, "escape" | "esc" | "outside" | "mask") && p["persistent"] == true)
    {
        return vec![];
    }
    p["open"] = open.into();
    p["visible"] = open.into();
    set_path(p, &[], None);
    if open {
        vec![(
            "gt-open-change".into(),
            json!({"open":true,"reason":reason}),
        )]
    } else {
        vec![("gt-close".into(), json!({"reason":reason}))]
    }
}

fn target(value: &Value) -> Option<(usize, usize)> {
    if let Some(text) = value.as_str() {
        let (depth, index) = text.split_once(':')?;
        return Some((depth.parse().ok()?, index.parse().ok()?));
    }
    Some((value[0].as_u64()? as usize, value[1].as_u64()? as usize))
}

/// Apply native pointer and keyboard actions. Hover and navigation change only the
/// local path. A leaf emits its own click followed by one close for the entire tree.
pub fn apply(p: &mut Value, action: &str, value: Value) -> Events {
    if !p.is_object() || p["disabled"] == true {
        return vec![];
    }
    let action = action.strip_prefix("gt-").unwrap_or(action);
    let key = value.as_str().unwrap_or_default();
    if action == "open" || (action == "activate" && !visible(p)) {
        return show(p, true, key);
    }
    if !visible(p) {
        return vec![];
    }
    let levels = levels(p);
    let depth = levels.len() - 1;
    let mut path: Vec<usize> = levels[..depth].iter().filter_map(|(_, i)| *i).collect();
    let (items, focus) = levels[depth];
    let (level, index) = match action {
        "menu-hover" | "menu-pick" => {
            let Some(pair) = target(&value) else {
                return vec![];
            };
            pair
        }
        "menu-key" if matches!(key, "Escape" | "ArrowLeft") => {
            if let Some(parent) = path.pop() {
                set_path(p, &path, Some(parent));
            } else if key == "Escape" {
                return show(p, false, "escape");
            }
            return vec![];
        }
        "menu-key" if matches!(key, "ArrowDown" | "ArrowUp" | "Home" | "End") => {
            let mut choices = items
                .iter()
                .enumerate()
                .filter(|(_, row)| enabled(row))
                .map(|(i, _)| i);
            let next = match key {
                "Home" => choices.next(),
                "End" => choices.next_back(),
                "ArrowUp" => choices
                    .clone()
                    .rfind(|&i| focus.is_none_or(|n| i < n))
                    .or_else(|| choices.next_back()),
                _ => choices
                    .clone()
                    .find(|&i| focus.is_none_or(|n| i > n))
                    .or_else(|| choices.next()),
            };
            set_path(p, &path, next);
            return vec![];
        }
        "menu-key" if matches!(key, "ArrowRight" | "Enter" | " " | "Space") => {
            let Some(index) = focus else {
                set_path(p, &path, items.iter().position(enabled));
                return vec![];
            };
            if key == "ArrowRight" && children(&items[index]).is_none() {
                return vec![];
            }
            (depth, index)
        }
        "close" => return show(p, false, key),
        "activate" if value.is_null() => return show(p, false, "programmatic"),
        "activate" | "click" => {
            let Some(index) = items.iter().position(|row| id(row) == value) else {
                return vec![];
            };
            (depth, index)
        }
        _ => return vec![],
    };
    let Some(item) = levels.get(level).and_then(|(rows, _)| rows.get(index)) else {
        return vec![];
    };
    path.truncate(level);
    if !enabled(item) {
        if action == "menu-hover" {
            set_path(p, &path, None);
        }
    } else if let Some(submenu) = children(item) {
        path.push(index);
        let focus = if action == "menu-hover" {
            None
        } else {
            submenu.iter().position(enabled)
        };
        set_path(p, &path, focus);
    } else if action == "menu-hover" {
        set_path(p, &path, Some(index));
    } else {
        let mut events = vec![("gt-click".into(), json!({"id":id(item),"disabled":false}))];
        events.extend(show(p, false, "select"));
        return events;
    }
    vec![]
}
