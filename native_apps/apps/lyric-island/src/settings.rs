use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const HOTKEY: &str = "Ctrl+Alt+L";
pub const SETTINGS_KEY: &str = "island.settings.v1";
pub const DELAY_LIMIT: u32 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub enabled: bool,
    pub docked: bool,
    pub monitor: String,
    pub anchor: Option<Point>,
    pub online: bool,
    pub two_lines: bool,
    pub hide_translation: bool,
    pub info_only: bool,
    pub bold: bool,
    pub font: String,
    pub karaoke: bool,
    pub glow: bool,
    pub auto_hide: bool,
    pub hide_fullscreen: bool,
    pub hide_fullscreen_lyrics: bool,
    pub shortcut: bool,
    pub opacity: i32,
    pub background_opacity: i32,
    pub scale: i32,
    pub corner_radius: i32,
    pub animation_mode: i32,
    pub foreground: u32,
    pub highlight: u32,
    pub background: u32,
    pub left: i32,
    pub right: i32,
    pub default_delay: u32,
    pub delays: BTreeMap<String, u32>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: true,
            docked: true,
            monitor: String::new(),
            anchor: None,
            online: true,
            two_lines: false,
            hide_translation: false,
            info_only: false,
            bold: false,
            font: String::new(),
            karaoke: true,
            glow: true,
            auto_hide: true,
            hide_fullscreen: false,
            hide_fullscreen_lyrics: true,
            shortcut: false,
            opacity: 100,
            background_opacity: 20,
            scale: 100,
            corner_radius: 100,
            animation_mode: 0,
            foreground: 0xffffff,
            highlight: 0x9eeaff,
            background: 0x000000,
            left: 0,
            right: 1,
            default_delay: 0,
            delays: BTreeMap::new(),
        }
    }
}

impl Settings {
    pub fn sanitize(&mut self) {
        self.scale = self.scale.clamp(60, 180);
        self.opacity = self.opacity.clamp(10, 100);
        self.background_opacity = self.background_opacity.clamp(0, 100);
        self.corner_radius = self.corner_radius.clamp(0, 100);
        self.animation_mode = self.animation_mode.clamp(0, 2);
        self.default_delay = self.default_delay.min(DELAY_LIMIT);
        self.delays.retain(|id, delay| {
            *delay = (*delay).min(DELAY_LIMIT);
            !id.is_empty() && id.len() <= 1024
        });
        self.left = self.left.clamp(0, 3);
        self.right = self.right.clamp(0, 3);
        self.foreground &= 0xffffff;
        self.highlight &= 0xffffff;
        self.background &= 0xffffff;
        if self.font.len() > 160 || self.font.contains('\0') {
            self.font.clear()
        }
    }

    pub fn delay(&self, current: &str) -> u32 {
        self.delays
            .get(current)
            .copied()
            .unwrap_or(self.default_delay)
    }

    pub fn preset(&self) -> i32 {
        match (self.left, self.right) {
            (0, 1) => 0,
            (1, 0) => 1,
            (3, 3) => 2,
            _ => 3,
        }
    }

    pub fn update(&mut self, key: &str, value: i32) {
        let flag = value != 0;
        match key {
            "enabled" => self.enabled = flag,
            "docked" => self.docked = flag,
            "online" => self.online = flag,
            "two-lines" => self.two_lines = flag,
            "hide-translation" => self.hide_translation = flag,
            "info-only" => self.info_only = flag,
            "bold" => self.bold = flag,
            "font-reset" => self.font.clear(),
            "karaoke" => self.karaoke = flag,
            "glow" => self.glow = flag,
            "auto-hide" => self.auto_hide = flag,
            "fullscreen" => self.hide_fullscreen = flag,
            "fullscreen-lyrics" => self.hide_fullscreen_lyrics = flag,
            "opacity" => self.opacity = value,
            "background-opacity" => self.background_opacity = value,
            "scale" => self.scale = value,
            "corner-radius" => self.corner_radius = value,
            "animation-mode" => self.animation_mode = value,
            "default-delay" => self.default_delay = value.max(0) as u32,
            "preset" => {
                (self.left, self.right) = match value {
                    0 => (0, 1),
                    1 => (1, 0),
                    2 => (3, 3),
                    _ => (self.left, self.right),
                }
            }
            "left" => self.left = value,
            "right" => self.right = value,
            "reset-colors" => {
                let defaults = Self::default();
                self.foreground = defaults.foreground;
                self.highlight = defaults.highlight;
                self.background = defaults.background;
            }
            _ => return,
        }
        self.sanitize();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_follow_reference_and_device_override_can_be_zero() {
        let mut s: Settings = serde_json::from_str(r#"{"scale":999,"backgroundOpacity":-40,"defaultDelay":300,"delays":{"a":0,"b":11000}}"#).unwrap();
        s.sanitize();
        assert!(s.docked && s.auto_hide && s.karaoke && s.hide_fullscreen_lyrics);
        assert!(!s.two_lines && !s.hide_fullscreen && !s.shortcut);
        assert_eq!((s.scale, s.background_opacity), (180, 0));
        assert_eq!(s.delay("a"), 0);
        assert_eq!(s.delay("b"), DELAY_LIMIT);
        assert_eq!(s.delay("c"), 300);
        s.delays.remove("a");
        assert_eq!(s.delay("a"), 300);
        s.update("preset", 2);
        assert_eq!(s.preset(), 2);
        s.update("left", 1);
        assert_eq!(s.preset(), 3);
        let copy: Settings = serde_json::from_slice(&serde_json::to_vec(&s).unwrap()).unwrap();
        assert_eq!(s, copy);
    }

    #[test]
    fn animation_and_corner_radius_round_trip_and_sanitize() {
        let mut s = Settings::default();
        s.update("corner-radius", -4);
        s.update("animation-mode", 99);
        assert_eq!(s.corner_radius, 0);
        assert_eq!(s.animation_mode, 2);
        s.update("corner-radius", 37);
        s.update("animation-mode", 1);
        let copy: Settings = serde_json::from_slice(&serde_json::to_vec(&s).unwrap()).unwrap();
        assert_eq!(copy.corner_radius, 37);
        assert_eq!(copy.animation_mode, 1);
    }
}
