//! Framework-independent, bounded flex trees compiled from component samples.
//! Kits supply font measurement, paint the flattened scene and own native input.
use serde_json::{json, Value};
mod templates;
pub use templates::supports;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub enum Ink {
    #[default]
    None,
    Surface,
    MutedSurface,
    Text,
    Muted,
    Border,
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Font {
    pub family: &'static str,
    pub size: f32,
    pub weight: u16,
    pub ink: Ink,
}
#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    Text {
        text: String,
        font: Font,
    },
    Button {
        label: String,
        disabled: bool,
        index: usize,
    },
    Box {
        fill: Ink,
        border: f32,
        radius: f32,
        shadow: u8,
    },
    Rule,
}
#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub kind: Kind,
}
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Scene {
    pub width: f32,
    pub height: f32,
    pub items: Vec<Item>,
}

#[derive(Default, Clone, Copy)]
enum Align {
    #[default]
    Start,
    Center,
    End,
    Between,
}
#[derive(Default, Clone, Copy)]
struct Style {
    row: bool,
    wrap: bool,
    gap: f32,
    align: Align,
    justify: Align,
    grow: f32,
    shrink: f32,
    auto_start: bool,
    padding: [f32; 4],
    before: f32,
    after: f32,
    border: f32,
    radius: f32,
    fill: Ink,
    shadow: u8,
}

enum Content {
    Group(Vec<Node>),
    Text(String, Font, f32),
    Button {
        label: String,
        disabled: bool,
        index: usize,
        id: Option<Value>,
    },
}
struct Node {
    style: Style,
    content: Content,
}

fn string<'a>(p: &'a Value, key: &str) -> &'a str {
    p[key].as_str().unwrap_or_default()
}
impl Node {
    fn group(style: Style, children: Vec<Option<Node>>) -> Self {
        Self {
            style,
            content: Content::Group(children.into_iter().flatten().collect()),
        }
    }
    fn text(
        style: Style,
        p: &Value,
        field: &str,
        font: Font,
        line: f32,
        optional: bool,
    ) -> Option<Self> {
        let text = string(p, field);
        if optional && text.is_empty() {
            return None;
        }
        Some(Self {
            style,
            content: Content::Text(text.to_owned(), font, line),
        })
    }
    fn buttons(
        style: Style,
        p: &Value,
        field: &str,
        position: Option<&str>,
        optional: bool,
    ) -> Option<Self> {
        let mut children = vec![];
        let mut add = |label: &str, index, disabled, id| {
            if !label.trim().is_empty() {
                children.push(Self {
                    style: Style::default(),
                    content: Content::Button {
                        label: label.to_owned(),
                        index,
                        disabled,
                        id,
                    },
                });
            }
        };
        if let Some(position) = position {
            for (index, item) in p[field].as_array().into_iter().flatten().enumerate() {
                let slot = item["slot"].as_str().unwrap_or(if index == 0 {
                    "leading"
                } else {
                    "trailing"
                });
                if slot == position {
                    add(
                        string(item, "label"),
                        index,
                        item["disabled"] == true,
                        item.get("id").cloned(),
                    );
                }
            }
        } else {
            add(string(p, field), 0, false, None);
        }
        if optional && children.is_empty() {
            return None;
        }
        Some(Self {
            style,
            content: Content::Group(children),
        })
    }
    fn click(&self, target: usize) -> Option<Value> {
        match &self.content {
            Content::Group(children) => children.iter().find_map(|child| child.click(target)),
            Content::Button {
                index,
                disabled: false,
                id,
                ..
            } if *index == target => {
                let mut detail = json!({"disabled":false});
                if let Some(id) = id {
                    detail["id"] = id.clone();
                }
                Some(detail)
            }
            _ => None,
        }
    }
}

pub(super) fn click(kind: &str, props: &Value, index: &Value) -> Option<Value> {
    let target = usize::try_from(index.as_u64()?).ok()?;
    templates::template(kind, props)?.click(target)
}

/// Measure the current strings, never the sample strings or a recorded screen width.
pub fn scene(
    kind: &str,
    props: &Value,
    available: f32,
    mut measure: impl FnMut(&str, Font) -> f32,
) -> Option<Scene> {
    let node = templates::template(kind, props)?;
    Some(node.layout(available.max(0.), &mut measure))
}

impl Scene {
    fn push(&mut self, x: f32, y: f32, width: f32, height: f32, kind: Kind) {
        self.items.push(Item {
            x,
            y,
            width,
            height,
            kind,
        });
    }
    fn place(&mut self, child: Scene, x: f32, y: f32) {
        self.items.extend(child.items.into_iter().map(|mut item| {
            item.x += x;
            item.y += y;
            item
        }));
    }
}
impl Align {
    fn offset(self, space: f32) -> f32 {
        match self {
            Self::Center => space / 2.,
            Self::End => space,
            _ => 0.,
        }
    }
}

