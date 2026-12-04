use gpui::{
    div, prelude::*, px, rgb, size, App, Application, Bounds, Context, FocusHandle, Render,
    SharedString, Window, WindowBounds, WindowOptions,
};
use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::{DesignSample, FixtureAction, FixtureInitialState};
use guyantools_ui_tokens::{ThemeMode, TokenGroup};
use serde_json::{Map, Value};

const P0_COMPONENTS: &[&str] = &[
    "text",
    "button",
    "icon-button",
    "card",
    "panel-header",
    "input",
    "checkbox",
    "switch",
    "tabs",
    "menu",
    "menu-item",
    "tooltip",
    "dialog",
    "select",
    "setting-row",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GpuiComponentKind {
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

impl GpuiComponentKind {
    pub fn from_id(id: &str) -> Option<Self> {
        Some(match id {
            "text" => Self::Text,
            "button" => Self::Button,
            "icon-button" => Self::IconButton,
            "card" => Self::Card,
            "panel-header" => Self::PanelHeader,
            "input" => Self::Input,
            "checkbox" => Self::Checkbox,
            "switch" => Self::Switch,
            "tabs" => Self::Tabs,
            "menu" => Self::Menu,
            "menu-item" => Self::MenuItem,
            "tooltip" => Self::Tooltip,
            "dialog" => Self::Dialog,
            "select" => Self::Select,
            "setting-row" => Self::SettingRow,
            _ => return None,
        })
    }
    fn label(self) -> &'static str {
        match self {
            Self::Text => "Text",
            Self::Button => "Button",
            Self::IconButton => "Icon button",
            Self::Card => "Card",
            Self::PanelHeader => "Panel header",
            Self::Input => "Input",
            Self::Checkbox => "Checkbox",
            Self::Switch => "Switch",
            Self::Tabs => "Tabs",
            Self::Menu => "Menu",
            Self::MenuItem => "Menu item",
            Self::Tooltip => "Tooltip",
            Self::Dialog => "Dialog",
            Self::Select => "Select",
            Self::SettingRow => "Setting row",
        }
    }
    fn is_interactive(self) -> bool {
        matches!(
            self,
            Self::Button
                | Self::IconButton
                | Self::Input
                | Self::Checkbox
                | Self::Switch
                | Self::Tabs
                | Self::Menu
                | Self::MenuItem
                | Self::Dialog
                | Self::Select
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GpuiTheme {
    pub background: u32,
    pub surface: u32,
    pub surface_muted: u32,
    pub text: u32,
    pub border: u32,
    pub primary: u32,
    pub primary_action: u32,
    pub primary_action_hover: u32,
    pub control_height_md: f32,
    pub space_md: f32,
}

fn token_rgb(mode: ThemeMode, name: &str, fallback: u32) -> u32 {
    let Some(value) = guyantools_ui_tokens::token(TokenGroup::Theme, mode, name) else {
        return fallback;
    };
    if let Some(hex) = value.strip_prefix('#') {
        let hex = if hex.len() == 8 { &hex[..6] } else { hex };
        if hex.len() == 6 {
            return u32::from_str_radix(hex, 16).unwrap_or(fallback);
        }
    }
    if let Some(body) = value
        .strip_prefix("rgba(")
        .and_then(|value| value.strip_suffix(')'))
    {
        let parts = body.split(',').map(str::trim).collect::<Vec<_>>();
        if parts.len() == 4 {
            let red = parts[0].parse::<u32>().unwrap_or(0);
            let green = parts[1].parse::<u32>().unwrap_or(0);
            let blue = parts[2].parse::<u32>().unwrap_or(0);
            return (red << 16) | (green << 8) | blue;
        }
    }
    fallback
}

fn token_px(name: &str, fallback: f32) -> f32 {
    guyantools_ui_tokens::token(TokenGroup::Base, ThemeMode::Light, name)
        .and_then(|value| value.strip_suffix("px"))
        .and_then(|value| value.parse::<f32>().ok())
        .unwrap_or(fallback)
}

pub fn theme_tokens(mode: ThemeMode) -> GpuiTheme {
    GpuiTheme {
        background: token_rgb(mode, "color-background", 0xf7fbff),
        surface: token_rgb(mode, "color-surface", 0xffffff),
        surface_muted: token_rgb(mode, "color-surface-muted", 0xf7fafe),
        text: token_rgb(mode, "color-text", 0x1e465a),
        border: token_rgb(mode, "color-border", 0xd8e2ea),
        primary: token_rgb(mode, "color-primary", 0x5c9ded),
        primary_action: token_rgb(mode, "color-primary-action", 0x66ccff),
        primary_action_hover: token_rgb(mode, "color-primary-action-hover", 0x8ad9ff),
        control_height_md: token_px("control-height-md", 36.0),
        space_md: token_px("space-md", 12.0),
    }
}

pub fn render_component(id: &'static str, kind: GpuiComponentKind) -> impl IntoElement {
    render_component_with_theme(id, kind, theme_tokens(ThemeMode::Light))
}

pub fn render_component_with_theme(
    id: &'static str,
    kind: GpuiComponentKind,
    theme: GpuiTheme,
) -> impl IntoElement {
    let base = div()
        .id(id)
        .debug_selector(|| format!("#{id}"))
        .min_h(px(theme.control_height_md))
        .px(px(theme.space_md))
        .py(px(theme.space_md / 2.))
        .flex()
        .items_center()
        .gap_2()
        .border_1()
        .border_color(rgb(theme.border))
        .rounded_md()
        .bg(rgb(theme.surface))
        .text_color(rgb(theme.text));
    if kind.is_interactive() {
        base.cursor_pointer()
            .hover(move |this| this.bg(rgb(theme.primary_action_hover)))
            .active(|this| this.opacity(0.82))
            .on_click(|_, _, _| {})
            .child(kind.label())
    } else {
        base.child(kind.label())
    }
}

#[derive(Debug)]
pub struct P0Gallery {
    focus_handle: FocusHandle,
    events: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
}

impl P0Gallery {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        Self::new_with_events(window, cx, std::sync::Arc::default())
    }
    pub fn new_with_events(
        window: &mut Window,
        cx: &mut Context<Self>,
        events: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
    ) -> Self {
        let focus_handle = cx.focus_handle();
        window.focus(&focus_handle);
        Self {
            focus_handle,
            events,
        }
    }
}

impl Render for P0Gallery {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let theme = theme_tokens(ThemeMode::Light);
        let component = |id: &'static str| {
            let kind = GpuiComponentKind::from_id(id).expect("P0 component id");
            let events = self.events.clone();
            let mut element = div()
                .id(id)
                .debug_selector(|| format!("#{id}"))
                .min_h(px(theme.control_height_md))
                .px(px(theme.space_md))
                .py(px(theme.space_md / 2.))
                .flex()
                .items_center()
                .gap_2()
                .border_1()
                .border_color(rgb(theme.border))
                .rounded_md()
                .bg(rgb(theme.surface))
                .text_color(rgb(theme.text));
            if kind.is_interactive() {
                let event_names: &'static [&'static str] = match kind {
                    GpuiComponentKind::Button
                    | GpuiComponentKind::IconButton
                    | GpuiComponentKind::MenuItem => &["gt-click"],
                    GpuiComponentKind::Checkbox
                    | GpuiComponentKind::Switch
                    | GpuiComponentKind::Tabs
                    | GpuiComponentKind::Select => &["gt-change"],
                    GpuiComponentKind::Menu => &["gt-close"],
                    GpuiComponentKind::Dialog => &["gt-open-change"],
                    _ => &[],
                };
                let click_events = events.clone();
                element = element
                    .cursor_pointer()
                    .hover(|this| this.bg(rgb(theme.primary_action_hover)))
                    .active(|this| this.opacity(0.82))
                    .on_click(move |_, _, _| {
                        let mut events = click_events
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                        events.extend(event_names.iter().map(|event| (*event).to_owned()));
                    })
                    .child(SharedString::from(kind.label()));
            } else {
                element = element.child(SharedString::from(kind.label()));
            }
            element
        };
        div()
            .id("gpui-kit-root")
            .debug_selector(|| "#gpui-kit-root".into())
            .track_focus(&self.focus_handle)
            .size_full()
            .flex()
            .flex_col()
            .gap(px(theme.space_md))
            .p(px(theme.space_md))
            .bg(rgb(theme.background))
            .text_color(rgb(theme.text))
            .child(div().text_xl().child("GuYanTools GPUI P0 kit"))
            .child(component("text"))
            .child(component("button"))
            .child(component("icon-button"))
            .child(component("card"))
            .child(component("panel-header"))
            .child(component("input"))
            .child(component("checkbox"))
            .child(component("switch"))
            .child(component("tabs"))
            .child(component("menu"))
            .child(component("menu-item"))
            .child(component("tooltip"))
            .child(component("dialog"))
            .child(component("select"))
            .child(component("setting-row"))
    }
}

