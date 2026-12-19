use crate::{parse_color, Entry, MenuPanel, MenuRow, View};
use serde_json::{json, Value};
use slint::{ModelRc, SharedString, VecModel};

fn model<T: Clone + 'static>(values: Vec<T>) -> ModelRc<T> {
    ModelRc::new(VecModel::from(values))
}

/// Project the shared open path into a Slint menu viewport (logical pixels).
pub fn menu_panels(props: &Value, width: f32, height: f32) -> ModelRc<MenuPanel> {
    let panels = guyantools_native_ui_contract::menu::panels(props, width, height);
    model(
        panels
            .into_iter()
            .map(|panel| MenuPanel {
                x: panel.x,
                y: panel.y,
                width: panel.width,
                height: panel.height,
                has_icons: panel.rows.iter().any(|row| !row.icon.is_empty()),
                rows: model(
                    panel
                        .rows
                        .into_iter()
                        .map(|row| MenuRow {
                            index: row.index as i32,
                            y: row.y,
                            height: row.height,
                            label: row.label.into(),
                            icon: row.icon.into(),
                            disabled: row.disabled,
                            divider: row.divider,
                            danger: row.danger,
                            branch: row.branch,
                            active: row.active,
                            expanded: row.expanded,
                            left: row.left,
                        })
                        .collect(),
                ),
            })
            .collect(),
    )
}

fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(_) | Value::Bool(_) => v.to_string(),
        _ => String::new(),
    }
}
fn first(v: &Value, keys: &[&str], fallback: &str) -> SharedString {
    keys.iter()
        .find_map(|k| (!v[*k].is_null()).then(|| text(&v[*k])))
        .unwrap_or_else(|| fallback.into())
        .into()
}
fn contains(values: &Value, key: &str) -> bool {
    values
        .as_array()
        .is_some_and(|xs| xs.iter().any(|x| text(x) == key))
}
fn entry(value: &Value, props: &Value, depth: i32) -> Entry {
    let label = first(
        value,
        &["label", "message", "title", "name", "value"],
        &text(value),
    );
    let key = first(value, &["key", "id", "value"], &label);
    let branch = value["children"]
        .as_array()
        .is_some_and(|children| !children.is_empty());
    Entry {
        selectable: value["selectable"].as_bool().unwrap_or(!branch),
        selected: key == text(&props["value"]).as_str()
            || key == text(&props["selectedId"]).as_str()
            || contains(&props["selectedIds"], &key)
            || contains(&props["modelValue"], &key),
        expanded: contains(&props["expandedIds"], &key) || value["expanded"] == true,
        branch,
        disabled: value["disabled"] == true,
        locked: value["locked"] == true,
        divider: value["type"] == "divider" || value["divider"] == true,
        icon: first(value, &["iconText", "icon"], ""),
        detail: first(
            value,
            &["undoLabel", "badge", "meta", "description", "shortcut"],
            "",
        ),
        tint: parse_color(&label),
        depth,
        position: 0,
        key,
        label,
    }
}
fn flatten(nodes: &[Value], p: &Value, depth: i32, out: &mut Vec<Entry>) {
    for node in nodes {
        let row = entry(node, p, depth);
        let expanded = row.expanded;
        out.push(row);
        if expanded {
            if let Some(children) = node["children"].as_array() {
                flatten(children, p, depth + 1, out);
            }
        }
    }
}

// Navigation uses indices in the visual list so disabled tabs keep their space.
fn enabled_tabs(entries: &[Entry]) -> [i32; 5] {
    let enabled: Vec<_> = entries
        .iter()
        .enumerate()
        .filter(|(_, e)| !e.disabled)
        .map(|(i, _)| i as i32)
        .collect();
    if enabled.is_empty() {
        return [-1; 5];
    }
    let n = enabled.len();
    let i = enabled
        .iter()
        .position(|index| entries[*index as usize].selected)
        .unwrap_or(0);
    [
        enabled[0],
        enabled[n - 1],
        enabled[(i + n - 1) % n],
        enabled[(i + 1) % n],
        enabled[i],
    ]
}

