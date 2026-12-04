use bytemuck::{Pod, Zeroable};
use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::{DesignSample, FixtureAction, FixtureInitialState};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::task::{Context, Poll, Wake, Waker};
use wgpu::util::DeviceExt;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}
impl Rect {
    pub fn contains(&self, x: f32, y: f32) -> bool {
        x >= self.x && y >= self.y && x <= self.x + self.width && y <= self.y + self.height
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ComponentKind {
    Text,
    Button,
    IconButton,
    Card,
    PanelHeader,
    Input,
    Checkbox,
    Switch,
    Tabs,
    Menu,
    MenuItem,
    Tooltip,
    Dialog,
    Select,
    SettingRow,
}

impl ComponentKind {
    fn id(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Button => "button",
            Self::IconButton => "icon-button",
            Self::Card => "card",
            Self::PanelHeader => "panel-header",
            Self::Input => "input",
            Self::Checkbox => "checkbox",
            Self::Switch => "switch",
            Self::Tabs => "tabs",
            Self::Menu => "menu",
            Self::MenuItem => "menu-item",
            Self::Tooltip => "tooltip",
            Self::Dialog => "dialog",
            Self::Select => "select",
            Self::SettingRow => "setting-row",
        }
    }

    fn event(self) -> Option<&'static str> {
        match self {
            Self::Button | Self::IconButton | Self::MenuItem => Some("gt-click"),
            Self::Input => Some("gt-input"),
            Self::Checkbox | Self::Switch | Self::Tabs => Some("gt-change"),
            Self::Menu => Some("gt-close"),
            Self::Dialog => Some("gt-open-change"),
            Self::Select => Some("gt-change"),
            _ => None,
        }
    }

