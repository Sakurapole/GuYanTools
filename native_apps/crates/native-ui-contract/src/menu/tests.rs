use super::*;

fn menu() -> Value {
    json!({"open":true,"visible":true, "x":12, "y":12, "items":[
        {"id":"open", "label":"打开", "icon":"◇"},
        {"divider":true},
        {"id":"other","label":"其他","children":[
            {"id":"unavailable","label":"不可用","disabled":true,"children":["隐藏"]},
            {"id":"food","label":"食物","children":[
                {"id":"pie","label":"苹果派"}, {"id":"tea","label":"茶"}
            ]},
            {"id":"copy","label":"复制"}
        ]},
        {"id":"more","label":"更多","children":["帮助"]}
    ]})
}

#[test]
fn hover_replaces_only_the_current_branch_and_never_activates_disabled_rows() {
    let mut p = menu();
    assert!(apply(&mut p, "menu-hover", json!([0, 2])).is_empty());
    assert!(apply(&mut p, "menu-hover", json!("1:1")).is_empty());
    assert_eq!(p["menuPath"], json!([2, 1]));
    let columns = panels(&p, 640., 480.);
    assert_eq!(columns.len(), 3);
    assert!(columns[0].rows[2].expanded && columns[1].rows[1].expanded);
    assert_eq!(columns[0].rows[0].icon, "◇");
    assert!(columns[0].rows[1].divider);
    assert!(columns[1].rows[0].branch && columns[1].rows[0].disabled);
    assert!(apply(&mut p, "menu-hover", json!([1, 0])).is_empty());
    assert!(apply(&mut p, "menu-pick", json!([1, 0])).is_empty());
    assert!(apply(&mut p, "menu-pick", json!([2, 0])).is_empty());
    assert_eq!(p["menuPath"], json!([2]));
    apply(&mut p, "menu-hover", json!([0, 3]));
    assert_eq!(p["menuPath"], json!([3]));
    assert_eq!(panels(&p, 640., 480.)[1].rows[0].label, "帮助");
    apply(&mut p, "menu-hover", json!([0, 0]));
    assert_eq!(panels(&p, 640., 480.).len(), 1);
}

#[test]
fn keyboard_skips_disabled_and_dividers_then_returns_to_the_parent() {
    let mut p = menu();
    for key in ["Home", "ArrowDown", "ArrowRight"] {
        assert!(apply(&mut p, "menu-key", json!(key)).is_empty());
    }
    assert_eq!(p["menuPath"], json!([2]));
    assert_eq!(p["menuFocus"], 1);
    for key in ["Enter", "ArrowUp"] {
        apply(&mut p, "menu-key", json!(key));
    }
    assert_eq!(p["menuPath"], json!([2, 1]));
    assert_eq!(p["menuFocus"], 1);
    apply(&mut p, "menu-key", json!("ArrowLeft"));
    assert_eq!(p["menuPath"], json!([2]));
    assert_eq!(p["menuFocus"], 1);
    assert!(apply(&mut p, "menu-key", json!("Escape")).is_empty());
    assert_eq!(p["menuFocus"], 2);
    assert_eq!(
        apply(&mut p, "menu-key", json!("Escape")),
        vec![("gt-close".into(), json!({"reason":"escape"}))]
    );
    assert!(panels(&p, 640., 480.).is_empty());
}

#[test]
fn leaf_emits_one_click_then_one_close_and_reopens_at_the_root() {
    let mut p = menu();
    assert!(apply(&mut p, "menu-pick", json!("0:2")).is_empty());
    assert!(apply(&mut p, "menu-pick", json!([1, 1])).is_empty());
    assert_eq!(
        apply(&mut p, "menu-key", json!("Enter")),
        vec![
            ("gt-click".into(), json!({"id":"pie","disabled":false})),
            ("gt-close".into(), json!({"reason":"select"}))
        ]
    );
    assert_eq!(p["visible"], false);
    assert_eq!(p["open"], false);
    assert!(apply(&mut p, "close", json!("outside")).is_empty());
    apply(&mut p, "open", json!("button"));
    assert_eq!(panels(&p, 640., 480.).len(), 1);
    assert_eq!(p["menuFocus"], Value::Null);
}

#[test]
fn outside_and_escape_respect_close_policies_and_replaced_items() {
    let mut p = menu();
    p["closeOnClickOutside"] = json!(false);
    p["closeOnEsc"] = json!(false);
    apply(&mut p, "menu-hover", json!([0, 2]));
    assert!(apply(&mut p, "close", json!("outside")).is_empty());
    assert_eq!(panels(&p, 640., 480.).len(), 2);
    p["items"][2]["disabled"] = json!(true);
    assert_eq!(panels(&p, 640., 480.).len(), 1);
    assert!(apply(&mut p, "menu-pick", json!([1, 2])).is_empty());
    assert!(apply(&mut p, "menu-key", json!("Escape")).is_empty());
    assert_eq!(p["visible"], true);
    p["closeOnClickOutside"] = json!(true);
    assert_eq!(
        apply(&mut p, "close", json!("outside"))[0].1,
        json!({"reason":"outside"})
    );
}

#[test]
fn branches_align_to_rows_and_continue_left_at_the_right_edge() {
    let mut p = menu();
    apply(&mut p, "menu-pick", json!([0, 2]));
    apply(&mut p, "menu-pick", json!([1, 1]));
    let columns = panels(&p, 640., 480.);
    assert_eq!(columns[1].x, columns[0].x + columns[0].width);
    assert_eq!(
        columns[1].y + columns[1].rows[0].y,
        columns[0].y + columns[0].rows[2].y
    );
    p["x"] = json!(632);
    p["y"] = json!(470);
    let left = panels(&p, 640., 480.);
    assert!(left[0].rows[2].left && left[1].rows[1].left);
    assert_eq!(left[2].x + left[2].width, left[1].x);
    for (width, height) in [(640., 480.), (400., 240.), (260., 110.)] {
        for panel in panels(&p, width, height) {
            assert!(
                panel.x >= 0.
                    && panel.y >= 0.
                    && panel.x + panel.width <= width
                    && panel.y + panel.height <= height
            );
        }
    }
}

#[test]
fn long_flat_lists_keep_the_focused_source_index_in_view() {
    let mut p = json!({"open":true,"items":["A","B","C","D","E"]});
    apply(&mut p, "menu-key", json!("End"));
    let columns = panels(&p, 300., 100.);
    assert_eq!(columns[0].rows.last().unwrap().index, 4);
    assert!(columns[0].rows.last().unwrap().active);
    assert_eq!(apply(&mut p, "menu-key", json!("Enter"))[0].1["id"], "E");
}
