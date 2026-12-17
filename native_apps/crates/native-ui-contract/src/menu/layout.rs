use super::{children, divider, enabled, label, levels, visible};
use serde_json::Value;

const MARGIN: f32 = 8.;
const PADDING: f32 = 5.;
const ROW_HEIGHT: f32 = 34.;

#[derive(Debug, Clone)]
pub struct MenuPanel {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub rows: Vec<MenuRow>,
}

#[derive(Debug, Clone)]
pub struct MenuRow {
    pub index: usize,
    /// Offset from the top edge of the panel, including its padding.
    pub y: f32,
    pub height: f32,
    pub label: String,
    pub icon: String,
    pub disabled: bool,
    pub divider: bool,
    pub danger: bool,
    pub branch: bool,
    pub active: bool,
    pub expanded: bool,
    pub left: bool,
}

fn row_height(row: &Value) -> f32 {
    if divider(row) {
        9.
    } else {
        ROW_HEIGHT
    }
}

fn position(start: f32, end: f32, size: f32, extent: f32, reverse: bool) -> (f32, bool) {
    let before = start - MARGIN;
    let after = extent - MARGIN - end;
    let flip = if reverse {
        before >= size || before >= after
    } else {
        after < size && before > after
    };
    let pos = if flip { start - size } else { end };
    (
        pos.clamp(MARGIN, (extent - MARGIN - size).max(MARGIN)),
        flip,
    )
}

/// Project the open path into viewport coordinates (logical pixels). Rows outside
/// the visible section are omitted, but indices always refer to the source array.
pub fn panels(p: &Value, width: f32, height: f32) -> Vec<MenuPanel> {
    if !visible(p) || width <= 2. * MARGIN || height <= 2. * MARGIN {
        return vec![];
    }
    let all = levels(p);
    let mut result: Vec<MenuPanel> = Vec::with_capacity(all.len());
    let mut left = false;
    let max_height = p["maxHeight"]
        .as_f64()
        .map(|v| v as f32)
        .unwrap_or(height)
        .max(ROW_HEIGHT + 2. * PADDING)
        .min(height - 2. * MARGIN);
    for (depth, &(items, focus)) in all.iter().enumerate() {
        let longest = items
            .iter()
            .map(|item| {
                label(item)
                    .chars()
                    .map(|ch| if ch.is_ascii() { 8. } else { 15. })
                    .sum::<f32>()
            })
            .fold(0., f32::max);
        let icons = items
            .iter()
            .any(|item| item["icon"].as_str().is_some_and(|s| !s.is_empty()));
        let w = (longest + if icons { 84. } else { 58. })
            .clamp(156., 320.)
            .min(width - 2. * MARGIN);
        // Walk back from the focused item, keeping as many preceding rows as fit.
        let mut first = focus.unwrap_or(0);
        let mut used = 2. * PADDING + items.get(first).map_or(0., row_height);
        while first > 0 && used + row_height(&items[first - 1]) <= max_height {
            first -= 1;
            used += row_height(&items[first]);
        }
        let mut offset = PADDING;
        let mut rows = Vec::new();
        for (index, item) in items.iter().enumerate().skip(first) {
            let h = row_height(item);
            if offset + h + PADDING > max_height && !rows.is_empty() {
                break;
            }
            let active = focus == Some(index) && p["disabled"] != true;
            rows.push(MenuRow {
                index,
                y: offset,
                height: h,
                label: label(item).into(),
                icon: item["icon"].as_str().unwrap_or_default().into(),
                disabled: p["disabled"] == true || !enabled(item),
                divider: divider(item),
                danger: item["danger"] == true,
                branch: children(item).is_some(),
                active,
                expanded: active && depth + 1 < all.len(),
                left: false,
            });
            offset += h;
        }
        let h = (offset + PADDING)
            .max(ROW_HEIGHT + 2. * PADDING)
            .min(max_height);
        let (x, y) = if let Some(parent) = result.last_mut() {
            let Some(row) = parent.rows.iter_mut().find(|row| row.expanded) else {
                break;
            };
            let (x, flip) = position(parent.x, parent.x + parent.width, w, width, left);
            left = flip;
            row.left = flip;
            let top = parent.y + row.y - PADDING;
            let bottom = parent.y + row.y + row.height + PADDING;
            // Prefer aligned first rows; near the lower edge align the last rows instead.
            let (y, _) = position(bottom, top, h, height, false);
            (x, y)
        } else {
            let x = p["x"].as_f64().map_or((width - w) / 2., |n| n as f32);
            let y = p["y"].as_f64().map_or((height - h) / 2., |n| n as f32);
            (
                position(x, x, w, width, false).0,
                position(y, y, h, height, false).0,
            )
        };
        result.push(MenuPanel {
            x,
            y,
            width: w,
            height: h,
            rows,
        });
    }
    result
}