impl Node {
    fn natural(&self, measure: &mut impl FnMut(&str, Font) -> f32) -> f32 {
        let s = self.style;
        let width = match &self.content {
            Content::Text(text, font, _) => measure(text, *font),
            Content::Button { label, .. } => {
                let (font, padding, _) = templates::BUTTON;
                measure(label, font).ceil() + padding
            }
            Content::Group(children) => {
                let widths = children.iter().map(|child| child.natural(measure));
                if s.row {
                    widths.sum::<f32>() + s.gap * children.len().saturating_sub(1) as f32
                } else {
                    widths.fold(0., f32::max)
                }
            }
        };
        width + s.padding[1] + s.padding[3] + 2. * s.border
    }
    fn layout(&self, width: f32, measure: &mut impl FnMut(&str, Font) -> f32) -> Scene {
        let s = self.style;
        let [top, right, bottom, left] = s.padding;
        let inside = (width - left - right - 2. * s.border).max(0.);
        let x = left + s.border;
        let mut y = top + s.before + s.border;
        let mut scene = Scene {
            width,
            ..Default::default()
        };
        match &self.content {
            Content::Button {
                label,
                disabled,
                index,
                ..
            } => {
                let h = templates::BUTTON.2;
                scene.push(
                    x,
                    y,
                    inside,
                    h,
                    Kind::Button {
                        label: label.clone(),
                        disabled: *disabled,
                        index: *index,
                    },
                );
                y += h;
            }
            Content::Text(text, font, line) => {
                for (text, w) in lines(text, inside, *font, measure) {
                    scene.push(x, y, w, *line, Kind::Text { text, font: *font });
                    y += line;
                }
            }
            Content::Group(children) if s.row => {
                let mut start = 0;
                let widths: Vec<_> = children
                    .iter()
                    .map(|child| child.natural(measure))
                    .collect();
                while start < children.len() {
                    // Break between structural groups, never inside a button or a nowrap group.
                    let mut end = start + 1;
                    let mut used = widths[start];
                    while end < children.len() && (!s.wrap || used + s.gap + widths[end] <= inside)
                    {
                        used += s.gap + widths[end];
                        end += 1;
                    }
                    if start > 0 {
                        y += s.gap;
                    }
                    let row = &children[start..end];
                    let mut allocated = widths[start..end].to_vec();
                    let free = distribute(row, &mut allocated, inside - used);
                    let auto = row.iter().filter(|node| node.style.auto_start).count();
                    let extra = if auto == 0 && matches!(s.justify, Align::Between) && row.len() > 1
                    {
                        free / (row.len() - 1) as f32
                    } else {
                        0.
                    };
                    let mut cursor = x + if auto > 0 { 0. } else { s.justify.offset(free) };
                    let boxes: Vec<_> = row
                        .iter()
                        .zip(allocated)
                        .map(|(child, w)| child.layout(w, measure))
                        .collect();
                    let h = boxes.iter().map(|b| b.height).fold(0., f32::max);
                    for (child, b) in row.iter().zip(boxes) {
                        if child.style.auto_start {
                            cursor += free / auto as f32;
                        }
                        let dy = s.align.offset(h - b.height);
                        let w = b.width;
                        scene.place(b, cursor, y + dy);
                        cursor += w + s.gap + extra;
                    }
                    y += h;
                    start = end;
                }
            }
            Content::Group(children) => {
                for (i, child) in children.iter().enumerate() {
                    if i > 0 {
                        y += s.gap;
                    }
                    let b = child.layout(inside, measure);
                    let h = b.height;
                    scene.place(b, x, y);
                    y += h;
                }
            }
        }
        scene.height = y + bottom + s.after + s.border;
        if s.before > 0. {
            scene.push(0., 0., width, s.before, Kind::Rule);
        }
        if s.after > 0. {
            scene.push(0., scene.height - s.after, width, s.after, Kind::Rule);
        }
        if s.fill != Ink::None || s.border > 0. || s.shadow > 0 {
            scene.items.insert(
                0,
                Item {
                    x: 0.,
                    y: 0.,
                    width,
                    height: scene.height,
                    kind: Kind::Box {
                        fill: s.fill,
                        border: s.border,
                        radius: s.radius,
                        shadow: s.shadow,
                    },
                },
            );
        }
        scene
    }
}

// The supported flex subset has auto bases and a zero minimum. Re-distribute
// deficits after a child reaches zero instead of shrinking fixed trailing items.
fn distribute(nodes: &[Node], widths: &mut [f32], mut free: f32) -> f32 {
    if free >= 0. {
        let total = nodes.iter().map(|n| n.style.grow).sum::<f32>();
        if total == 0. {
            return free;
        }
        for (w, n) in widths.iter_mut().zip(nodes) {
            *w += free * n.style.grow / total;
        }
    } else {
        for _ in 0..nodes.len() {
            let total = widths
                .iter()
                .zip(nodes)
                .map(|(w, n)| w * n.style.shrink)
                .sum::<f32>();
            if total <= 0. {
                break;
            }
            let mut deficit = 0.;
            for (w, n) in widths.iter_mut().zip(nodes) {
                let next = *w + free * *w * n.style.shrink / total;
                deficit += next.min(0.);
                *w = next.max(0.);
            }
            if deficit == 0. {
                break;
            }
            free = deficit;
        }
    }
    0.
}

fn lines(
    text: &str,
    width: f32,
    font: Font,
    measure: &mut impl FnMut(&str, Font) -> f32,
) -> Vec<(String, f32)> {
    if text.is_empty() {
        return Vec::new();
    }
    let natural = measure(text, font);
    if natural <= width {
        return vec![(text.to_owned(), natural)];
    }
    let mut result = Vec::new();
    let mut rest = text;
    // Break at spaces or between CJK glyphs. Leave unbreakable words intact,
    // matching normal white-space rather than inventing an ellipsis.
    while !rest.is_empty() {
        let mut take = 0;
        let mut size = 0.;
        for (i, _) in rest
            .char_indices()
            .filter(|(i, ch)| *i > 0 && (*ch == ' ' || matches!(*ch, '\u{2e80}'..='\u{9fff}')))
            .chain(std::iter::once((rest.len(), ' ')))
        {
            let w = measure(&rest[..i], font);
            if w > width && take > 0 {
                break;
            }
            take = i;
            size = w;
            if w > width {
                break;
            }
        }
        result.push((rest[..take].to_owned(), size));
        rest = rest[take..].trim_start();
    }
    result
}
