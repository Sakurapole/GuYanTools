slint::include_modules!();
#[cfg(feature = "desktop-appearance")]
pub mod desktop;
pub mod native_required;
mod tree;
mod view;
pub use view::{component_view, dispatch_value, event_value, menu_panels};

pub fn dispatch_gallery(
    window: &GalleryWindow,
    gallery: &mut guyantools_native_ui_contract::gallery::Gallery,
    action: &str,
    value: Value,
) {
    // Replacing a repeater model during dragstart discards the row holding pointer capture.
    let old = gallery.props().clone();
    gallery.dispatch(if action == "undo" { "dismiss" } else { action }, value);
    if &old != gallery.props() {
        render_gallery(
            window,
            gallery.component(),
            gallery.props(),
            gallery.is_dark(),
        );
    }
}

pub fn render_gallery(window: &GalleryWindow, kind: &str, props: &Value, dark: bool) {
    use guyantools_ui_tokens::ThemeMode;
    apply_theme_global(
        UiTheme::get(window),
        if dark {
            ThemeMode::Dark
        } else {
            ThemeMode::Light
        },
    );
    UiTheme::get(window).set_reduced_motion(props["reducedMotion"] == true);
    if kind == "menu" {
        let props = props.clone();
        window.on_layout_menu(move |w, h| menu_panels(&props, w, h));
    } else if window.get_view().kind == "menu" {
        window.on_layout_menu(|_, _| Default::default());
    }
    window.set_view(component_view(kind, props));

    // The shared tree is prepared for every supported story, including manual
    // stories. The Slint branch itself is gated by `generated`, so switching
    // implementations does not require a second story-specific template.
    let render_kind = kind.to_owned();
    let render_props = props.clone();
    let weak = window.as_weak();
    window.on_layout_changed(move || {
        if let Some(window) = weak.upgrade() {
            tree::render(&window, &render_kind, &render_props);
        }
    });
    tree::render(window, kind, props);
}

pub use guyantools_ui_tokens::ThemeMode;

use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::{DesignSample, FixtureAction, FixtureInitialState};
use serde_json::{json, Map, Value};
use std::cell::RefCell;
use std::rc::Rc;

#[derive(Debug, Clone, Copy)]
pub struct ThemeTokens {
    pub background: slint::Color,
    pub surface: slint::Color,
    pub surface_muted: slint::Color,
    pub text: slint::Color,
    pub text_muted: slint::Color,
    pub primary: slint::Color,
    pub primary_action: slint::Color,
    pub primary_action_text: slint::Color,
    pub primary_action_hover: slint::Color,
    pub border: slint::Color,
    pub danger: slint::Color,
    pub danger_soft: slint::Color,
    pub overlay: slint::Color,
    pub spacing_md: f32,
    pub spacing_lg: f32,
    pub radius_md: f32,
    pub control_height_md: f32,
    pub font_size_md: f32,
    pub font_size_lg: f32,
    pub font_family: &'static str,
}

fn get_token(
    group: guyantools_ui_tokens::TokenGroup,
    mode: guyantools_ui_tokens::ThemeMode,
    name: &str,
) -> &'static str {
    guyantools_ui_tokens::token(group, mode, name).unwrap_or("")
}

fn parse_color(value: &str) -> slint::Color {
    let value = value.trim();
    if value == "transparent" {
        return slint::Color::default();
    }
    if let Some(short) = value
        .strip_prefix('#')
        .filter(|hex| matches!(hex.len(), 3 | 4) && hex.bytes().all(|n| n.is_ascii_hexdigit()))
    {
        let expanded: String = short.chars().flat_map(|digit| [digit, digit]).collect();
        return parse_color(&format!("#{expanded}"));
    }
    if let Some(hex) = value.strip_prefix('#') {
        if !hex.is_ascii() {
            return slint::Color::default();
        }
        let (hex, alpha) = match hex.len() {
            6 => (hex, 255),
            8 => (&hex[..6], u8::from_str_radix(&hex[6..], 16).unwrap_or(255)),
            _ => return slint::Color::from_argb_u8(255, 0, 0, 0),
        };
        return slint::Color::from_argb_u8(
            alpha,
            u8::from_str_radix(&hex[0..2], 16).unwrap_or(0),
            u8::from_str_radix(&hex[2..4], 16).unwrap_or(0),
            u8::from_str_radix(&hex[4..6], 16).unwrap_or(0),
        );
    }
    if let Some(body) = value
        .strip_prefix("rgba(")
        .and_then(|value| value.strip_suffix(')'))
    {
        let parts = body.split(',').map(str::trim).collect::<Vec<_>>();
        if parts.len() == 4 {
            let alpha = parts[3]
                .parse::<f32>()
                .ok()
                .map(|alpha| (alpha.clamp(0.0, 1.0) * 255.0).round() as u8)
                .unwrap_or(255);
            return slint::Color::from_argb_u8(
                alpha,
                parts[0].parse().unwrap_or(0),
                parts[1].parse().unwrap_or(0),
                parts[2].parse().unwrap_or(0),
            );
        }
    }
    slint::Color::from_argb_u8(255, 0, 0, 0)
}