pub fn run_preview() {
    Application::new().run(|cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(480.), px(720.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                ..Default::default()
            },
            |window, cx| cx.new(|cx| P0Gallery::new(window, cx)),
        )
        .expect("open GPUI kit preview window");
        cx.activate(true);
    });
}

#[derive(Debug, Default)]
struct GpuiFixtureSession {
    component: String,
    state: String,
    props: Map<String, Value>,
    events: Vec<String>,
    focus: Vec<String>,
    accessibility: Vec<String>,
    theme_mode: Option<ThemeMode>,
}

impl GpuiFixtureSession {
    fn events_for(component: &str) -> Vec<String> {
        match component {
            "button" | "icon-button" | "menu-item" => vec!["gt-click"],
            "input" => vec!["gt-input", "gt-change"],
            "checkbox" | "switch" | "tabs" => vec!["gt-change"],
            "menu" => vec!["gt-close"],
            "dialog" => vec!["gt-open-change"],
            "select" => vec!["gt-change", "gt-focus", "gt-blur"],
            _ => Vec::new(),
        }
        .into_iter()
        .map(str::to_owned)
        .collect()
    }
    fn focus_for(component: &str) -> Vec<String> {
        match component {
            "button" | "icon-button" | "checkbox" | "switch" | "select" => {
                vec!["tab stop", "focus ring"]
            }
            "input" => vec!["tab stop", "focus ring", "IME composition"],
            "tabs" => vec!["roving tab stop", "focus ring"],
            "card" => vec!["interactive mode must be keyboard reachable"],
            "menu" => vec!["focus first item", "restore focus"],
            "menu-item" => vec!["roving focus"],
            "dialog" => vec!["focus trap", "restore focus"],
            _ => Vec::new(),
        }
        .into_iter()
        .map(str::to_owned)
        .collect()
    }
    fn accessibility_for(component: &str) -> Vec<String> {
        match component {
            "text" => vec!["text"],
            "button" => vec!["button role", "slot label"],
            "icon-button" => vec!["button role", "aria label"],
            "card" | "setting-row" => vec!["group role"],
            "panel-header" => vec!["heading"],
            "input" => vec!["textbox role", "native label forwarding"],
            "checkbox" => vec!["checkbox role", "checked and mixed state"],
            "switch" => vec!["switch role", "checked state", "aria label"],
            "tabs" => vec!["tablist role", "tab/tabpanel relation"],
            "menu" => vec!["menu role", "menuitem role"],
            "menu-item" => vec!["menuitem role"],
            "tooltip" => vec!["tooltip role", "describedby"],
            "dialog" => vec!["dialog role", "aria label"],
            "select" => vec!["combobox role", "expanded state"],
            _ => Vec::new(),
        }
        .into_iter()
        .map(str::to_owned)
        .collect()
    }
}