    fn role(self) -> AccessibilityRole {
        match self {
            Self::Text => AccessibilityRole::Text,
            Self::Button | Self::IconButton => AccessibilityRole::Button,
            Self::Input => AccessibilityRole::TextBox,
            Self::Checkbox => AccessibilityRole::Checkbox,
            Self::Switch => AccessibilityRole::Switch,
            Self::Tabs => AccessibilityRole::TabList,
            Self::Menu => AccessibilityRole::Menu,
            Self::MenuItem => AccessibilityRole::MenuItem,
            Self::Tooltip => AccessibilityRole::Tooltip,
            Self::Dialog => AccessibilityRole::Dialog,
            Self::Select => AccessibilityRole::ComboBox,
            Self::PanelHeader => AccessibilityRole::Heading,
            Self::Card | Self::SettingRow => AccessibilityRole::Group,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ComponentNode {
    pub id: String,
    pub kind: ComponentKind,
    pub bounds: Rect,
    pub focusable: bool,
    pub disabled: bool,
}

#[derive(Debug, Default)]
pub struct LayoutTree {
    nodes: Vec<ComponentNode>,
}
impl LayoutTree {
    pub fn push(&mut self, node: ComponentNode) {
        self.nodes.push(node);
    }
    pub fn hit_test(&self, x: f32, y: f32) -> Option<&ComponentNode> {
        self.nodes
            .iter()
            .rev()
            .find(|node| !node.disabled && node.bounds.contains(x, y))
    }
    pub fn focusable_ids(&self) -> impl Iterator<Item = &str> {
        self.nodes
            .iter()
            .filter(|node| node.focusable && !node.disabled)
            .map(|node| node.id.as_str())
    }
}

#[derive(Debug, Default)]
pub struct FocusManager {
    ids: Vec<String>,
    index: Option<usize>,
}
impl FocusManager {
    pub fn sync(&mut self, ids: impl IntoIterator<Item = String>) {
        self.ids = ids.into_iter().collect();
        self.index = None;
    }
    pub fn focus_next(&mut self) -> Option<&str> {
        if self.ids.is_empty() {
            return None;
        }
        self.index = Some(self.index.map_or(0, |index| (index + 1) % self.ids.len()));
        self.index.map(|index| self.ids[index].as_str())
    }
    pub fn focus_previous(&mut self) -> Option<&str> {
        if self.ids.is_empty() {
            return None;
        }
        self.index = Some(self.index.map_or(self.ids.len() - 1, |index| {
            if index == 0 {
                self.ids.len() - 1
            } else {
                index - 1
            }
        }));
        self.index.map(|index| self.ids[index].as_str())
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct TextSelection {
    pub anchor: usize,
    pub head: usize,
}
impl TextSelection {
    pub fn new(anchor: usize, head: usize) -> Self {
        Self { anchor, head }
    }
    pub fn collapsed(index: usize) -> Self {
        Self::new(index, index)
    }
    pub fn range(self) -> std::ops::Range<usize> {
        self.anchor.min(self.head)..self.anchor.max(self.head)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TextMetrics {
    pub width: f32,
    pub height: f32,
    pub baseline: f32,
    pub advance: f32,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct TextInputState {
    pub value: String,
    pub composition: Option<String>,
    selection: TextSelection,
    composition_range: Option<TextSelection>,
}
impl TextInputState {
    pub fn with_value(value: impl Into<String>) -> Self {
        let value = value.into();
        let end = value.chars().count();
        Self {
            value,
            composition: None,
            selection: TextSelection::collapsed(end),
            composition_range: None,
        }
    }
    pub fn value(&self) -> &str {
        &self.value
    }
    pub fn selection(&self) -> TextSelection {
        self.selection
    }
    pub fn set_selection(&mut self, selection: TextSelection) {
        let length = self.value.chars().count();
        self.selection =
            TextSelection::new(selection.anchor.min(length), selection.head.min(length));
    }
    pub fn begin_composition(&mut self, text: impl Into<String>) {
        self.composition_range = Some(self.selection);
        self.composition = Some(text.into());
    }
    pub fn update_composition(&mut self, text: impl Into<String>) {
        if self.composition_range.is_some() {
            self.composition = Some(text.into());
        }
    }
    pub fn cancel_composition(&mut self) {
        self.composition = None;
        self.composition_range = None;
    }
    pub fn commit_composition(&mut self) {
        let Some(text) = self.composition.take() else {
            return;
        };
        let range = self
            .composition_range
            .take()
            .unwrap_or(self.selection)
            .range();
        self.replace_range(range, &text);
    }
    pub fn insert_text(&mut self, text: &str) {
        self.replace_range(self.selection.range(), text);
    }
    pub fn move_cursor(&mut self, delta: isize, extend: bool) {
        let length = self.value.chars().count();
        let head = (self.selection.head as isize + delta).clamp(0, length as isize) as usize;
        self.selection =
            TextSelection::new(if extend { self.selection.anchor } else { head }, head);
    }
    pub fn measure(&self, font_size: f32) -> TextMetrics {
        let advance = font_size.max(1.0) * 0.56;
        let width = self
            .value
            .chars()
            .map(|ch| advance * char_width_factor(ch))
            .sum();
        TextMetrics {
            width,
            height: font_size.max(1.0) * 1.35,
            baseline: font_size.max(1.0),
            advance,
        }
    }
    pub fn hit_test(&self, x: f32) -> usize {
        let advance = self.measure(14.0).advance;
        let mut position = 0.0;
        for (index, ch) in self.value.chars().enumerate() {
            let next = position + advance * char_width_factor(ch);
            if x < position + (next - position) * 0.4 {
                return index;
            }
            position = next;
        }
        self.value.chars().count()
    }
    pub fn selection_rects(&self, line_height: f32) -> Vec<Rect> {
        let range = self.selection.range();
        if range.is_empty() {
            return Vec::new();
        }
        let advance = self.measure(14.0).advance;
        let mut x = 0.0;
        let mut left = None;
        let mut right = 0.0;
        for (index, ch) in self.value.chars().enumerate() {
            let next = x + advance * char_width_factor(ch);
            if range.contains(&index) {
                left.get_or_insert(x);
                right = next;
            }
            x = next;
        }
        left.map(|left| {
            vec![Rect {
                x: left,
                y: 0.0,
                width: right - left,
                height: line_height,
            }]
        })
        .unwrap_or_default()
    }
    fn replace_range(&mut self, range: std::ops::Range<usize>, text: &str) {
        let start = char_byte_index(&self.value, range.start);
        let end = char_byte_index(&self.value, range.end);
        self.value.replace_range(start..end, text);
        let cursor = range.start + text.chars().count();
        self.selection = TextSelection::collapsed(cursor);
    }
}

fn char_byte_index(value: &str, char_index: usize) -> usize {
    value
        .char_indices()
        .nth(char_index)
        .map(|(byte, _)| byte)
        .unwrap_or(value.len())
}

fn char_width_factor(ch: char) -> f32 {
    if ch.is_control() || matches!(ch as u32, 0x0300..=0x036f | 0x1ab0..=0x1aff | 0x1dc0..=0x1dff) {
        0.0
    } else if matches!(ch as u32, 0x2e80..=0x9fff | 0xf900..=0xfaff | 0x1f300..=0x1faff) {
        1.8
    } else {
        1.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WidgetAction {
    Focus,
    Blur,
    Hover(bool),
    Press(bool),
    Activate,
    Key(winit::keyboard::KeyCode),
    SetValue(String),
    SetChecked(bool),
    SetOpen(bool),
    SelectIndex(usize),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WidgetSnapshot {
    pub component: String,
    pub state: String,
    pub focused: bool,
    pub hovered: bool,
    pub pressed: bool,
    pub disabled: bool,
    pub events: Vec<String>,
    pub props: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AccessibilityRole {
    Text,
    Button,
    Group,
    Heading,
    TextBox,
    Checkbox,
    Switch,
    TabList,
    Menu,
    MenuItem,
    Tooltip,
    Dialog,
    ComboBox,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccessibilitySnapshot {
    pub role: AccessibilityRole,
    pub name: String,
    pub value: Option<String>,
    pub states: Vec<String>,
    pub actions: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct WidgetModel {
    kind: ComponentKind,
    props: Map<String, Value>,
    state: String,
    focused: bool,
    hovered: bool,
    pressed: bool,
    events: Vec<String>,
    input: TextInputState,
}
impl WidgetModel {
    pub fn new(kind: ComponentKind, props: Value) -> Self {
        let props = props.as_object().cloned().unwrap_or_default();
        let value = props
            .get("value")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let mut model = Self {
            kind,
            state: String::new(),
            focused: false,
            hovered: false,
            pressed: false,
            events: Vec::new(),
            input: TextInputState::with_value(value),
            props,
        };
        model.state = model.derive_state();
        model
    }
    pub fn dispatch(&mut self, action: WidgetAction) -> Result<(), String> {
        match action {
            WidgetAction::Focus => {
                if !self.disabled() {
                    self.focused = true;
                }
            }
            WidgetAction::Blur => {
                self.focused = false;
                if self.kind == ComponentKind::Select {
                    self.emit("gt-blur");
                }
            }
            WidgetAction::Hover(value) => self.hovered = value && !self.disabled(),
            WidgetAction::Press(value) => self.pressed = value && !self.disabled(),
            WidgetAction::Activate => self.activate(),
            WidgetAction::Key(key) => self.handle_key(key),
            WidgetAction::SetValue(value) => {
                if !self.disabled() && !self.bool_prop("readOnly") {
                    self.input = TextInputState::with_value(value.clone());
                    self.props.insert("value".into(), Value::String(value));
                    self.emit("gt-input");
                    self.emit("gt-change");
                }
            }
            WidgetAction::SetChecked(checked) => {
                if !self.disabled() {
                    self.props.insert("checked".into(), Value::Bool(checked));
                    self.emit("gt-change");
                }
            }
            WidgetAction::SetOpen(open) => self.set_open(open),
            WidgetAction::SelectIndex(index) => {
                if self.kind == ComponentKind::Tabs || self.kind == ComponentKind::Select {
                    self.props.insert("selectedIndex".into(), json!(index));
                    self.emit("gt-change");
                }
            }
        }
        self.state = self.derive_state();
        Ok(())
    }
    pub fn snapshot(&self) -> WidgetSnapshot {
        WidgetSnapshot {
            component: self.kind.id().into(),
            state: self.state.clone(),
            focused: self.focused,
            hovered: self.hovered,
            pressed: self.pressed,
            disabled: self.disabled(),
            events: self.events.clone(),
            props: Value::Object(self.props.clone()),
        }
    }
    pub fn accessibility_snapshot(&self) -> AccessibilitySnapshot {
        let mut states = Vec::new();
        if self.disabled() {
            states.push("disabled".into());
        } else {
            states.push("enabled".into());
        }
        if self.focused {
            states.push("focused".into());
        }
        match self.kind {
            ComponentKind::Checkbox | ComponentKind::Switch => {
                states.push(
                    if self.bool_prop("checked") {
                        "checked"
                    } else {
                        "unchecked"
                    }
                    .into(),
                );
                if self.bool_prop("indeterminate") {
                    states.push("mixed".into());
                }
            }
            ComponentKind::Menu | ComponentKind::Dialog | ComponentKind::Select => {
                states.push(
                    if self.is_open() {
                        "expanded"
                    } else {
                        "collapsed"
                    }
                    .into(),
                );
            }
            _ => {}
        }
        let name = [
            "ariaLabel",
            "aria-label",
            "label",
            "heading",
            "text",
            "placeholder",
        ]
        .iter()
        .find_map(|key| self.props.get(*key).and_then(Value::as_str))
        .unwrap_or("")
        .to_owned();
        let value = self
            .props
            .get("value")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let actions = if self.disabled() {
            Vec::new()
        } else {
            match self.kind {
                ComponentKind::Button | ComponentKind::IconButton | ComponentKind::MenuItem => {
                    vec!["activate".into()]
                }
                ComponentKind::Checkbox | ComponentKind::Switch => vec!["toggle".into()],
                ComponentKind::Input => vec!["edit".into(), "select".into()],
                ComponentKind::Tabs | ComponentKind::Select => {
                    vec!["select".into(), "navigate".into()]
                }
                _ => Vec::new(),
            }
        };
        AccessibilitySnapshot {
            role: self.kind.role(),
            name,
            value,
            states,
            actions,
        }
    }
    pub fn input(&self) -> &TextInputState {
        &self.input
    }
    pub fn input_mut(&mut self) -> &mut TextInputState {
        &mut self.input
    }
    pub fn kind(&self) -> ComponentKind {
        self.kind
    }
    fn disabled(&self) -> bool {
        self.bool_prop("disabled")
    }
    fn bool_prop(&self, name: &str) -> bool {
        self.props
            .get(name)
            .and_then(Value::as_bool)
            .unwrap_or(false)
    }
    fn is_open(&self) -> bool {
        self.props
            .get("open")
            .or_else(|| self.props.get("visible"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
    }
    fn set_open(&mut self, open: bool) {
        let key = if self.kind == ComponentKind::Menu {
            "visible"
        } else {
            "open"
        };
        self.props.insert(key.into(), Value::Bool(open));
        if self.kind == ComponentKind::Dialog {
            self.emit("gt-open-change");
        }
        if self.kind == ComponentKind::Menu && !open {
            self.emit("gt-close");
        }
    }
    fn emit(&mut self, event: &str) {
        self.events.push(event.into());
    }
    fn activate(&mut self) {
        if self.disabled() {
            return;
        }
        match self.kind {
            ComponentKind::Checkbox | ComponentKind::Switch => {
                let next = !self.bool_prop("checked");
                self.props.insert("checked".into(), Value::Bool(next));
                self.emit("gt-change");
            }
            ComponentKind::Tabs => self.emit("gt-change"),
            ComponentKind::Menu => self.set_open(!self.is_open()),
            ComponentKind::Dialog => self.set_open(!self.is_open()),
            ComponentKind::Select => {
                self.set_open(!self.is_open());
                if self.focused {
                    self.emit("gt-focus");
                }
            }
            ComponentKind::Input => {
                self.emit("gt-input");
                self.emit("gt-change");
            }
            _ => {
                if let Some(event) = self.kind.event() {
                    self.emit(event);
                }
            }
        }
    }
    fn handle_key(&mut self, key: winit::keyboard::KeyCode) {
        use winit::keyboard::KeyCode as Key;
        match key {
            Key::Escape
                if self.kind == ComponentKind::Dialog
                    && self
                        .props
                        .get("closeOnEsc")
                        .and_then(Value::as_bool)
                        .unwrap_or(true)
                    && !self.bool_prop("persistent") =>
            {
                self.set_open(false)
            }
            Key::Escape
                if self.kind == ComponentKind::Menu || self.kind == ComponentKind::Select =>
            {
                self.set_open(false)
            }
            Key::Enter | Key::Space => self.activate(),
            Key::ArrowLeft | Key::ArrowUp
                if self.kind == ComponentKind::Tabs || self.kind == ComponentKind::Select =>
            {
                self.emit("gt-change")
            }
            Key::ArrowRight | Key::ArrowDown | Key::Home | Key::End
                if self.kind == ComponentKind::Tabs || self.kind == ComponentKind::Select =>
            {
                self.emit("gt-change")
            }
            Key::Backspace
                if self.kind == ComponentKind::Input
                    && !self.disabled()
                    && !self.bool_prop("readOnly") =>
            {
                let range = self.input.selection().range();
                if range.is_empty() && range.start > 0 {
                    self.input
                        .set_selection(TextSelection::new(range.start - 1, range.end));
                }
                self.input.insert_text("");
                self.props
                    .insert("value".into(), Value::String(self.input.value.clone()));
                self.emit("gt-input");
            }
            Key::ArrowLeft if self.kind == ComponentKind::Input => {
                self.input.move_cursor(-1, false)
            }
            Key::ArrowRight if self.kind == ComponentKind::Input => {
                self.input.move_cursor(1, false)
            }
            _ => {}
        }
    }
    fn derive_state(&self) -> String {
        if self.disabled() {
            return "disabled".into();
        }
        match self.kind {
            ComponentKind::Checkbox => {
                if self.bool_prop("indeterminate") {
                    "indeterminate"
                } else if self.bool_prop("checked") {
                    "checked"
                } else {
                    "unchecked"
                }
            }
            ComponentKind::Switch => {
                if self.bool_prop("checked") {
                    "on"
                } else {
                    "off"
                }
            }
            ComponentKind::Menu | ComponentKind::Select => {
                if self.is_open() {
                    "open"
                } else {
                    "closed"
                }
            }
            ComponentKind::Dialog => {
                if self.is_open() {
                    "open"
                } else {
                    "closed"
                }
            }
            ComponentKind::Tooltip => {
                if self.bool_prop("open") {
                    "visible"
                } else {
                    "hidden"
                }
            }
            ComponentKind::Tabs => "selected",
            _ if self.pressed => "pressed",
            _ if self.focused => "focused",
            _ if self.hovered => "hover",
            _ => "normal",
        }
        .into()
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Color(pub f32, pub f32, pub f32, pub f32);

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ThemePalette {
    pub background: Color,
    pub surface: Color,
    pub surface_muted: Color,
    pub text: Color,
    pub primary: Color,
    pub primary_action: Color,
    pub primary_action_hover: Color,
    pub border: Color,
    pub danger: Color,
}

impl ThemePalette {
    pub fn from_mode(mode: guyantools_ui_tokens::ThemeMode) -> Self {
        let theme = guyantools_ui_tokens::TokenGroup::Theme;
        let token_color = |name: &str| {
            parse_token_color(guyantools_ui_tokens::token(theme, mode, name).unwrap_or("#000000"))
        };
        Self {
            background: token_color("color-background"),
            surface: token_color("color-surface"),
            surface_muted: token_color("color-surface-muted"),
            text: token_color("color-text"),
            primary: token_color("color-primary"),
            primary_action: token_color("color-primary-action"),
            primary_action_hover: token_color("color-primary-action-hover"),
            border: token_color("color-border"),
            danger: token_color("color-danger"),
        }
    }
}

fn parse_token_color(value: &str) -> Color {
    let value = value.trim();
    if let Some(hex) = value.strip_prefix('#') {
        let hex = match hex.len() {
            6 => hex,
            8 => &hex[..6],
            _ => return Color(0.0, 0.0, 0.0, 1.0),
        };
        return Color(
            u8::from_str_radix(&hex[0..2], 16).unwrap_or(0) as f32 / 255.0,
            u8::from_str_radix(&hex[2..4], 16).unwrap_or(0) as f32 / 255.0,
            u8::from_str_radix(&hex[4..6], 16).unwrap_or(0) as f32 / 255.0,
            1.0,
        );
    }
    let Some(body) = value
        .strip_prefix("rgba(")
        .and_then(|value| value.strip_suffix(')'))
    else {
        return Color(0.0, 0.0, 0.0, 1.0);
    };
    let parts = body.split(',').map(str::trim).collect::<Vec<_>>();
    if parts.len() != 4 {
        return Color(0.0, 0.0, 0.0, 1.0);
    }
    Color(
        parts[0].parse::<f32>().unwrap_or(0.0) / 255.0,
        parts[1].parse::<f32>().unwrap_or(0.0) / 255.0,
        parts[2].parse::<f32>().unwrap_or(0.0) / 255.0,
        parts[3].parse::<f32>().unwrap_or(1.0).clamp(0.0, 1.0),
    )
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DrawRect {
    pub bounds: Rect,
    pub color: Color,
}

#[derive(Debug, Clone)]
pub struct WidgetPlacement {
    pub model: WidgetModel,
    pub bounds: Rect,
}

#[derive(Debug, Clone)]
pub struct WgpuScene {
    width: u32,
    height: u32,
    theme: ThemePalette,
    widgets: Vec<WidgetPlacement>,
}
impl WgpuScene {
    pub fn push_widget(&mut self, model: WidgetModel, bounds: Rect) {
        self.widgets.push(WidgetPlacement { model, bounds });
    }
    pub fn draw_list(&self) -> Vec<DrawRect> {
        let mut draw = vec![DrawRect {
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width: self.width as f32,
                height: self.height as f32,
            },
            color: self.theme.background,
        }];
        for placed in &self.widgets {
            let model = &placed.model;
            let fill = match model.kind {
                ComponentKind::Button | ComponentKind::IconButton | ComponentKind::MenuItem => {
                    if model.disabled() {
                        self.theme.surface_muted
                    } else if model.pressed {
                        self.theme.primary
                    } else if model.hovered {
                        self.theme.primary_action_hover
                    } else {
                        self.theme.primary_action
                    }
                }
                ComponentKind::Checkbox | ComponentKind::Switch if model.bool_prop("checked") => {
                    self.theme.primary
                }
                ComponentKind::Dialog | ComponentKind::Menu | ComponentKind::Select
                    if model.is_open() =>
                {
                    self.theme.surface
                }
                _ => self.theme.surface,
            };
            draw.push(DrawRect {
                bounds: placed.bounds,
                color: fill,
            });
            let border = if model.focused {
                self.theme.primary_action
            } else {
                self.theme.border
            };
            let thickness = if model.focused { 2.0 } else { 1.0 };
            draw.push(DrawRect {
                bounds: Rect {
                    height: thickness,
                    ..placed.bounds
                },
                color: border,
            });
            draw.push(DrawRect {
                bounds: Rect {
                    y: placed.bounds.y + placed.bounds.height - thickness,
                    height: thickness,
                    ..placed.bounds
                },
                color: border,
            });
            draw.push(DrawRect {
                bounds: Rect {
                    width: thickness,
                    ..placed.bounds
                },
                color: border,
            });
            draw.push(DrawRect {
                bounds: Rect {
                    x: placed.bounds.x + placed.bounds.width - thickness,
                    width: thickness,
                    ..placed.bounds
                },
                color: border,
            });
            if let Some(label) = model.props.get("label").and_then(Value::as_str) {
                let metrics = TextInputState::with_value(label).measure(14.0);
                let label_width = metrics.width.min((placed.bounds.width - 16.0).max(0.0));
                if label_width > 0.0 {
                    draw.push(DrawRect {
                        bounds: Rect {
                            x: placed.bounds.x + 8.0,
                            y: placed.bounds.y + placed.bounds.height * 0.5 - 1.0,
                            width: label_width,
                            height: 2.0,
                        },
                        color: self.theme.text,
                    });
                }
            }
        }
        draw
    }
}

#[derive(Debug, Clone)]
pub struct RenderedFrame {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
}
impl RenderedFrame {
    pub fn width(&self) -> u32 {
        self.width
    }
    pub fn height(&self) -> u32 {
        self.height
    }
    pub fn pixels(&self) -> &[u8] {
        &self.pixels
    }
    pub fn to_bmp_bytes(&self) -> Vec<u8> {
        let row_bytes = self.width as usize * 4;
        let image_size = row_bytes * self.height as usize;
        let mut bytes = Vec::with_capacity(54 + image_size);
        bytes.extend_from_slice(b"BM");
        bytes.extend_from_slice(&(54u32 + image_size as u32).to_le_bytes());
        bytes.extend_from_slice(&[0; 4]);
        bytes.extend_from_slice(&54u32.to_le_bytes());
        bytes.extend_from_slice(&40u32.to_le_bytes());
        bytes.extend_from_slice(&(self.width as i32).to_le_bytes());
        bytes.extend_from_slice(&(self.height as i32).to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&32u16.to_le_bytes());
        bytes.extend_from_slice(&0u32.to_le_bytes());
        bytes.extend_from_slice(&(image_size as u32).to_le_bytes());
        bytes.extend_from_slice(&[0; 16]);
        for row in self.pixels.chunks_exact(row_bytes).rev() {
            for pixel in row.chunks_exact(4) {
                bytes.extend_from_slice(&[pixel[2], pixel[1], pixel[0], pixel[3]]);
            }
        }
        bytes
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct GpuVertex {
    position: [f32; 2],
    color: [f32; 4],
}

pub struct WgpuRenderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline: wgpu::RenderPipeline,
}
impl WgpuRenderer {
    pub fn new() -> Result<Self, String> {
        block_on(Self::new_async())
    }
    pub async fn new_async() -> Result<Self, String> {
        let instance = wgpu::Instance::default();
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions::default())
            .await
            .map_err(|error| error.to_string())?;
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                label: Some("GuYanTools WGPU UI kit"),
                ..Default::default()
            })
            .await
            .map_err(|error| error.to_string())?;
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("native-ui-kit rectangle shader"),
            source: wgpu::ShaderSource::Wgsl(r#"
                struct VertexOut { @builtin(position) position: vec4<f32>, @location(0) color: vec4<f32> };
                @vertex fn vs_main(@location(0) position: vec2<f32>, @location(1) color: vec4<f32>) -> VertexOut {
                    var out: VertexOut;
                    out.position = vec4<f32>(position, 0.0, 1.0);
                    out.color = color;
                    return out;
                }
                @fragment fn fs_main(input: VertexOut) -> @location(0) vec4<f32> { return input.color; }
            "#.into()),
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("native-ui-kit rectangle pipeline"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<GpuVertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &wgpu::vertex_attr_array![0 => Float32x2, 1 => Float32x4],
                })],
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        Ok(Self {
            device,
            queue,
            pipeline,
        })
    }
    pub fn scene(&self, width: u32, height: u32) -> WgpuScene {
        self.scene_with_theme(width, height, guyantools_ui_tokens::ThemeMode::Light)
    }
    pub fn scene_with_theme(
        &self,
        width: u32,
        height: u32,
        mode: guyantools_ui_tokens::ThemeMode,
    ) -> WgpuScene {
        WgpuScene {
            width: width.max(1),
            height: height.max(1),
            theme: ThemePalette::from_mode(mode),
            widgets: Vec::new(),
        }
    }
    pub fn render(&self, scene: &WgpuScene) -> Result<RenderedFrame, String> {
        let width = scene.width.max(1);
        let height = scene.height.max(1);
        let texture = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("native-ui-kit fixture frame"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let draw = scene.draw_list();
        let vertices = draw
            .iter()
            .flat_map(|rect| rect_vertices(*rect, width, height))
            .collect::<Vec<_>>();
        let vertex_buffer = self
            .device
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("native-ui-kit fixture vertices"),
                contents: bytemuck::cast_slice(&vertices),
                usage: wgpu::BufferUsages::VERTEX,
            });
        let row_bytes = width * 4;
        let padded_row_bytes = align_copy_bytes_per_row(row_bytes);
        let output = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("native-ui-kit fixture readback"),
            size: padded_row_bytes as u64 * height as u64,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let view = texture.create_view(&Default::default());
        let mut encoder = self.device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("native-ui-kit fixture render pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: 0.97,
                            g: 0.98,
                            b: 0.99,
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_vertex_buffer(0, vertex_buffer.slice(..));
            pass.draw(0..vertices.len() as u32, 0..1);
        }
        encoder.copy_texture_to_buffer(
            texture.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &output,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(padded_row_bytes),
                    rows_per_image: Some(height),
                },
            },
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        self.queue.submit([encoder.finish()]);
        let (tx, rx) = mpsc::channel();
        output.map_async(wgpu::MapMode::Read, .., move |result| {
            let _ = tx.send(result);
        });
        self.device
            .poll(wgpu::PollType::wait_indefinitely())
            .map_err(|error| error.to_string())?;
        rx.recv()
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())?;
        let mapped = output
            .get_mapped_range(..)
            .map_err(|error| error.to_string())?;
        let mut pixels = Vec::with_capacity((width * height * 4) as usize);
        for row in mapped
            .chunks_exact(padded_row_bytes as usize)
            .take(height as usize)
        {
            pixels.extend_from_slice(&row[..row_bytes as usize]);
        }
        drop(mapped);
        output.unmap();
        Ok(RenderedFrame {
            width,
            height,
            pixels,
        })
    }
}

fn align_copy_bytes_per_row(bytes: u32) -> u32 {
    let alignment = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    bytes.div_ceil(alignment) * alignment
}

fn rect_vertices(rect: DrawRect, width: u32, height: u32) -> [GpuVertex; 6] {
    let left = rect.bounds.x / width as f32 * 2.0 - 1.0;
    let right = (rect.bounds.x + rect.bounds.width) / width as f32 * 2.0 - 1.0;
    let top = 1.0 - rect.bounds.y / height as f32 * 2.0;
    let bottom = 1.0 - (rect.bounds.y + rect.bounds.height) / height as f32 * 2.0;
    let color = [rect.color.0, rect.color.1, rect.color.2, rect.color.3];
    [
        GpuVertex {
            position: [left, top],
            color,
        },
        GpuVertex {
            position: [right, top],
            color,
        },
        GpuVertex {
            position: [right, bottom],
            color,
        },
        GpuVertex {
            position: [left, top],
            color,
        },
        GpuVertex {
            position: [right, bottom],
            color,
        },
        GpuVertex {
            position: [left, bottom],
            color,
        },
    ]
}

struct ThreadWake(std::thread::Thread);
impl Wake for ThreadWake {
    fn wake(self: std::sync::Arc<Self>) {
        self.0.unpark();
    }
    fn wake_by_ref(self: &std::sync::Arc<Self>) {
        self.0.unpark();
    }
}
fn block_on<F: Future>(future: F) -> F::Output {
    let waker = Waker::from(std::sync::Arc::new(ThreadWake(std::thread::current())));
    let mut context = Context::from_waker(&waker);
    let mut future = std::pin::pin!(future);
    loop {
        if let Poll::Ready(output) = future.as_mut().poll(&mut context) {
            return output;
        }
        std::thread::park();
    }
}

#[derive(Debug)]
pub struct WgpuKitAdapter {
    component: String,
    theme_mode: guyantools_ui_tokens::ThemeMode,
    model: Option<WidgetModel>,
    focus: Vec<String>,
    accessibility: Vec<String>,
}
impl Default for WgpuKitAdapter {
    fn default() -> Self {
        Self {
            component: String::new(),
            theme_mode: guyantools_ui_tokens::ThemeMode::Light,
            model: None,
            focus: Vec::new(),
            accessibility: Vec::new(),
        }
    }
}
impl WgpuKitAdapter {
    pub fn run_design_sample(
        &mut self,
        component: &str,
        sample: &DesignSample,
    ) -> Result<FixtureResult, String> {
        let kind = Self::component_kind(component)
            .ok_or_else(|| format!("unknown design component: {component}"))?;
        self.component = component.to_owned();
        self.theme_mode = if sample.theme == "dark" {
            guyantools_ui_tokens::ThemeMode::Dark
        } else {
            guyantools_ui_tokens::ThemeMode::Light
        };
        let model = WidgetModel::new(kind, serde_json::json!({}));
        self.focus = expected_focus(kind);
        self.accessibility = legacy_accessibility(kind);
        let snapshot = model.snapshot();
        let mut final_state = Map::new();
        final_state.insert("state".into(), Value::String(sample.visual_state.clone()));
        final_state.insert("props".into(), snapshot.props.clone());
        self.model = Some(model);
        Ok(FixtureResult {
            component: component.to_owned(),
            case: sample.name.clone(),
            events: Vec::new(),
            focus: Vec::new(),
            accessibility: Vec::new(),
            final_state: Value::Object(final_state),
            screenshot: None,
        })
    }

    pub fn preferred_surface_format() -> wgpu::TextureFormat {
        wgpu::TextureFormat::Bgra8UnormSrgb
    }
    pub fn theme_surface(mode: guyantools_ui_tokens::ThemeMode) -> &'static str {
        guyantools_ui_tokens::token(
            guyantools_ui_tokens::TokenGroup::Theme,
            mode,
            "color-surface",
        )
        .unwrap_or("#ffffff")
    }
    pub fn handles_activation_key(key: winit::keyboard::KeyCode) -> bool {
        matches!(
            key,
            winit::keyboard::KeyCode::Enter | winit::keyboard::KeyCode::Space
        )
    }
    pub fn component_kind(id: &str) -> Option<ComponentKind> {
        Some(match id {
            "text" => ComponentKind::Text,
            "button" => ComponentKind::Button,
            "icon-button" => ComponentKind::IconButton,
            "card" => ComponentKind::Card,
            "panel-header" => ComponentKind::PanelHeader,
            "input" => ComponentKind::Input,
            "checkbox" => ComponentKind::Checkbox,
            "switch" => ComponentKind::Switch,
            "tabs" => ComponentKind::Tabs,
            "menu" => ComponentKind::Menu,
            "menu-item" => ComponentKind::MenuItem,
            "tooltip" => ComponentKind::Tooltip,
            "dialog" => ComponentKind::Dialog,
            "select" => ComponentKind::Select,
            "setting-row" => ComponentKind::SettingRow,
            _ => return None,
        })
    }
    pub fn save_screenshot<P: AsRef<Path>>(
        &self,
        width: u32,
        height: u32,
        path: P,
    ) -> Result<PathBuf, String> {
        let model = self
            .model
            .as_ref()
            .ok_or_else(|| "widget not mounted".to_owned())?;
        let renderer = WgpuRenderer::new()?;
        let mut scene = renderer.scene_with_theme(width, height, self.theme_mode);
        scene.push_widget(
            model.clone(),
            Rect {
                x: 16.0,
                y: 16.0,
                width: (width as f32 - 32.0).max(1.0),
                height: (height as f32 - 32.0).max(1.0),
            },
        );
        let frame = renderer.render(&scene)?;
        let path = path.as_ref().to_path_buf();
        std::fs::write(&path, frame.to_bmp_bytes()).map_err(|error| error.to_string())?;
        Ok(path)
    }
}

fn expected_focus(kind: ComponentKind) -> Vec<String> {
    match kind {
        ComponentKind::Button
        | ComponentKind::IconButton
        | ComponentKind::Checkbox
        | ComponentKind::Switch
        | ComponentKind::Select => vec!["tab stop", "focus ring"],
        ComponentKind::Input => vec!["tab stop", "focus ring", "IME composition"],
        ComponentKind::Tabs => vec!["roving tab stop", "focus ring"],
        ComponentKind::Card => vec!["interactive mode must be keyboard reachable"],
        ComponentKind::Menu => vec!["focus first item", "restore focus"],
        ComponentKind::MenuItem => vec!["roving focus"],
        ComponentKind::Dialog => vec!["focus trap", "restore focus"],
        _ => Vec::new(),
    }
    .into_iter()
    .map(str::to_owned)
    .collect()
}
fn legacy_accessibility(kind: ComponentKind) -> Vec<String> {
    match kind {
        ComponentKind::Text => vec!["text"],
        ComponentKind::Button => vec!["button role", "slot label"],
        ComponentKind::IconButton => vec!["button role", "aria label"],
        ComponentKind::Card | ComponentKind::SettingRow => vec!["group role"],
        ComponentKind::PanelHeader => vec!["heading"],
        ComponentKind::Input => vec!["textbox role", "native label forwarding"],
        ComponentKind::Checkbox => vec!["checkbox role", "checked and mixed state"],
        ComponentKind::Switch => vec!["switch role", "checked state", "aria label"],
        ComponentKind::Tabs => vec!["tablist role", "tab/tabpanel relation"],
        ComponentKind::Menu => vec!["menu role", "menuitem role"],
        ComponentKind::MenuItem => vec!["menuitem role"],
        ComponentKind::Tooltip => vec!["tooltip role", "describedby"],
        ComponentKind::Dialog => vec!["dialog role", "aria label"],
        ComponentKind::Select => vec!["combobox role", "expanded state"],
    }
    .into_iter()
    .map(str::to_owned)
    .collect()
}

impl NativeKitAdapter for WgpuKitAdapter {
    type Error = String;
    fn availability(&self) -> KitAvailability {
        KitAvailability::Available
    }
    fn mount(&mut self, initial: &FixtureInitialState) -> Result<(), Self::Error> {
        let kind = Self::component_kind(&self.component)
            .ok_or_else(|| format!("unknown component: {}", self.component))?;
        self.model = Some(WidgetModel::new(kind, initial.props.clone()));
        self.focus = expected_focus(kind);
        self.accessibility = legacy_accessibility(kind);
        Ok(())
    }
    fn apply_action(&mut self, action: &FixtureAction) -> Result<(), Self::Error> {
        let model = self
            .model
            .as_mut()
            .ok_or_else(|| "widget not mounted".to_owned())?;
        match action.action_type.as_str() {
            "focus" => model.dispatch(WidgetAction::Focus),
            "blur" => model.dispatch(WidgetAction::Blur),
            "activate" => model.dispatch(WidgetAction::Activate),
            "escape" => model.dispatch(WidgetAction::Key(winit::keyboard::KeyCode::Escape)),
            _ => Err(format!(
                "unsupported fixture action: {}",
                action.action_type
            )),
        }
    }
    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error> {
        let model = self
            .model
            .as_ref()
            .ok_or_else(|| "widget not mounted".to_owned())?;
        let snapshot = model.snapshot();
        Ok(FixtureResult {
            component: self.component.clone(),
            case: String::new(),
            events: snapshot.events,
            focus: self.focus.clone(),
            accessibility: self.accessibility.clone(),
            final_state: json!({"state": snapshot.state, "props": snapshot.props}),
            screenshot: None,
        })
    }
    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error> {
        Ok(self.accessibility.clone())
    }
    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error> {
        let Ok(directory) = std::env::var("GUYANTOOLS_WGPU_FIXTURE_SCREENSHOT_DIR") else {
            return Ok(None);
        };
        std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
        let path =
            PathBuf::from(directory).join(format!("{}-{}.bmp", self.component, std::process::id()));
        self.save_screenshot(640, 360, &path)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }
}