fn parse_length(value: &str) -> f32 {
    value
        .strip_suffix("px")
        .or_else(|| value.strip_suffix("rem"))
        .and_then(|value| value.trim().parse::<f32>().ok())
        .map(|value| {
            if value != 0.0 && value < 4.0 {
                value * 16.0
            } else {
                value
            }
        })
        .unwrap_or(0.0)
}

pub fn theme_tokens(mode: guyantools_ui_tokens::ThemeMode) -> ThemeTokens {
    let theme = guyantools_ui_tokens::TokenGroup::Theme;
    let base = guyantools_ui_tokens::TokenGroup::Base;
    ThemeTokens {
        background: parse_color(get_token(theme, mode, "color-background")),
        surface: parse_color(get_token(theme, mode, "color-surface")),
        surface_muted: parse_color(get_token(theme, mode, "color-surface-muted")),
        text: parse_color(get_token(theme, mode, "color-text")),
        text_muted: parse_color(get_token(theme, mode, "color-text-muted")),
        primary: parse_color(get_token(theme, mode, "color-primary")),
        primary_action: parse_color(get_token(theme, mode, "color-primary-action")),
        primary_action_text: parse_color(get_token(theme, mode, "color-primary-action-text")),
        primary_action_hover: parse_color(get_token(theme, mode, "color-primary-action-hover")),
        border: parse_color(get_token(theme, mode, "color-border")),
        danger: parse_color(get_token(theme, mode, "color-danger")),
        danger_soft: parse_color(get_token(theme, mode, "color-danger-soft")),
        overlay: parse_color(get_token(theme, mode, "color-overlay")),
        spacing_md: parse_length(get_token(base, mode, "space-md")),
        spacing_lg: parse_length(get_token(base, mode, "space-lg")),
        radius_md: parse_length(get_token(base, mode, "radius-md")),
        control_height_md: parse_length(get_token(base, mode, "control-height-md")),
        font_size_md: parse_length(get_token(base, mode, "font-size-md")),
        font_size_lg: parse_length(get_token(base, mode, "font-size-lg")),
        font_family: get_token(base, mode, "font-family"),
    }
}

/// Slint generates a distinct UiTheme type in each application. Pass the
/// importing window's global, e.g. apply_ui_theme!(window.global::<UiTheme>(), mode).
#[macro_export]
macro_rules! apply_ui_theme {
    // Configure the two endpoints once. A NativeThemeTransition in each window
    // can then follow the app's mode without replacing any live color bindings.
    ($global:expr, animated $palette:ident) => {{
        let theme = $global;
        let palette = |tokens: &$crate::ThemeTokens| $palette {
            background: tokens.background,
            surface: tokens.surface,
            surface_muted: tokens.surface_muted,
            text: tokens.text,
            text_muted: tokens.text_muted,
            primary: tokens.primary,
            primary_action: tokens.primary_action,
            primary_action_text: tokens.primary_action_text,
            primary_action_hover: tokens.primary_action_hover,
            border: tokens.border,
            danger: tokens.danger,
            danger_soft: tokens.danger_soft,
            overlay: tokens.overlay,
        };
        let light = $crate::theme_tokens($crate::ThemeMode::Light);
        theme.set_light_palette(palette(&light));
        theme.set_dark_palette(palette(&$crate::theme_tokens($crate::ThemeMode::Dark)));
        $crate::apply_ui_theme!(@metrics theme, light);
    }};
    ($global:expr, $mode:expr) => {{
        let mode = $mode;
        $crate::apply_ui_theme!($global, mode, $crate::theme_tokens(mode));
    }};
    ($global:expr, $mode:expr, $tokens:expr) => {{
        let theme = $global;
        let mode = $mode;
        let tokens = $tokens;
        theme.set_dark(mode == $crate::ThemeMode::Dark);
        theme.set_primary_action_text(tokens.primary_action_text);
        theme.set_background(tokens.background);
        theme.set_surface(tokens.surface);
        theme.set_surface_muted(tokens.surface_muted);
        theme.set_text(tokens.text);
        theme.set_text_muted(tokens.text_muted);
        theme.set_primary(tokens.primary);
        theme.set_primary_action(tokens.primary_action);
        theme.set_primary_action_hover(tokens.primary_action_hover);
        theme.set_border(tokens.border);
        theme.set_danger(tokens.danger);
        $crate::apply_ui_theme!(@metrics theme, tokens);
    }};
    (@metrics $theme:ident, $tokens:ident) => {{
        $theme.set_space_md($tokens.spacing_md);
        $theme.set_space_lg($tokens.spacing_lg);
        $theme.set_radius_md($tokens.radius_md);
        $theme.set_control_height_md($tokens.control_height_md);
        $theme.set_font_size_md($tokens.font_size_md);
        $theme.set_font_size_lg($tokens.font_size_lg);
        $theme.set_font_family(
            $tokens
                .font_family
                .split(',')
                .next()
                .unwrap_or("Inter")
                .trim()
                .into(),
        );
    }};
}