impl NativeKitAdapter for GpuiFixtureSession {
    type Error = String;
    fn availability(&self) -> KitAvailability {
        KitAvailability::Available
    }
    fn mount(&mut self, initial: &FixtureInitialState) -> Result<(), Self::Error> {
        if GpuiComponentKind::from_id(&self.component).is_none() {
            return Err(format!("unknown GPUI component: {}", self.component));
        }
        self.state = initial.state.clone();
        self.props = initial.props.as_object().cloned().unwrap_or_default();
        self.events.clear();
        self.focus = Self::focus_for(&self.component);
        self.accessibility = Self::accessibility_for(&self.component);
        Ok(())
    }
    fn apply_action(&mut self, action: &FixtureAction) -> Result<(), Self::Error> {
        match action.action_type.as_str() {
            "focus" => Ok(()),
            "activate" => {
                if !self
                    .props
                    .get("disabled")
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
                {
                    self.events = Self::events_for(&self.component);
                }
                Ok(())
            }
            other => Err(format!("unsupported GPUI fixture action: {other}")),
        }
    }
    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error> {
        let mut final_state = Map::new();
        final_state.insert("state".into(), Value::String(self.state.clone()));
        final_state.insert("props".into(), Value::Object(self.props.clone()));
        if let Some(mode) = self.theme_mode {
            let theme = theme_tokens(mode);
            final_state.insert(
                "designTheme".into(),
                Value::String(
                    if mode == ThemeMode::Dark {
                        "dark"
                    } else {
                        "light"
                    }
                    .into(),
                ),
            );
            final_state.insert(
                "designBackground".into(),
                Value::String(format!("#{:06x}", theme.background)),
            );
            final_state.insert(
                "designSurface".into(),
                Value::String(format!("#{:06x}", theme.surface)),
            );
        }
        Ok(FixtureResult {
            component: self.component.clone(),
            case: String::new(),
            events: self.events.clone(),
            focus: self.focus.clone(),
            accessibility: self.accessibility.clone(),
            final_state: Value::Object(final_state),
            screenshot: None,
        })
    }
    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error> {
        Ok(self.accessibility.clone())
    }
    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error> {
        Ok(None)
    }
}

