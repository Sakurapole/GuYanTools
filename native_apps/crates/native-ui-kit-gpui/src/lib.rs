//! Native GPUI controls. Subscribe to ComponentAction and feed updated props back via set_props.
mod component;
mod controls;
mod gallery;
pub mod native_required;
pub use gallery::run_gallery;
mod preview;
mod theme;
pub use component::{ComponentAction, NativeComponent};
pub use controls::*;
use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::component_ids::P0_COMPONENT_IDS;
use guyantools_native_ui_contract::{DesignSample, FixtureAction, FixtureInitialState};
pub use guyantools_ui_tokens::ThemeMode;
pub use preview::{render_component, render_component_with_theme, run_preview, P0Gallery};
use serde_json::{Map, Value};
pub use theme::{theme_tokens, GpuiTheme};

macro_rules! catalog {
    ($($name:ident => $id:literal),*) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        pub enum GpuiComponentKind { $($name),* }

        impl GpuiComponentKind {
            pub const ALL: &'static [Self] = &[$(Self::$name),*];

            pub fn from_id(id: &str) -> Option<Self> {
                match id.strip_prefix("gt-").unwrap_or(id) {
                    $($id => Some(Self::$name),)*
                    _ => None,
                }
            }

            pub fn id(self) -> &'static str {
                match self { $(Self::$name => $id),* }
            }

            fn selector(self) -> &'static str {
                match self { $(Self::$name => concat!("#", $id)),* }
            }
        }
    };
}

catalog! {
    Text => "text",
    ActionConfirm => "action-confirm",
    ActivityWave => "activity-wave",
    AnimatedNumber => "animated-number",
    AnimatedTimeline => "animated-timeline",
    Button => "button",
    Card => "card",
    Checkbox => "checkbox",
    ColorPicker => "color-picker",
    CommandPalette => "command-palette",
    CompareSlider => "compare-slider",
    CompletionBurst => "completion-burst",
    DatePicker => "date-picker",
    DateTimePicker => "date-time-picker",
    Dialog => "dialog",
    Disclosure => "disclosure",
    Drawer => "drawer",
    EmptyState => "empty-state",
    ExpandableCard => "expandable-card",
    Field => "field",
    FileIcon => "file-icon",
    FileInput => "file-input",
    FontPicker => "font-picker",
    IconButton => "icon-button",
    Input => "input",
    Link => "link",
    LiquidProgress => "liquid-progress",
    MagneticDock => "magnetic-dock",
    Menu => "menu",
    MenuDivider => "menu-divider",
    MenuItem => "menu-item",
    MorphIcon => "morph-icon",
    PanelHeader => "panel-header",
    PopupSurface => "popup-surface",
    ProgressRing => "progress-ring",
    RadialMenu => "radial-menu",
    Radio => "radio",
    Range => "range",
    ReorderList => "reorder-list",
    Scrollbar => "scrollbar",
    Select => "select",
    SettingRow => "setting-row",
    SharedLayout => "shared-layout",
    SkeletonMorph => "skeleton-morph",
    SliderField => "slider-field",
    Spotlight => "spotlight",
    StateCard => "state-card",
    StatusBeacon => "status-beacon",
    StreamText => "stream-text",
    SuggestInput => "suggest-input",
    Switch => "switch",
    Tabs => "tabs",
    TagChip => "tag-chip",
    Textarea => "textarea",
    TimePicker => "time-picker",
    ToastStack => "toast-stack",
    Toolbar => "toolbar",
    Tooltip => "tooltip",
    TransferBox => "transfer-box",
    Tree => "tree",
    TreeNodeItem => "tree-node-item"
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
        P0_COMPONENT_IDS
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