fn apply_theme_global(theme: UiTheme, mode: ThemeMode) {
    use guyantools_ui_tokens::TokenGroup::{Base, Theme};
    let color = |name| parse_color(get_token(Theme, mode, name));
    let length = |name| parse_length(get_token(Base, mode, name));
    theme.set_overlay(color("color-overlay"));
    theme.set_danger_soft(color("color-danger-soft"));
    theme.set_space_xs(length("space-xs"));
    theme.set_space_sm(length("space-sm"));
    theme.set_space_xl(length("space-xl"));
    theme.set_radius_sm(length("radius-sm"));
    theme.set_radius_lg(length("radius-lg"));
    theme.set_control_height_sm(length("control-height-sm"));
    theme.set_control_height_lg(length("control-height-lg"));
    theme.set_font_size_sm(length("font-size-sm"));
    apply_ui_theme!(theme, mode);
}

pub fn apply_theme(window: &KitPreview, mode: guyantools_ui_tokens::ThemeMode) {
    apply_theme_global(UiTheme::get(window), mode);
}

fn bool_prop(props: &Value, name: &str, default: bool) -> bool {
    props.get(name).and_then(Value::as_bool).unwrap_or(default)
}

fn string_prop(props: &Value, name: &str, default: &str) -> slint::SharedString {
    props
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or(default)
        .into()
}

fn model_prop(props: &Value, name: &str) -> slint::ModelRc<slint::SharedString> {
    let values: Vec<slint::SharedString> = props
        .get(name)
        .and_then(Value::as_array)
        .map(|values| {
            values
                .iter()
                .filter_map(Value::as_str)
                .map(slint::SharedString::from)
                .collect()
        })
        .unwrap_or_else(|| vec!["General".into(), "Advanced".into()]);
    slint::ModelRc::new(slint::VecModel::from(values))
}