pub fn component_view(kind: &str, p: &Value) -> View {
    let string = |k: &str, default: &str| first(p, &[k], default);
    let yes = |k: &str| p[k] == true;
    let number = |k: &str, default: f32| p[k].as_f64().map(|n| n as f32).unwrap_or(default);
    let value = first(p, &["value", "text", "name"], "");
    let value = if kind == "date-time-picker" {
        p["value"]
            .as_i64()
            .and_then(chrono::DateTime::from_timestamp_millis)
            .map(|dt| {
                SharedString::from(
                    dt.with_timezone(&chrono::Local)
                        .format("%Y-%m-%dT%H:%M")
                        .to_string(),
                )
            })
            .unwrap_or(value)
    } else {
        value
    };
    let query = string("query", "");
    let label = first(
        p,
        &["label", "title", "heading", "ariaLabel", "aria-label"],
        kind,
    );
    let open = if kind == "menu" {
        guyantools_native_ui_contract::menu::visible(p)
    } else {
        yes("open") || yes("expanded") || yes("visible")
    };
    let mut entries = Vec::new();
    let mut secondary = Vec::new();
    let list = match kind {
        "tree" => "nodes",
        "color-picker" => "swatches",
        "suggest-input" => "suggestions",
        "animated-timeline" => "steps",
        "select" | "font-picker" => "options",
        _ => "items",
    };
    if kind == "tree-node-item" {
        flatten(
            std::slice::from_ref(&p["node"]),
            p,
            number("level", 0.).clamp(0., 32.) as i32,
            &mut entries,
        );
    } else if let Some(items) = p[list].as_array().or_else(|| p["options"].as_array()) {
        flatten(items, p, 0, &mut entries);
    }
    if kind == "shared-layout" {
        // Keep Slint repeater identities stable as the driver rotates the list.
        for (i, row) in entries.iter_mut().enumerate() {
            row.position = i as i32;
        }
        entries.sort_by(|a, b| a.key.as_str().cmp(b.key.as_str()));
    }
    let display = entries
        .iter()
        .find(|x| x.key == value)
        .map(|x| x.label.clone())
        .unwrap_or_else(|| value.clone());
    if kind == "transfer-box" {
        // The source shows all choices. Target order follows the controlled keys.
        let mut seen = std::collections::HashSet::new();
        for key in p["modelValue"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            if seen.insert(key) {
                if let Some(row) = entries.iter().find(|row| row.key == key) {
                    secondary.push(row.clone());
                }
            }
        }
    }
    if matches!(kind, "font-picker" | "suggest-input" | "command-palette") {
        let needle = if kind == "suggest-input" && query.is_empty() {
            value.to_lowercase()
        } else {
            query.to_lowercase()
        };
        entries.retain(|e| {
            e.label.to_lowercase().contains(&needle) || e.key.to_lowercase().contains(&needle)
        });
    }
    let state = first(p, &["state", "status", "shape"], "");
    let samples = p["samples"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_f64)
        .map(|n| n.clamp(0., 1.) as f32)
        .collect();
    use chrono::{Datelike, Local, NaiveDate, NaiveTime, Timelike};
    let (date_part, time_part) = value.split_once(['T', ' ']).unwrap_or((&value, &value));
    let date = NaiveDate::parse_from_str(date_part, "%Y-%m-%d")
        .unwrap_or_else(|_| Local::now().date_naive());
    let time = NaiveTime::parse_from_str(time_part.get(..5).unwrap_or(time_part), "%H:%M")
        .unwrap_or_default();
    let tabs = if kind == "tabs" {
        enabled_tabs(&entries)
    } else {
        [-1; 5]
    };
    let lower = number("min", 0.);
    let upper = number("max", 100.).max(lower);
    View {
        kind: kind.into(),
        heading: first(p, &["heading", "title"], &label),
        description: first(
            p,
            &["description", "content", "subtitle", "body", "text", "hint"],
            "",
        ),
        hint: string("hint", ""),
        placeholder: string("placeholder", ""),
        aria_label: first(p, &["ariaLabel", "aria-label"], &label),
        action_label: string("actionLabel", ""),
        size: string("size", "md"),
        variant: first(
            p,
            &["variant", "tone"],
            match kind {
                "icon-button" => "ghost",
                "tabs" => "line",
                _ => "secondary",
            },
        ),
        position: first(p, &["position", "placement"], "right"),
        icon: string("icon", if kind == "icon-button" { "+" } else { "" }),
        prefix: string("prefix", ""),
        suffix: first(p, &["suffix", "unit"], ""),
        error: string("error", ""),
        input_type: string("type", "text"),
        disabled: yes("disabled"),
        checked: yes("checked"),
        mixed: yes("indeterminate"),
        hovered: yes("hovered"),
        pressed: yes("pressed"),
        focused: yes("focused"),
        active: yes("active"),
        read_only: yes("readOnly") || yes("readonly"),
        required: yes("required"),
        clearable: yes("clearable") || yes("allowEmpty"),
        transparent: yes("allowTransparent"),
        bordered: p["bordered"] != false,
        interactive: yes("interactive"),
        hoverable: yes("hoverable"),
        block: yes("block"),
        removable: yes("removable"),
        close_mask: p["closeOnMask"] != false,
        close_esc: p["closeOnEsc"] != false,
        loading: yes("loading") || state == "loading",
        failed: yes("failed") || state == "error",
        streaming: yes("streaming"),
        show_on_hover: p["showOnHover"] != false && !yes("alwaysVisible"),
        number: number("value", number("current", 0.)),
        lower,
        upper,
        step: number("step", 1.).max(0.0001),
        rows: number("rows", number("lines", 3.)).clamp(1., 20.) as i32,
        count: number("count", 16.).clamp(1., 100.) as i32,
        precision: number("precision", 0.).clamp(0., 6.) as i32,
        delay: number("holdMs", number("delay", 250.)).clamp(1., 60000.) as i32,
        minute_step: number("minuteStep", 1.).clamp(1., 60.) as i32,
        tint: parse_color(if kind == "color-picker" {
            &value
        } else {
            p["color"].as_str().unwrap_or("#5c9ded")
        }),
        offset: number("scrollTop", 0.),
        footer: string("footer", ""),
        source_title: string("sourceTitle", "Available"),
        target_title: string("targetTitle", "Selected"),
        empty_text: string("emptyText", ""),
        horizontal: p["layout"] == "horizontal",
        compact: yes("compact") || p["density"] == "compact",
        modal: p["modal"] != false && p["overlay"] != false,
        directory: yes("isDir"),
        subtle: yes("subtle"),
        danger: yes("danger"),
        show_input: p["showInput"] != false,
        padding: match p["padding"].as_str() {
            Some("none") => 0.,
            Some("sm") => 8.,
            Some("lg") => 24.,
            _ => 16.,
        },
        radius: match p["radius"].as_str() {
            Some("none") => 0.,
            Some("sm") => 6.,
            Some("lg") => 14.,
            _ if p["shape"] == "circle" => 24.,
            _ => 8.,
        },
        extent: string("width", "320")
            .trim_end_matches("px")
            .parse()
            .unwrap_or(320.),
        indent: number("indentSize", 16.),
        year: date.year(),
        month: date.month() as i32,
        day: date.day() as i32,
        hour: time.hour() as i32,
        minute: time.minute() as i32,
        with_time: kind == "time-picker" || kind == "date-time-picker" && p["mode"] != "date",
        can_add_all: entries.iter().any(|row| !row.selected && !row.disabled),
        can_remove_all: secondary.iter().any(|row| !row.locked),
        source_empty: string("sourceEmptyText", "暂无可选项"),
        target_empty: string("targetEmptyText", "暂无选择项"),
        resize_mode: string("resize", "vertical"),
        smooth_wheel: yes("smoothWheel"),
        scroll_y: p["y"] != false,
        always_visible: yes("alwaysVisible"),
        stretch: yes("stretch"),
        first_tab: tabs[0],
        last_tab: tabs[1],
        prev_tab: tabs[2],
        next_tab: tabs[3],
        active_tab: tabs[4],
        entries: model(entries),
        secondary: model(secondary),
        samples: model(samples),
        label,
        value,
        display,
        query,
        state,
        open,
    }
}

