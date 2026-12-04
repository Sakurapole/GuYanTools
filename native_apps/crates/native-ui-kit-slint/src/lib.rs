slint::include_modules!();

use guyantools_native_ui_contract::adapter::{FixtureResult, KitAvailability, NativeKitAdapter};
use guyantools_native_ui_contract::fixture_runner::{run_fixture_case, ContractFixtureAdapter};
use guyantools_native_ui_contract::{FixtureAction, FixtureInitialState};

#[derive(Debug, Default)]
pub struct SlintKitAdapter {
    session: ContractFixtureAdapter,
}

impl SlintKitAdapter {
    pub fn run_fixture_case(
        &mut self,
        component: &str,
        case: &guyantools_native_ui_contract::FixtureCase,
        actions: &[FixtureAction],
    ) -> Result<FixtureResult, String> {
        self.session.component = component.to_owned();
        run_fixture_case(&mut self.session, component, case, actions)
    }
}

impl NativeKitAdapter for SlintKitAdapter {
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

pub fn theme_surface(mode: guyantools_ui_tokens::ThemeMode) -> &'static str {
    guyantools_ui_tokens::token(
        guyantools_ui_tokens::TokenGroup::Theme,
        mode,
        "color-surface",
    )
    .unwrap_or("#ffffff")
}

fn parse_hex_color(value: &str) -> slint::Color {
    let value = value.trim_start_matches('#');
    let red = u8::from_str_radix(&value[0..2], 16).unwrap_or(0);
    let green = u8::from_str_radix(&value[2..4], 16).unwrap_or(0);
    let blue = u8::from_str_radix(&value[4..6], 16).unwrap_or(0);
    slint::Color::from_argb_u8(255, red, green, blue)
}

pub fn apply_theme(window: &KitPreview, mode: guyantools_ui_tokens::ThemeMode) {
    let theme = UiTheme::get(window);
    theme.set_surface(parse_hex_color(
        guyantools_ui_tokens::token(
            guyantools_ui_tokens::TokenGroup::Theme,
            mode,
            "color-surface",
        )
        .unwrap_or("#ffffff"),
    ));
    theme.set_surface_muted(parse_hex_color(
        guyantools_ui_tokens::token(
            guyantools_ui_tokens::TokenGroup::Theme,
            mode,
            "color-surface-muted",
        )
        .unwrap_or("#f7fafe"),
    ));
    theme.set_primary_action(parse_hex_color(
        guyantools_ui_tokens::token(
            guyantools_ui_tokens::TokenGroup::Theme,
            mode,
            "color-primary-action",
        )
        .unwrap_or("#66ccff"),
    ));
    theme.set_text(parse_hex_color(
        guyantools_ui_tokens::token(
            guyantools_ui_tokens::TokenGroup::Theme,
            mode,
            "color-primary-action-text",
        )
        .unwrap_or("#1e465a"),
    ));
    theme.set_border(parse_hex_color(
        guyantools_ui_tokens::token(
            guyantools_ui_tokens::TokenGroup::Theme,
            mode,
            "color-border",
        )
        .unwrap_or("#d8e2ea"),
    ));
}
