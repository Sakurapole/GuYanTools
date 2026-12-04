use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::fixture_runner::{run_fixture_case, ContractFixtureAdapter};
use guyantools_native_ui_contract::{FixtureAction, FixtureCase, FixtureInitialState};
use serde::{Deserialize, Serialize};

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

#[derive(Debug, Default, PartialEq, Eq)]
pub struct TextInputState {
    pub value: String,
    pub composition: Option<String>,
}
impl TextInputState {
    pub fn begin_composition(&mut self, text: impl Into<String>) {
        self.composition = Some(text.into());
    }
    pub fn commit_composition(&mut self) {
        if let Some(text) = self.composition.take() {
            self.value.push_str(&text);
        }
    }
}

#[derive(Debug, Default)]
pub struct WgpuKitAdapter {
    session: ContractFixtureAdapter,
}
impl WgpuKitAdapter {
    pub fn run_fixture_case(
        &mut self,
        component: &str,
        case: &FixtureCase,
        actions: &[FixtureAction],
    ) -> Result<FixtureResult, String> {
        self.session.component = component.to_owned();
        run_fixture_case(&mut self.session, component, case, actions)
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
        match id {
            "text" => Some(ComponentKind::Text),
            "button" => Some(ComponentKind::Button),
            "icon-button" => Some(ComponentKind::IconButton),
            "card" => Some(ComponentKind::Card),
            "panel-header" => Some(ComponentKind::PanelHeader),
            "input" => Some(ComponentKind::Input),
            "checkbox" => Some(ComponentKind::Checkbox),
            "switch" => Some(ComponentKind::Switch),
            "tabs" => Some(ComponentKind::Tabs),
            "menu" => Some(ComponentKind::Menu),
            "menu-item" => Some(ComponentKind::MenuItem),
            "tooltip" => Some(ComponentKind::Tooltip),
            "dialog" => Some(ComponentKind::Dialog),
            "select" => Some(ComponentKind::Select),
            "setting-row" => Some(ComponentKind::SettingRow),
            _ => None,
        }
    }
}
impl NativeKitAdapter for WgpuKitAdapter {
    type Error = String;
    fn availability(&self) -> KitAvailability {
        KitAvailability::Available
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