fn tree_node_at(props: &Value, index: usize) -> Option<&Value> {
    fn visit<'a>(props: &Value, nodes: &'a [Value], index: &mut usize) -> Option<&'a Value> {
        for node in nodes {
            if *index == 0 {
                return Some(node);
            }
            *index -= 1;
            if contains(
                &props["expandedIds"],
                node["id"].as_str().unwrap_or_default(),
            ) || node["expanded"] == true
            {
                if let Some(found) = node["children"]
                    .as_array()
                    .and_then(|children| visit(props, children, index))
                {
                    return Some(found);
                }
            }
        }
        None
    }
    let mut index = index;
    let nodes = props["nodes"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_else(|| std::slice::from_ref(&props["node"]));
    visit(props, nodes, &mut index)
}

fn tree_drag(kind: &str, p: &Value, action: &str, value: &str) -> Option<Value> {
    let mut parts = value.split(':');
    let source = tree_node_at(p, parts.next()?.parse().ok()?)?;
    if source["disabled"] == true {
        return None;
    }
    if action == "dragstart" {
        return Some(json!({"node":source}));
    }
    let target = tree_node_at(p, parts.next()?.parse().ok()?)?;
    let position = parts.next()?;
    if source["id"] == target["id"]
        || target["disabled"] == true
        || !matches!(position, "before" | "inside" | "after")
    {
        return None;
    }
    let mut detail = json!({"node":target,"position":position,"event":{"clientX":parts.next()?.parse::<f32>().ok()?,"clientY":parts.next()?.parse::<f32>().ok()?}});
    if kind == "tree" {
        detail["draggedNode"] = source.clone();
    }
    Some(detail)
}

