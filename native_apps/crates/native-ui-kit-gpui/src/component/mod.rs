use crate::{
    theme::{mix, token_px},
    GpuiComponentKind as Kind, GpuiTheme,
};
use gpui::{
    div, point, prelude::*, px, relative, rgb, size, App, Bounds, Context, Div, EventEmitter,
    FocusHandle, FontWeight, KeyDownEvent, MouseButton, Pixels, Point, ScrollHandle, Stateful,
    Window,
};
use serde_json::{json, Value};
use std::{cell::Cell, rc::Rc, time::Instant};
use Kind::*;
mod actions;
mod colors;
mod editor;
mod forms;
mod menu;
mod motion;
mod overlays;
mod pickers;
mod scroll;
mod structured;
mod transfer;
mod tree;
use editor::Editor;

#[derive(Debug, Clone, PartialEq)]
pub struct ComponentAction {
    pub action: &'static str,
    pub value: Value,
}
impl EventEmitter<ComponentAction> for NativeComponent {}

/// One controlled component instance. Transient focus, editing, animation and drag state
/// belong to this entity. The owner supplies the model and handles ComponentAction.
pub struct NativeComponent {
    kind: Kind,
    props: Value,
    theme: GpuiTheme,
    focus: FocusHandle,
    focus_menu_on_open: bool,
    editor: Editor,
    sampling: bool,
    cursor: usize,
    active_key: Value,
    tree: tree::TreeState,
    month: Option<(i32, i32)>,
    track: Rc<Cell<Bounds<Pixels>>>,
    drag: Option<usize>,
    scroll: ScrollHandle,
    viewport: scroll::Viewport,
    started: Instant,
    system_reduced_motion: bool,
    previous: Value,
    hold: Option<Instant>,
    burst: Option<Instant>,
    hovered: Option<usize>,
    pointer: Option<Point<Pixels>>,
}
impl gpui::Focusable for NativeComponent {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

type Cx<'a> = Context<'a, NativeComponent>;
fn row() -> Div {
    div().flex().items_center().gap(px(8.))
}
fn column() -> Div {
    div().flex().flex_col().gap(px(8.))
}
fn center() -> Div {
    div().flex().items_center().justify_center()
}
fn title(s: String) -> Div {
    div().font_weight(FontWeight::SEMIBOLD).child(s)
}
fn string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn flag(v: &Value) -> bool {
    v.as_bool().unwrap_or(false)
}
fn label(v: &Value) -> String {
    v.get("label")
        .or_else(|| v.get("message"))
        .map(string)
        .unwrap_or_else(|| string(&key(v)))
}
fn key(v: &Value) -> Value {
    v.get("value")
        .or_else(|| v.get("id"))
        .or_else(|| v.get("key"))
        .unwrap_or(v)
        .clone()
}
use colors::color;

impl NativeComponent {
    pub fn new(
        kind: Kind,
        props: Value,
        theme: GpuiTheme,
        window: &mut Window,
        cx: &mut Cx,
    ) -> Self {
        let focus = cx.focus_handle().tab_stop(true);
        cx.on_focus(&focus, window, |s, _, cx| {
            if s.editable() || matches!(s.kind, DatePicker | TimePicker | DateTimePicker) {
                s.send("focus", Value::Null, cx)
            }
            cx.notify()
        })
        .detach();
        cx.on_blur(&focus, window, |s, _, cx| {
            s.hold = None;
            s.cancel_tree_drag(cx);
            s.tree.menu = None;
            s.drag = None;
            s.editor.resize = None;
            s.sampling = false;
            s.viewport.drag = None;
            if s.editable() {
                s.commit(cx)
            }
            if s.editable() || matches!(s.kind, DatePicker | TimePicker | DateTimePicker) {
                s.send("blur", Value::Null, cx)
            }
            cx.notify()
        })
        .detach();
        let mut s = Self {
            kind,
            focus,
            focus_menu_on_open: false,
            props: Value::Null,
            theme,
            editor: Editor::default(),
            sampling: false,
            cursor: 0,
            active_key: Value::Null,
            tree: Default::default(),
            month: None,
            track: Default::default(),
            drag: None,
            scroll: ScrollHandle::new(),
            viewport: Default::default(),
            started: Instant::now(),
            system_reduced_motion: motion::system_reduced_motion(),
            previous: Value::Null,
            hold: None,
            burst: None,
            hovered: None,
            pointer: None,
        };
        s.set_props(props, theme, cx);
        s
    }
    pub fn kind(&self) -> Kind {
        self.kind
    }
    pub fn props(&self) -> &Value {
        &self.props
    }
    pub fn set_props(&mut self, props: Value, theme: GpuiTheme, cx: &mut Cx) {
        self.theme = theme;
        if self.props != props {
            let menu_was_open = self.kind == Menu && self.open() && !self.disabled();
            self.previous = std::mem::replace(&mut self.props, props);
            if self.kind == Menu {
                self.focus_menu_on_open =
                    self.open() && !self.disabled() && (self.focus_menu_on_open || !menu_was_open);
            }
            self.started = Instant::now();
            if self.reduced_motion() {
                self.burst = None;
                self.pointer = None;
            }
            if self.props["query"] != self.previous["query"]
                || self.props["open"] != self.previous["open"]
            {
                self.cursor = 0;
                self.month = None;
            }
            if matches!(self.kind, Tree | TreeNodeItem)
                && (self.props["nodes"] != self.previous["nodes"]
                    || self.props["node"] != self.previous["node"]
                    || self.disabled())
            {
                self.tree = Default::default();
            }
            if self.kind == StreamText
                && self.scroll.max_offset().height + self.scroll.offset().y <= px(1.)
            {
                self.scroll.scroll_to_bottom()
            }
            if self.kind == Scrollbar {
                self.sync_scroll();
            }
            if self.kind == Textarea
                && (self.props["rows"] != self.previous["rows"]
                    || self.props["resize"] != self.previous["resize"])
            {
                self.editor.dimensions = None;
                self.editor.resize = None;
            }
            if self.editable() {
                let text = self.edit_value();
                self.editor.sync(text);
            }
            if self.disabled() {
                self.hold = None;
                self.sampling = false;
                self.drag = None;
            }
        }
        cx.notify();
    }
    fn send(&mut self, action: &'static str, value: Value, cx: &mut Cx) {
        if self.disabled() {
            return;
        }
        if matches!(self.kind, Tree | TreeNodeItem)
            && matches!(action, "select" | "toggle" | "activate" | "contextmenu")
        {
            self.active_key = value.clone()
        }
        let value = if self.kind == DateTimePicker && action == "change" {
            let Some(v) = pickers::serialize(&self.props, &value) else {
                return;
            };
            v
        } else {
            value
        };
        if self.kind == CompletionBurst && !self.reduced_motion() && action == "activate" {
            self.burst = Some(Instant::now())
        }
        if self.kind == FileInput && action == "activate" {
            self.choose_file(cx);
        }
        cx.emit(ComponentAction { action, value });
        cx.notify();
    }
    fn get(&self, k: &str, default: &str) -> String {
        self.props[k].as_str().unwrap_or(default).into()
    }
    fn num(&self, k: &str, default: f32) -> f32 {
        self.props[k]
            .as_f64()
            .map(|v| v as f32)
            .filter(|n| n.is_finite())
            .unwrap_or(default)
    }
    fn yes(&self, k: &str) -> bool {
        flag(&self.props[k])
    }
    fn reduced_motion(&self) -> bool {
        self.props["reducedMotion"]
            .as_bool()
            .unwrap_or(self.system_reduced_motion)
    }
    fn disabled(&self) -> bool {
        self.yes("disabled")
    }
    fn open(&self) -> bool {
        if self.kind == Menu {
            return guyantools_native_ui_contract::menu::visible(&self.props);
        }
        self.props["open"]
            .as_bool()
            .unwrap_or_else(|| self.yes("visible"))
    }
    fn height(&self) -> f32 {
        match self.props["size"].as_str() {
            Some("sm") => token_px("control-height-sm", 30.),
            Some("lg") => token_px("control-height-lg", 42.),
            _ => self.theme.control_height_md,
        }
    }
    fn panel(&self) -> Div {
        column()
            .rounded(px(10.))
            .border_1()
            .border_color(rgb(self.theme.border))
            .bg(rgb(self.theme.surface))
            .p(px(self.theme.space_md))
    }
    fn subtle(&self, s: String) -> Div {
        div()
            .text_size(px(13.))
            .text_color(rgb(self.theme.muted))
            .child(s)
    }
    fn line(&self) -> Div {
        div()
            .h(px(1.))
            .w_full()
            .flex_none()
            .bg(rgb(self.theme.border))
    }
    fn tint(&self) -> u32 {
        mix(self.theme.surface, self.theme.primary, 0.14)
    }
    fn click(
        &self,
        base: Div,
        id: impl Into<String>,
        action: &'static str,
        value: Value,
        cx: &Cx,
    ) -> Stateful<Div> {
        self.click_with_hover(base, id, action, value, self.tint(), cx)
    }
    fn click_with_hover(
        &self,
        base: Div,
        id: impl Into<String>,
        action: &'static str,
        value: Value,
        hover: u32,
        cx: &Cx,
    ) -> Stateful<Div> {
        let name = id.into();
        base.id(gpui::SharedString::from(name.clone()))
            .debug_selector(|| format!("#{name}"))
            .when(!self.disabled(), |d| {
                d.cursor_pointer()
                    .hover(move |d| d.bg(rgb(hover)))
                    .active(|d| d.opacity(0.75))
                    .on_click(cx.listener(move |s, _, _, cx| {
                        cx.stop_propagation();
                        s.send(action, value.clone(), cx)
                    }))
            })
    }
    fn activate(&self, base: Div, cx: &Cx) -> Div {
        div().child(self.click(base, "activate", "activate", Value::Null, cx))
    }
    fn key_down(&mut self, event: &KeyDownEvent, w: &mut Window, cx: &mut Cx) {
        if self.disabled() {
            return;
        }
        let k = event.keystroke.key.as_str();
        if self.kind == Menu && k != "tab" {
            self.menu_key(k, cx);
            return;
        }
        if k == "escape" && self.sampling {
            self.sampling = false;
            cx.notify();
            cx.stop_propagation();
            return;
        }
        if matches!(self.kind, Tree | TreeNodeItem) && self.tree_shortcut(event, cx) {
            cx.stop_propagation();
            return;
        }
        if self.kind == TagChip && self.yes("removable") && matches!(k, "backspace" | "delete") {
            self.send("remove", Value::Null, cx);
            cx.stop_propagation();
            return;
        }
        if self.kind == ToastStack && k == "delete" {
            if let Some(item) = list(&self.props["items"]).get(self.cursor) {
                self.send("dismiss", key(item), cx)
            }
            cx.stop_propagation();
            return;
        }
        if self.kind == TransferBox && self.transfer_key(event, cx) {
            cx.stop_propagation();
            return;
        }
        if self.kind == Scrollbar
            && matches!(
                k,
                "up" | "down" | "home" | "end" | "pageup" | "pagedown" | "left" | "right" | "space"
            )
        {
            self.scroll_key(k, cx);
            cx.stop_propagation();
            return;
        }
        if self.kind == ColorPicker
            && (k == "f4" || (!self.editable() && matches!(k, "space" | "enter")))
        {
            self.choose_color(w, cx);
            cx.stop_propagation();
            return;
        }
        if k == "tab" {
            if matches!(self.kind, MagneticDock | RadialMenu)
                && (self.open() || self.kind == MagneticDock)
            {
                self.navigate(
                    if event.keystroke.modifiers.shift {
                        "left"
                    } else {
                        "right"
                    },
                    cx,
                )
            } else if event.keystroke.modifiers.shift {
                w.focus_prev()
            } else {
                w.focus_next()
            }
            cx.stop_propagation();
            return;
        }
        if self.editable() && self.edit_key(event, w, cx) {
            return;
        }
        match k {
            "escape" => {
                self.hold = None;
                if self.open() || self.yes("expanded") {
                    self.send("close", json!("escape"), cx)
                }
                cx.notify()
            }
            "space" | "enter" if self.kind == ActionConfirm => {
                if self.hold.is_none() && !event.is_held {
                    self.begin_hold(cx)
                }
            }
            "up" | "down" | "left" | "right" | "home" | "end" | "enter" | "space" => {
                self.navigate(k, cx)
            }
            _ => return,
        }
        cx.stop_propagation();
    }
}
impl Render for NativeComponent {
    fn render(&mut self, w: &mut Window, cx: &mut Cx) -> impl IntoElement {
        let t = self.theme;
        let id = self.kind.id();
        let content = match self.kind {
            Text | Button | IconButton | Card | EmptyState | StateCard | PanelHeader | Toolbar
            | SettingRow | Scrollbar => self.actions(w, cx),
            Input | Textarea | Field | Checkbox | Radio | Switch | Tabs | Select | Range
            | SliderField | FileInput | FontPicker | SuggestInput | CommandPalette
            | CompareSlider => self.forms(w, cx),
            ColorPicker => self.color_picker(w, cx),
            DatePicker | TimePicker | DateTimePicker => self.picker(w, cx),
            Menu => self.menu(w, cx),
            MenuItem | MenuDivider | Drawer | Dialog | Disclosure | Tooltip | PopupSurface
            | ExpandableCard => self.overlay(w, cx),
            TagChip | Link | FileIcon | Tree | TreeNodeItem | TransferBox | ToastStack
            | ReorderList => self.structured(cx),
            MorphIcon | AnimatedNumber | ProgressRing | LiquidProgress | ActivityWave
            | StatusBeacon | StreamText | SkeletonMorph | AnimatedTimeline | CompletionBurst
            | MagneticDock | SharedLayout | RadialMenu | Spotlight | ActionConfirm => {
                self.motion(w, cx)
            }
        };
        div()
            .id(id)
            .debug_selector(|| self.kind.selector().to_owned())
            .relative()
            .max_w_full()
            .max_h_full()
            .text_size(px(match self.props["size"].as_str() {
                Some("sm") => 13.,
                Some("lg") => 15.4,
                _ => 14.4,
            }))
            .line_height(px(21.))
            .text_color(rgb(t.text))
            .when(self.disabled(), |d| d.opacity(0.5))
            .when(!self.disabled(), |d| {
                d.track_focus(&self.focus)
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(|s, _, w, cx| {
                            w.focus(&s.focus);
                            cx.notify()
                        }),
                    )
                    .on_mouse_down_out(cx.listener(|s, _, w, cx| {
                        // The menu overlay handles outside presses in viewport coordinates.
                        if s.kind == Menu && s.open() {
                            return;
                        }
                        if s.focus.is_focused(w) {
                            w.blur()
                        }
                        if s.open()
                            && matches!(
                                s.kind,
                                PopupSurface
                                    | Select
                                    | FontPicker
                                    | SuggestInput
                                    | TimePicker
                                    | DatePicker
                                    | DateTimePicker
                                    | RadialMenu
                                    | CommandPalette
                            )
                        {
                            s.send("close", json!("outside"), cx)
                        }
                    }))
                    .on_key_down(cx.listener(Self::key_down))
                    .on_key_up(cx.listener(|s, e: &gpui::KeyUpEvent, _, cx| {
                        if matches!(e.keystroke.key.as_str(), "space" | "enter") {
                            s.hold = None;
                            cx.notify()
                        }
                    }))
            })
            .child(content)
            .when(
                !self.disabled() && matches!(self.kind, Textarea | Scrollbar | Tree | TreeNodeItem),
                |d| {
                    // Keep tracking a drag beyond its original grip, even if resizing moved that grip.
                    let entity = cx.weak_entity();
                    d.child(
                        gpui::canvas(
                            |_, _, _| (),
                            move |_, _, w, _| {
                                let view = entity.clone();
                                w.on_mouse_event(
                                    move |event: &gpui::MouseMoveEvent, phase, w, cx| {
                                        if phase == gpui::DispatchPhase::Capture
                                            && event.pressed_button == Some(MouseButton::Left)
                                        {
                                            view.update(cx, |s, cx| match s.kind {
                                                Textarea => s.resize_to(event.position, w, cx),
                                                Scrollbar => s.drag_scroll(event.position, cx),
                                                Tree | TreeNodeItem => {
                                                    s.move_tree_drag(event.position, cx)
                                                }
                                                _ => (),
                                            })
                                            .ok();
                                        }
                                    },
                                );
                                let view = entity.clone();
                                w.on_mouse_event(
                                    move |event: &gpui::MouseUpEvent, phase, _, cx| {
                                        if phase == gpui::DispatchPhase::Capture
                                            && event.button == MouseButton::Left
                                        {
                                            view.update(cx, |s, cx| {
                                                if matches!(s.kind, Tree | TreeNodeItem) {
                                                    s.end_tree_drag(event.position, cx);
                                                }
                                                if s.editor.resize.take().is_some()
                                                    || s.viewport.drag.take().is_some()
                                                {
                                                    cx.notify()
                                                }
                                            })
                                            .ok();
                                        }
                                    },
                                );
                            },
                        )
                        .absolute()
                        .inset_0(),
                    )
                },
            )
    }
}
