use gpui::Rgba;
use guyantools_ui_tokens::{ThemeMode, TokenGroup};
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GpuiTheme {
    pub background: u32,
    pub surface: u32,
    pub surface_muted: u32,
    pub text: u32,
    pub border: u32,
    pub muted: u32,
    pub danger: u32,
    pub action_text: u32,
    pub overlay: Rgba,
    pub primary: u32,
    pub primary_action: u32,
    pub primary_action_hover: u32,
    pub control_height_md: f32,
    pub space_md: f32,
}

pub(crate) fn mix(a: u32, b: u32, weight: f32) -> u32 {
    let channel = |shift: u32| {
        (((a >> shift) & 255) as f32 * (1. - weight) + ((b >> shift) & 255) as f32 * weight).round()
            as u32
    };
    (channel(16) << 16) | (channel(8) << 8) | channel(0)
}
fn alpha(mode: ThemeMode, name: &str) -> f32 {
    guyantools_ui_tokens::token(TokenGroup::Theme, mode, name)
        .and_then(|v| v.strip_suffix(")"))
        .and_then(|v| v.rsplit_once(","))
        .and_then(|(_, v)| v.trim().parse().ok())
        .unwrap_or(1.)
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

pub(crate) fn token_px(name: &str, fallback: f32) -> f32 {
    guyantools_ui_tokens::token(TokenGroup::Base, ThemeMode::Light, name)
        .and_then(|value| value.strip_suffix("px"))
        .and_then(|value| value.parse::<f32>().ok())
        .unwrap_or(fallback)
}

pub fn theme_tokens(mode: ThemeMode) -> GpuiTheme {
    let surface = token_rgb(mode, "color-surface", 0xffffff);
    let tint = |name: &str| mix(surface, token_rgb(mode, name, 0x1e465a), alpha(mode, name));
    let mut overlay = gpui::rgb(token_rgb(mode, "color-overlay", 0));
    overlay.a = alpha(mode, "color-overlay");
    GpuiTheme {
        muted: tint("color-text-muted"),
        danger: tint("color-danger"),
        action_text: tint("color-primary-action-text"),
        overlay,
        background: token_rgb(mode, "color-background", 0xf7fbff),
        surface: token_rgb(mode, "color-surface", 0xffffff),
        surface_muted: token_rgb(mode, "color-surface-muted", 0xf7fafe),
        text: tint("color-text"),
        border: tint("color-border"),
        primary: token_rgb(mode, "color-primary", 0x5c9ded),
        primary_action: token_rgb(mode, "color-primary-action", 0x66ccff),
        primary_action_hover: token_rgb(mode, "color-primary-action-hover", 0x8ad9ff),
        control_height_md: token_px("control-height-md", 36.0),
        space_md: token_px("space-md", 12.0),
    }
}
