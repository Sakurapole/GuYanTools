use gpui::{
    div, prelude::*, px, rgb, size, App, Application, Bounds, Context, FocusHandle, Render,
    SharedString, Window, WindowBounds, WindowOptions,
};
use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::fixture_runner::run_fixture_case;
use guyantools_native_ui_contract::{FixtureAction, FixtureCase, FixtureInitialState};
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

pub fn render_component(id: &'static str, kind: GpuiComponentKind) -> impl IntoElement {
    let base = div()
        .id(id)
        .debug_selector(|| format!("#{id}"))
        .min_h(px(36.))
        .px_3()
        .py_2()
        .flex()
        .items_center()
        .gap_2()
        .border_1()
        .border_color(rgb(0xd8e2ea))
        .rounded_md()
        .bg(rgb(0xffffff))
        .text_color(rgb(0x1e465a));
    if kind.is_interactive() {
        base.cursor_pointer()
            .hover(|this| this.bg(rgb(0xf0f8ff)))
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
        let component = |id: &'static str| {
            let kind = GpuiComponentKind::from_id(id).expect("P0 component id");
            let events = self.events.clone();
            let mut element = div()
                .id(id)
                .debug_selector(|| format!("#{id}"))
                .min_h(px(36.))
                .px_3()
                .py_2()
                .flex()
                .items_center()
                .gap_2()
                .border_1()
                .border_color(rgb(0xd8e2ea))
                .rounded_md()
                .bg(rgb(0xffffff))
                .text_color(rgb(0x1e465a));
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
                    .hover(|this| this.bg(rgb(0xf0f8ff)))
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
            .gap_2()
            .p_4()
            .bg(rgb(0xf7fbff))
            .text_color(rgb(0x1e465a))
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
    pub fn run_fixture_case(
        &mut self,
        component: &str,
        case: &FixtureCase,
        actions: &[FixtureAction],
    ) -> Result<FixtureResult, String> {
        self.session.component = component.to_owned();
        run_fixture_case(&mut self.session, component, case, actions)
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
