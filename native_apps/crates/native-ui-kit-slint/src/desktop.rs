//! Optional first-party desktop appearance. Only applications opting into
//! this feature depend on the main window stylesheet and the Winit backend.
use crate::{ThemeMode, ThemeTokens};
use slint::Color;

mod colors {
    include!(concat!(env!("OUT_DIR"), "/desktop_colors.rs"));
}

pub struct DesktopTheme {
    pub tokens: ThemeTokens,
    pub secondary: Color,
    pub secondary_hover: Color,
    pub secondary_ink: Color,
}

fn rgb(value: u32) -> Color {
    Color::from_rgb_u8((value >> 16) as u8, (value >> 8) as u8, value as u8)
}

pub fn theme(mode: ThemeMode) -> DesktopTheme {
    use colors::*;
    let dark = mode == ThemeMode::Dark;
    let i = usize::from(dark);
    DesktopTheme {
        tokens: ThemeTokens {
            background: rgb(PAGE[i]),
            surface: rgb(SURFACE[i]),
            surface_muted: rgb(MUTED[i]),
            text: rgb(INK[i]),
            text_muted: rgb(INK[i]).with_alpha(if dark { 0.76 } else { 0.78 }),
            border: rgb(INK[i]).with_alpha(0.12),
            primary: rgb(ACCENT[i]),
            primary_action: rgb(ACTION[i]),
            primary_action_text: rgb(ACTION_INK[i]),
            primary_action_hover: rgb(ACTION_HOVER[i]),
            danger: rgb(DANGER[i]),
            ..crate::theme_tokens(mode)
        },
        secondary: rgb(SECONDARY[i]),
        secondary_hover: rgb(SECONDARY_HOVER[i]),
        secondary_ink: rgb(if dark { INK[i] } else { SECONDARY_INK[i] }),
    }
}

/// Card refreshes only need these three RGB values, without parsing all
/// type and spacing tokens again for every filesystem or thumbnail update.
pub fn card_colors(dark: bool) -> (u32, u32, u32) {
    use colors::*;
    let i = usize::from(dark);
    (PAGE[i], INK[i], if dark { ACTION[i] } else { ACCENT[i] })
}

#[cfg(windows)]
/// System acrylic belongs to Winit top-level windows only. Layered desktop
/// cards retain per-pixel alpha and their existing pass-through hit masks.
pub fn window_material(window: &slint::Window, dark: bool, acrylic: bool) -> Option<bool> {
    use slint::winit_030::{
        winit::{
            raw_window_handle::{HasWindowHandle, RawWindowHandle},
            window::Theme,
        },
        WinitWindowAccessor,
    };
    use std::mem::size_of;
    use windows_sys::Win32::{
        Graphics::Dwm::{
            DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMSBT_NONE,
            DWMSBT_TRANSIENTWINDOW, DWMWA_SYSTEMBACKDROP_TYPE, DWMWA_USE_IMMERSIVE_DARK_MODE,
        },
        UI::Controls::MARGINS,
    };
    let hwnd = window.with_winit_window(|w| {
        let RawWindowHandle::Win32(handle) = w.window_handle().ok()?.as_raw() else {
            return None;
        };
        w.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));
        Some(handle.hwnd.get() as windows_sys::Win32::Foundation::HWND)
    })??;
    let attribute = |key: u32, value: i32| unsafe {
        DwmSetWindowAttribute(
            hwnd,
            key,
            std::ptr::from_ref(&value).cast(),
            size_of::<i32>() as u32,
        ) >= 0
    };
    let frame = |inset| unsafe {
        DwmExtendFrameIntoClientArea(
            hwnd,
            &MARGINS {
                cxLeftWidth: inset,
                cxRightWidth: inset,
                cyTopHeight: inset,
                cyBottomHeight: inset,
            },
        ) >= 0
    };
    attribute(DWMWA_USE_IMMERSIVE_DARK_MODE as u32, i32::from(dark));
    if acrylic && attribute(DWMWA_SYSTEMBACKDROP_TYPE as u32, DWMSBT_TRANSIENTWINDOW) && frame(-1) {
        return Some(true);
    }
    attribute(DWMWA_SYSTEMBACKDROP_TYPE as u32, DWMSBT_NONE);
    frame(0);
    Some(false)
}

#[cfg(not(windows))]
pub fn window_material(_: &slint::Window, _: bool, _: bool) -> Option<bool> {
    Some(false)
}
