//! Controlled native widgets. Paint and hit-test use the same logical coordinates.
mod colors;
mod controls;
mod events;
mod forms;
pub(crate) mod menu;
mod motion;
mod overlays;
mod structured;
mod transfer;
use crate::{
    canvas::{measure, rect, Canvas},
    Color, ComponentKind as Kind, Rect, TextInputState, TextSelection, WidgetModel,
};
use serde_json::{json, Value};
use std::time::Instant;
use winit::keyboard::{KeyCode, ModifiersState};
use Kind::*;

#[derive(Debug, Clone, PartialEq)]
pub struct Action {
    pub name: &'static str,
    pub value: Value,
}
fn action(name: &'static str, value: Value) -> Action {
    Action { name, value }
}
#[derive(Debug, Clone, PartialEq)]
enum Intent {
    Emit(Action),
    MenuPanel,
    MenuRow {
        depth: usize,
        index: usize,
        disabled: bool,
    },
    TransferRow(transfer::Row),
    Disabled,
    Node(Value, bool),
    Edit,
    Slider,
    Scroll(f32),
    Resize(Rect),
    Reorder(usize),
    Hold,
    Month(i32),
    Time(i32, i32),
    PickFile,
    Day(String),
    ColorEdit,
    CommitColor,
    #[cfg(windows)]
    PickColor,
    #[cfg(windows)]
    PickPixel(f32),
}
fn emit(name: &'static str, value: Value) -> Intent {
    Intent::Emit(action(name, value))
}
fn click(name: &'static str) -> Intent {
    emit(name, Value::Null)
}
#[derive(Debug, Clone)]
struct Target {
    bounds: Rect,
    intent: Intent,
}
#[derive(Default)]
struct State {
    pointer: Option<(f32, f32)>,
    input_area: Option<Rect>,
    targets: Vec<Target>,
    popup: Option<Rect>,
    pressed: Option<usize>,
    focus: Option<usize>,
    edit: TextInputState,
    resized: Option<Rect>,
    resize_drag: Option<(Rect, f32, f32)>,
    reduced: bool,
    #[cfg(windows)]
    picker: Option<colors::PixelPicker>,
    focus_on_open: bool,
    wheel_area: Option<Rect>,
    wheel_remainder: f32,
    manual_scroll: bool,
    dragging: Option<Value>,
    transfer: transfer::TransferState,
    last_selected: Option<(Value, Instant)>,
    visual_lines: Vec<(usize, usize)>,
    dirty: bool,
    hold: Option<Instant>,
    scroll_position: f32,
    scroll_origin: f32,
    month: i32,
    date: String,
    time: Option<i32>,
    scroll: usize,
    limit: usize,
    hover_since: Option<Instant>,
    epoch: Option<Instant>,
    edit_lines: Vec<(Rect, usize, String)>,
    previous: Value,
    changed: Option<Instant>,
    model_hover: bool,
    model_focus: bool,
    model_pressed: bool,
}
impl State {
    fn at(&self) -> Option<usize> {
        let (x, y) = self.pointer?;
        self.targets.iter().rposition(|t| t.bounds.contains(x, y))
    }
    fn target(&self, index: Option<usize>) -> Option<&Target> {
        self.targets.get(index?)
    }
    fn editing(&self) -> bool {
        matches!(
            self.target(self.focus).map(|t| &t.intent),
            Some(Intent::Edit | Intent::ColorEdit)
        )
    }
    fn elapsed(&self) -> f32 {
        if self.reduced {
            10.
        } else {
            self.changed.map_or(10., |i| i.elapsed().as_secs_f32())
        }
    }
    fn phase(&self) -> f32 {
        if self.reduced {
            0.
        } else {
            self.epoch.map_or(0., |i| i.elapsed().as_secs_f32())
        }
    }
    fn transition(&self) -> f32 {
        1. - (1. - self.elapsed() / 0.32).clamp(0., 1.).powi(3)
    }
}
/// One instance per widget. Pass returned actions to the owner, then sync its new props.
pub struct ComponentView {
    kind: Kind,
    props: Value,
    state: State,
}
impl ComponentView {
    pub fn new(kind: Kind, props: &Value) -> Self {
        let mut view = Self {
            kind,
            props: Value::Null,
            state: State::default(),
        };
        view.sync(kind, props);
        view
    }
    pub fn sync(&mut self, kind: Kind, props: &Value) {
        if self.kind != kind {
            let pointer = self.state.pointer;
            *self = Self::new(kind, props);
            self.state.pointer = pointer;
            return;
        }
        if self.props["rows"] != props["rows"] || self.props["resize"] != props["resize"] {
            self.state.resized = None;
            self.state.resize_drag = None;
        }
        if self.props == *props {
            return;
        }
        let s = &mut self.state;
        s.input_area = None;
        s.reduced = props["reducedMotion"] == true;
        #[cfg(windows)]
        if !open(props) || props["disabled"] == true {
            s.picker = None;
        }
        if self.props["holdMs"] != props["holdMs"] {
            s.hold = None;
        }
        if kind == TransferBox
            && (self.props["items"] != props["items"]
                || self.props["modelValue"] != props["modelValue"])
        {
            s.pressed = None;
            s.focus = None;
            s.transfer.changed();
        }
        if self.props["open"] != props["open"] || self.props["visible"] != props["visible"] {
            s.month = 0;
            s.date.clear();
            s.time = None;
            s.scroll = 0;
            s.focus_on_open = open(props);
            s.wheel_remainder = 0.;
            s.focus = match kind {
                Menu => (!menu::visible(props) && menu::visible(&self.props)).then_some(0),
                _ if !open(props) && open(&self.props) => Some(0),
                SuggestInput if s.editing() => Some(0),
                FontPicker if open(props) => Some(1),
                Select if open(props) => Some(1),
                Dialog | Drawer if open(props) => Some(0),
                _ => None,
            };
            s.pressed = None;
        }
        if kind == Menu {
            // Target indices can change when the shared path or scrolled rows change.
            s.pressed = None;
        }
        if props["disabled"] == true {
            s.focus = None;
            s.hold = None;
            s.resize_drag = None;
            s.pressed = None;
        }
        let key = if matches!(kind, CommandPalette | FontPicker) {
            "query"
        } else {
            "value"
        };
        let value = props[key].as_str().unwrap_or_default();
        if s.edit.value != value && self.props[key] != props[key] {
            s.edit = TextInputState::with_value(value);
            s.dirty = false;
        }
        if self.props[key] != props[key] {
            s.scroll = 0;
        }
        if kind == CommandPalette && self.props.is_null() {
            s.focus = Some(0)
        }
        if kind == ColorPicker && !open(props) {
            s.edit = TextInputState::with_value(value);
        }
        if kind == Scrollbar && props["scrollTop"] != self.props["scrollTop"] {
            s.scroll_origin = s.scroll_position;
        }

        s.previous = std::mem::replace(&mut self.props, props.clone());
        if !s.previous.is_null() {
            s.changed = Some(Instant::now())
        }
    }
    /// A model or viewport change can arrive before the OS delivers RedrawRequested.
    /// Build the same hit targets as the next frame when input wins that race.
    pub fn prepare_input(
        &mut self,
        width: u32,
        height: u32,
        scale: f32,
        theme: crate::ThemePalette,
    ) {
        let area = rect(0., 0., width as f32 / scale, height as f32 / scale);
        if self.state.input_area != Some(area) {
            self.render(width, height, scale, theme);
        }
    }
    /// Render a standalone widget to RGBA, retaining hit targets for subsequent events.
    pub fn render(
        &mut self,
        width: u32,
        height: u32,
        scale: f32,
        theme: crate::ThemePalette,
    ) -> crate::RenderedFrame {
        let mut canvas = Canvas::new(width.max(1), height.max(1), scale.max(0.1), theme);
        self.paint(&mut canvas, None);
        crate::RenderedFrame {
            width: canvas.pixels.width(),
            height: canvas.pixels.height(),
            pixels: canvas.pixels.take(),
        }
    }
    pub fn animating(&self) -> bool {
        if self.state.reduced {
            return false;
        }
        self.state.hold.is_some()
            || self.state.elapsed() < 0.75
            || match self.kind {
                Scrollbar => self.state.elapsed() < 0.32,
                LiquidProgress => true,
                StateCard => self.props["state"] == "loading",
                SkeletonMorph => self.props["loading"] == true,
                StatusBeacon => self.props["status"] == "connecting",
                StreamText => self.props["streaming"] == true,
                _ => false,
            }
    }
    pub(crate) fn paint(&mut self, c: &mut Canvas, bounds: Option<Rect>) {
        let s = &mut self.state;
        s.input_area = Some(c.area);
        s.targets.clear();
        s.edit_lines.clear();
        s.epoch.get_or_insert_with(Instant::now);
        s.popup = None;
        s.wheel_area = None;
        s.limit = 0;
        let mut ui = Ui {
            c,
            s,
            k: self.kind,
            p: &self.props,
            bounds,
        };
        if ui.disabled() {
            ui.c.opacity = 0.5;
        }
        match ui.k {
            Button | IconButton | Text | Checkbox | Switch | Radio | Tabs | Range | SliderField
            | Link | TagChip | FileIcon | FileInput => ui.control(),
            Input | Textarea | Field | Select | SuggestInput | FontPicker | ColorPicker
            | DatePicker | DateTimePicker | TimePicker | CommandPalette => ui.form(),
            Menu | MenuItem | MenuDivider | PopupSurface | Dialog | Drawer | Tooltip
            | Disclosure | ExpandableCard => ui.overlay(),
            Tree | TreeNodeItem | TransferBox | ReorderList | Scrollbar | Toolbar | SettingRow
            | PanelHeader | Card | EmptyState | StateCard => ui.structured(),
            MorphIcon | AnimatedNumber | SharedLayout | MagneticDock | Spotlight | ProgressRing
            | LiquidProgress | ActivityWave | StreamText | SkeletonMorph | RadialMenu
            | ToastStack | ActionConfirm | AnimatedTimeline | CompareSlider | StatusBeacon
            | CompletionBurst => ui.motion(),
        }
        if ui.s.focus_on_open {
            ui.s.focus_on_open = false;
            let first =
                |test: fn(&Intent) -> bool| ui.s.targets.iter().position(|t| test(&t.intent));
            ui.s.focus=match ui.k {
                ColorPicker=>first(|i|matches!(i,Intent::ColorEdit)).or(Some(1)),
                DatePicker|DateTimePicker|TimePicker=>first(|i|matches!(i,Intent::Month(_)|Intent::Time(_,_))),
                Select=>ui.s.targets.iter().position(|t|matches!(&t.intent,Intent::Emit(a) if a.name=="change"&&a.value==ui.p["value"])) .or_else(||first(|i|matches!(i,Intent::Emit(a) if a.name=="change"))).or(Some(0)),
                _=>ui.s.focus,
            };
            if ui.k == ColorPicker && ui.s.editing() {
                ui.s.edit
                    .set_selection(TextSelection::new(0, ui.s.edit.value.chars().count()));
            }
        }
        if let Some(t) = ui.s.target(ui.s.focus) {
            ui.c.box_focus(t.bounds)
        }
        ui.c.opacity = 1.;
    }
}
pub(crate) fn paint_model(c: &mut Canvas, model: &WidgetModel, bounds: Option<Rect>) {
    let mut view = ComponentView::new(model.kind, &model.props);
    view.state.model_hover = model.hovered;
    view.state.model_pressed = model.pressed;
    view.state.model_focus = model.focused;
    view.paint(c, bounds);
}
struct Ui<'a> {
    c: &'a mut Canvas,
    s: &'a mut State,
    k: Kind,
    p: &'a Value,
    bounds: Option<Rect>,
}
fn text<'a>(p: &'a Value, key: &str, default: &'a str) -> &'a str {
    p[key].as_str().unwrap_or(default)
}
fn num(p: &Value, key: &str, default: f32) -> f32 {
    p[key]
        .as_f64()
        .map(|v| v as f32)
        .filter(|v| v.is_finite())
        .unwrap_or(default)
}
fn array<'a>(p: &'a Value, key: &str) -> &'a [Value] {
    p[key].as_array().map(Vec::as_slice).unwrap_or_default()
}
fn label(p: &Value) -> &str {
    p.as_str()
        .unwrap_or_else(|| text(p, "label", text(p, "value", text(p, "id", ""))))
}
fn option(v: &Value) -> Value {
    v.get("value").unwrap_or(v).clone()
}
fn color(s: &str, default: Color) -> Color {
    colors::parse(s).unwrap_or(default)
}
fn open(p: &Value) -> bool {
    p["open"].as_bool().unwrap_or(p["visible"] == true)
}
impl Canvas {
    fn box_focus(&mut self, r: Rect) {
        self.border(r.inset(-2.), 8., self.t.primary);
        self.border(r.inset(-3.), 9., self.t.primary.alpha(0.24))
    }
}
impl Ui<'_> {
    fn disabled(&self) -> bool {
        self.p["disabled"] == true
    }
    fn area(&self, w: f32, h: f32) -> Rect {
        let a = self.c.area.inset(16.);
        self.bounds
            .unwrap_or_else(|| a.center(w.min(a.width), h.min(a.height)))
    }
    fn height(&self) -> f32 {
        match self.p["size"].as_str() {
            Some("sm") => 30.,
            Some("lg") => 42.,
            _ => 36.,
        }
    }
    fn hot(&self, r: Rect) -> bool {
        !self.disabled()
            && (self.s.model_hover || self.s.pointer.is_some_and(|(x, y)| r.contains(x, y)))
    }
    fn hit(&mut self, r: Rect, intent: Intent) -> bool {
        if intent == Intent::Disabled || self.disabled() || r.width <= 0. || r.height <= 0. {
            return false;
        }
        let i = self.s.targets.len();
        self.s.targets.push(Target { bounds: r, intent });
        if self.s.model_focus {
            self.c.box_focus(r)
        }
        self.hot(r) || self.s.focus == Some(i)
    }
    fn button(&mut self, r: Rect, title: &str, variant: &str, intent: Intent) {
        let down = self.s.model_pressed
            || self.s.pressed == Some(self.s.targets.len())
            || self.p["active"] == true;
        let hover = self.hit(r, intent);
        let t = self.c.t;
        let (fill, ink, border) = match variant {
            "primary" => (
                if down {
                    t.primary
                } else if hover {
                    t.primary_action_hover
                } else {
                    t.primary_action
                },
                Color(30. / 255., 70. / 255., 90. / 255., 1.),
                false,
            ),
            "danger" => (
                t.danger.alpha(if hover { 0.24 } else { 0.12 }),
                t.danger,
                false,
            ),
            "ghost" => (
                t.primary.alpha(if hover { 0.12 } else { 0. }),
                t.text,
                false,
            ),
            _ => (
                if hover || down {
                    t.primary.alpha(0.13)
                } else {
                    t.surface_muted
                },
                t.text,
                true,
            ),
        };
        let radius = if self.k == IconButton && self.p["shape"] == "circle" {
            r.width / 2.
        } else {
            6.
        };
        self.c.round(r, radius, fill);
        if border {
            self.c
                .border(r, radius, if hover { t.primary } else { t.border })
        }
        self.c.text(
            r.inset(3.),
            title,
            if r.height <= 30. { 13. } else { 14.5 },
            ink,
            true,
        )
    }
    fn popup(&mut self, r: Rect) {
        self.s.popup = Some(r);
        self.c.panel(r, 10., true)
    }
}

#[cfg(test)]
mod tests;