fn component_focus(component: &str) -> Vec<String> {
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

fn component_accessibility(component: &str) -> Vec<String> {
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

fn bind_fixture_menu(window: &KitFixtureWindow, props: Rc<RefCell<Value>>) {
    let layout = Rc::clone(&props);
    window.on_layout_menu(move |w, h| menu_panels(&layout.borrow(), w, h));
    let weak = window.as_weak();
    window.on_menu_action(move |action, text| {
        let Some(window) = weak.upgrade() else { return };
        if window.get_view().disabled {
            return;
        }
        let value = event_value("menu", &action, &text);
        let events =
            guyantools_native_ui_contract::menu::apply(&mut props.borrow_mut(), &action, value);
        // Navigation can change the open path without emitting any public events.
        let view = component_view("menu", &props.borrow());
        if view.open != window.get_view().open {
            window.set_state(if view.open { "open" } else { "closed" }.into());
            window.set_open(view.open);
        }
        window.set_view(view);
        for (name, _) in events {
            window.invoke_fixture_event(name.into());
        }
    });
}

pub struct SlintKitAdapter {
    component: String,
    case: String,
    state: String,
    theme_mode: guyantools_ui_tokens::ThemeMode,
    props: Rc<RefCell<Value>>,
    events: Rc<RefCell<Vec<String>>>,
    window: Option<KitFixtureWindow>,
}

impl Default for SlintKitAdapter {
    fn default() -> Self {
        Self::for_component("button")
    }
}

impl SlintKitAdapter {
    pub fn for_component(component: &str) -> Self {
        Self {
            component: component.to_owned(),
            case: String::new(),
            state: String::new(),
            theme_mode: guyantools_ui_tokens::ThemeMode::Light,
            props: Rc::new(RefCell::new(json!({}))),
            events: Rc::new(RefCell::new(Vec::new())),
            window: None,
        }
    }

    pub fn with_theme(component: &str, theme_mode: guyantools_ui_tokens::ThemeMode) -> Self {
        let mut adapter = Self::for_component(component);
        adapter.theme_mode = theme_mode;
        adapter
    }

    pub fn set_theme_mode(&mut self, theme_mode: guyantools_ui_tokens::ThemeMode) {
        self.theme_mode = theme_mode;
    }

    pub fn run_design_sample(
        &mut self,
        component: &str,
        sample: &DesignSample,
    ) -> Result<FixtureResult, String> {
        self.component = component.to_owned();
        self.case = sample.name.clone();
        self.theme_mode = if sample.theme == "dark" {
            guyantools_ui_tokens::ThemeMode::Dark
        } else {
            guyantools_ui_tokens::ThemeMode::Light
        };
        self.mount(&FixtureInitialState {
            state: sample.visual_state.clone(),
            props: serde_json::json!({}),
        })?;
        let mut result = self.snapshot_semantics()?;
        result.accessibility = self.snapshot_accessibility()?;
        result.screenshot = self.capture_screenshot()?;
        Ok(result)
    }

    fn sync_window(&self) {
        if let Some(window) = self.window.as_ref() {
            let props = self.props.borrow();
            UiTheme::get(window).set_reduced_motion(props["reducedMotion"] == true);
            let mut view = component_view(&self.component, &props);
            view.focused |= self.state == "focused" || window.get_focused();
            view.disabled |= self.state == "disabled";
            if self.component != "menu" {
                view.open |= self.state == "open";
            }
            view.checked |= matches!(self.state.as_str(), "checked" | "on");
            window.set_view(view);
            window.set_component(self.component.clone().into());
            window.set_state(self.state.clone().into());
            window.set_value(string_prop(&props, "value", ""));
            window.set_selected(string_prop(
                &props,
                "value",
                props
                    .get("options")
                    .and_then(Value::as_array)
                    .and_then(|options| options.first())
                    .and_then(Value::as_str)
                    .unwrap_or(""),
            ));
            window.set_checked(bool_prop(&props, "checked", false));
            window.set_disabled(bool_prop(&props, "disabled", false));
            window.set_open(bool_prop(&props, "open", self.state == "open"));

            window.set_next_value(string_prop(
                &props,
                "nextValue",
                if self.component == "tabs" {
                    "Advanced"
                } else {
                    "fixture"
                },
            ));
            window.set_label(string_prop(&props, "label", ""));
            window.set_hint(string_prop(&props, "hint", ""));
            window.set_placeholder(string_prop(&props, "placeholder", ""));
            window.set_aria_label(string_prop(&props, "ariaLabel", ""));
            window.set_options(model_prop(&props, "options"));
            window.window().request_redraw();
        }
    }
}

impl NativeKitAdapter for SlintKitAdapter {
    type Error = String;

    fn availability(&self) -> KitAvailability {
        KitAvailability::Available
    }

    fn mount(&mut self, initial: &FixtureInitialState) -> Result<(), Self::Error> {
        ensure_software_platform();
        self.state = initial.state.clone();
        let mut props = Value::Object(initial.props.as_object().cloned().unwrap_or_default());
        if self.component == "menu"
            && self.state == "open"
            && props["open"].is_null()
            && props["visible"].is_null()
        {
            props["open"] = true.into();
        }
        self.props = Rc::new(RefCell::new(props));
        self.events.borrow_mut().clear();
        let window = KitFixtureWindow::new().map_err(|error| error.to_string())?;
        apply_theme_global(UiTheme::get(&window), self.theme_mode);
        let events = Rc::clone(&self.events);
        window.on_fixture_event(move |event| events.borrow_mut().push(event.to_string()));
        window.set_component(self.component.clone().into());
        if self.component == "menu" {
            bind_fixture_menu(&window, Rc::clone(&self.props));
        }
        self.window = Some(window);
        self.sync_window();
        Ok(())
    }

    fn apply_action(&mut self, action: &FixtureAction) -> Result<(), Self::Error> {
        let window = self
            .window
            .as_ref()
            .ok_or_else(|| "component is not mounted".to_owned())?;
        window.invoke_apply_action(action.action_type.clone().into());
        self.state = window.get_state().to_string();
        match self.component.as_str() {
            "checkbox" | "switch" => {
                self.props.borrow_mut()["checked"] = json!(window.get_checked())
            }
            "input" => self.props.borrow_mut()["value"] = json!(window.get_value().to_string()),
            "tabs" | "select" => {
                self.props.borrow_mut()["value"] = json!(window.get_selected().to_string())
            }
            "dialog" => self.props.borrow_mut()["open"] = json!(window.get_open()),
            _ => {}
        }
        window.set_focused(action.action_type == "focus");
        self.sync_window();
        Ok(())
    }

    fn snapshot_semantics(&self) -> Result<FixtureResult, Self::Error> {
        let mut state = Map::new();
        let current = self
            .window
            .as_ref()
            .map(|window| window.get_state().to_string())
            .unwrap_or_else(|| self.state.clone());
        state.insert("state".into(), Value::String(current));
        state.insert("props".into(), self.props.borrow().clone());
        Ok(FixtureResult {
            component: self.component.clone(),
            case: self.case.clone(),
            events: self.events.borrow().clone(),
            focus: component_focus(&self.component),
            accessibility: component_accessibility(&self.component),
            final_state: Value::Object(state),
            screenshot: None,
        })
    }

    fn snapshot_accessibility(&self) -> Result<Vec<String>, Self::Error> {
        Ok(component_accessibility(&self.component))
    }

    fn capture_screenshot(&self) -> Result<Option<String>, Self::Error> {
        if let Some(window) = self.window.as_ref() {
            window.window().request_redraw();
        }
        let mut pixels = vec![RgbPixel::default(); 420 * 260];
        let rendered = SOFTWARE_WINDOW.with(|window| {
            window.draw_if_needed(|renderer| {
                renderer.render(&mut pixels, 420);
            })
        });
        if !rendered {
            return Ok(None);
        }
        let theme = match self.theme_mode {
            guyantools_ui_tokens::ThemeMode::Light => "light",
            guyantools_ui_tokens::ThemeMode::Dark => "dark",
        };
        let path = std::env::temp_dir().join(format!(
            "guyantools-slint-{}-{theme}-{}-{:?}.ppm",
            self.component,
            std::process::id(),
            std::thread::current().id()
        ));
        write_ppm(&path, &pixels, 420, 260)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }
}

#[derive(Clone, Copy, Default)]
struct RgbPixel {
    red: u8,
    green: u8,
    blue: u8,
}

impl slint::platform::software_renderer::TargetPixel for RgbPixel {
    fn blend(&mut self, color: slint::platform::software_renderer::PremultipliedRgbaColor) {
        let inverse = (255 - color.alpha) as u16;
        self.red = (self.red as u16 * inverse / 255 + color.red as u16).min(255) as u8;
        self.green = (self.green as u16 * inverse / 255 + color.green as u16).min(255) as u8;
        self.blue = (self.blue as u16 * inverse / 255 + color.blue as u16).min(255) as u8;
    }

    fn from_rgb(red: u8, green: u8, blue: u8) -> Self {
        Self { red, green, blue }
    }
}

fn write_ppm(
    path: &std::path::Path,
    pixels: &[RgbPixel],
    width: usize,
    height: usize,
) -> Result<(), String> {
    let mut bytes = format!("P6\n{width} {height}\n255\n").into_bytes();
    bytes.extend(
        pixels
            .iter()
            .flat_map(|pixel| [pixel.red, pixel.green, pixel.blue]),
    );
    std::fs::write(path, bytes).map_err(|error| error.to_string())
}

thread_local! {
    static SOFTWARE_WINDOW: Rc<slint::platform::software_renderer::MinimalSoftwareWindow> =
        slint::platform::software_renderer::MinimalSoftwareWindow::new(
            slint::platform::software_renderer::RepaintBufferType::NewBuffer,
        );
}

struct FixturePlatform;

impl slint::platform::Platform for FixturePlatform {
    #[cfg(test)]
    fn duration_since_start(&self) -> std::time::Duration {
        interaction_tests::CLOCK.with(|clock| std::time::Duration::from_millis(clock.get()))
    }
    fn create_window_adapter(
        &self,
    ) -> Result<Rc<dyn slint::platform::WindowAdapter>, slint::PlatformError> {
        SOFTWARE_WINDOW.with(|window| {
            let adapter: Rc<dyn slint::platform::WindowAdapter> = window.clone();
            Ok(adapter)
        })
    }
}

fn ensure_software_platform() {
    let _ = slint::platform::set_platform(Box::new(FixturePlatform));
    SOFTWARE_WINDOW.with(|window| window.set_size(slint::PhysicalSize::new(420, 260)));
}

#[cfg(test)]
mod interaction_tests;