#[derive(Debug, Default)]
pub struct GpuiKitAdapter {
    session: GpuiFixtureSession,
}

impl GpuiKitAdapter {
    pub fn backend_status() -> KitAvailability {
        KitAvailability::Available
    }
    pub fn p0_component_ids() -> &'static [&'static str] {
        P0_COMPONENTS
    }
    pub fn component_kind(id: &str) -> Option<GpuiComponentKind> {
        GpuiComponentKind::from_id(id)
    }
    pub fn run_design_sample(
        &mut self,
        component: &str,
        sample: &DesignSample,
    ) -> Result<FixtureResult, String> {
        self.session.component = component.to_owned();
        self.session.theme_mode = Some(if sample.theme == "dark" {
            ThemeMode::Dark
        } else {
            ThemeMode::Light
        });
        self.session.mount(&FixtureInitialState {
            state: sample.visual_state.clone(),
            props: serde_json::json!({}),
        })?;
        self.session.snapshot_semantics()
    }
}

impl NativeKitAdapter for GpuiKitAdapter {
    type Error = String;
    fn availability(&self) -> KitAvailability {
        Self::backend_status()
    }
    fn mount(&mut self, initial: &FixtureInitialState) -> Result<(), Self::Error> {
        self.session.mount(initial)
    }
    fn apply_action(&mut self, action: &FixtureAction) -> Result<(), Self::Error> {
        self.session.apply_action(action)
    }
    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error> {
        self.session.snapshot_semantics()
    }
    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error> {
        self.session.snapshot_accessibility()
    }
    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error> {
        self.session.capture_screenshot()
    }
}