pub fn dispatch_value(kind: &str, p: &Value, action: &str, value: &str) -> Value {
    if action == "child" {
        return value
            .parse::<usize>()
            .map_or(Value::Null, |index| json!(index));
    }
    if matches!(kind, "tree" | "tree-node-item")
        && matches!(action, "dragstart" | "node-drop" | "drop")
    {
        return tree_drag(kind, p, action, value).unwrap_or(Value::Null);
    }
    if action == "change" {
        if kind == "color-picker" {
            return json!(value.trim());
        }
        if matches!(kind, "tabs" | "select" | "font-picker") {
            let options = &p[if kind == "tabs" { "items" } else { "options" }];
            if let Some(original) = options
                .as_array()
                .into_iter()
                .flatten()
                .map(|opt| opt.get("value").unwrap_or(opt))
                .find(|key| text(key) == value)
            {
                return original.clone();
            }
        }
        if kind == "date-time-picker" && !value.is_empty() {
            if p["mode"] == "date" || p["valueFormat"] == "date" {
                return json!(value.split('T').next());
            }
            if let Ok(date) = chrono::NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M") {
                if p["valueFormat"] == "sql" {
                    return json!(date.format("%Y-%m-%d %H:%M:%S").to_string());
                }
                if p["valueFormat"] == "timestamp"
                    || p["valueFormat"].is_null() && p["valueType"] == "timestamp"
                {
                    if let Some(local) = date.and_local_timezone(chrono::Local).earliest() {
                        return json!(local.timestamp_millis());
                    }
                }
            }
        }
    }
    event_value(kind, action, value)
}

pub fn event_value(kind: &str, action: &str, value: &str) -> Value {
    match action {
        "change" if matches!(kind, "checkbox" | "radio" | "switch" | "setting-row") => {
            value.parse::<bool>().map_or(Value::Null, Value::Bool)
        }
        "input" | "change" if matches!(kind, "range" | "slider-field" | "compare-slider") => {
            value.parse::<f64>().map_or(Value::Null, |n| json!(n))
        }
        "input" | "change" | "query" | "toggle" | "select" | "transfer" | "dismiss" => json!(value),
        "undo" => json!({"id":value,"undo":true}),
        "reorder" | "transfer-move" => value
            .split_once(':')
            .and_then(|(a, b)| {
                Some(json!({"from": a.parse::<usize>().ok()?, "to": b.parse::<usize>().ok()?}))
            })
            .unwrap_or(Value::Null),
        "scroll" => json!({"scrollTop": value.parse::<f32>().unwrap_or_default()}),
        _ if value.is_empty() => Value::Null,
        _ => json!(value),
    }
}
