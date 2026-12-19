use guyantools_native_ui_contract::{adapter::NativeKitAdapter, FixtureInitialState};
use guyantools_native_ui_kit_slint::{component_view, event_value, SlintKitAdapter};
use guyantools_ui_tokens::ThemeMode;
use serde_json::{json, Value};
use slint::Model;

#[test]
fn storybook_catalog_renders_real_pixels() {
    let output = std::process::Command::new("node")
        .args(["--input-type=module", "-e", "import {stories} from '../../../packages/ui-storybook/gallery/catalog.mjs'; process.stdout.write(JSON.stringify(stories))"])
        .output().expect("Node is required to read the shared catalog");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stories: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap();
    assert!(stories.len() >= 61);
    let mut blank = Vec::new();
    for story in stories {
        let kind = story["id"].as_str().unwrap();
        for theme in [ThemeMode::Light, ThemeMode::Dark] {
            let mut adapter = SlintKitAdapter::with_theme(kind, theme);
            adapter
                .mount(&FixtureInitialState {
                    state: "normal".into(),
                    props: story["props"].clone(),
                })
                .unwrap();
            let screenshot = adapter.capture_screenshot().unwrap().unwrap();
            let bytes = std::fs::read(screenshot).unwrap();
            let rgb = &bytes[b"P6\n420 260\n255\n".len()..];
            // Sample only the icon bounds, excluding labels and row borders.
            if matches!(kind, "magnetic-dock" | "command-palette" | "reorder-list") {
                for i in 0..5 {
                    let (cx, cy) = match kind {
                        "magnetic-dock" => (86 + i * 62, 110),
                        "command-palette" => (44, 85 + i * 36),
                        _ => (90, 45 + i * 42),
                    };
                    let mut contrast = 0;
                    for y in cy - 10..cy + 10 {
                        let red = |x: usize| rgb[3 * (420 * y + x)];
                        contrast += (cx - 10..cx + 10)
                            .filter(|&x| red(x).abs_diff(red(cx - 11)) > 50)
                            .count();
                    }
                    assert!(contrast > 15, "{kind} {theme:?} icon {i} missing");
                }
            }
            let ink = rgb.chunks_exact(3).filter(|px| *px != &rgb[..3]).count();
            if ink < 24 {
                blank.push(format!("{kind}/{theme:?}"));
            }
        }
    }
    assert!(blank.is_empty(), "blank previews: {blank:?}");
}

#[test]
fn generated_tree_child_indices_are_numeric() {
    use guyantools_native_ui_kit_slint::dispatch_value;

    assert_eq!(dispatch_value("card", &json!({}), "child", "7"), json!(7));
    assert_eq!(
        dispatch_value("toolbar", &json!({}), "child", "not-an-index"),
        Value::Null
    );
}

#[test]
fn controlled_entries_and_event_types() {
    let view = component_view(
        "select",
        &json!({"options":[{"label":"First","value":"a","disabled":true},{"label":"Second","value":"b"}],"value":"b"}),
    );
    assert_eq!(view.display, "Second");
    assert!(view.entries.row_data(0).unwrap().disabled);
    assert!(view.entries.row_data(1).unwrap().selected);
    assert_eq!(
        event_value("reorder-list", "reorder", "2:1"),
        json!({"from":2,"to":1})
    );
    assert_eq!(event_value("input", "input", ""), json!(""));
    assert_eq!(event_value("range", "change", "5.5"), json!(5.5));
    assert_eq!(event_value("button", "activate", ""), Value::Null);
}

#[test]
fn tree_expansion_and_transfer_order_follow_props() {
    let mut p = json!({"nodes":[{"id":"r","children":[{"id":"c"}]}]});
    assert_eq!(component_view("tree", &p).entries.row_count(), 1);
    p["expandedIds"] = json!(["r"]);
    assert_eq!(
        component_view("tree", &p)
            .entries
            .row_data(1)
            .unwrap()
            .depth,
        1
    );
    let view = component_view(
        "transfer-box",
        &json!({"items":[{"key":"a"},{"key":"b","locked":true}],"modelValue":["b"]}),
    );
    assert_eq!(view.entries.row_count(), 2);
    assert!(view.entries.row_data(1).unwrap().selected);
    assert!(view.secondary.row_data(0).unwrap().locked);
    assert!(!view.can_remove_all);
    let ordered = component_view(
        "transfer-box",
        &json!({"items":[{"key":"a"},{"key":"b"}], "modelValue":["b","missing","a","b"]}),
    );
    assert_eq!(ordered.secondary.row_count(), 2);
    assert_eq!(ordered.secondary.row_data(0).unwrap().key, "b");
    assert_eq!(ordered.secondary.row_data(1).unwrap().key, "a");
    assert!(!ordered.can_add_all);
}

#[test]
fn date_time_formats_and_numeric_option_values_are_preserved() {
    use guyantools_native_ui_kit_slint::dispatch_value;
    let value = "2026-11-14T09:30";
    let convert = |format: &str| {
        dispatch_value(
            "date-time-picker",
            &json!({"valueFormat":format}),
            "change",
            value,
        )
    };
    assert_eq!(convert("sql"), "2026-11-14 09:30:00");
    assert_eq!(convert("date"), "2026-11-14");
    let timestamp = convert("timestamp");
    assert!(timestamp.is_i64());
    assert_eq!(
        component_view("date-time-picker", &json!({"value":timestamp})).value,
        value
    );
    assert_eq!(
        dispatch_value(
            "select",
            &json!({"options":[{"value":2,"label":"Two"}]}),
            "change",
            "2"
        ),
        json!(2)
    );
}

#[test]
fn line_is_the_default_and_segmented_has_a_filled_track() {
    let mut props = json!({"items":[{"label":"Overview","value":"a"},{"label":"Activity","value":"b"},{"label":"Disabled","value":"c","disabled":true}], "value":"a"});
    let render = |props: &Value| {
        let mut adapter = SlintKitAdapter::for_component("tabs");
        adapter
            .mount(&FixtureInitialState {
                state: "normal".into(),
                props: props.clone(),
            })
            .unwrap();
        std::fs::read(adapter.capture_screenshot().unwrap().unwrap()).unwrap()
    };
    assert_eq!(component_view("tabs", &props).variant, "line");
    let default = render(&props);
    props["variant"] = json!("line");
    assert_eq!(render(&props), default);
    props["variant"] = json!("segmented");
    let segmented = render(&props);
    let pixel = |x: usize, y: usize| b"P6\n420 260\n255\n".len() + (y * 420 + x) * 3;
    let sample = |image: &[u8], x, y| {
        let offset = pixel(x, y);
        [image[offset], image[offset + 1], image[offset + 2]]
    };
    assert_eq!(sample(&default, 100, 116), sample(&default, 0, 0));
    assert_ne!(sample(&segmented, 100, 116), sample(&segmented, 0, 0));
    assert!((147..153).any(|y| sample(&default, 100, y) == [92, 157, 237]));
}
