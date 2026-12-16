use crate::GpuiTheme;
use gpui::{div, prelude::*, px, rgb, Div, ElementId, FontWeight, Hsla, Stateful, Window};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ButtonStyle {
    Primary,
    Secondary,
    Quiet,
}

impl GpuiTheme {
    pub fn muted(self) -> Hsla {
        Hsla::from(rgb(self.text)).opacity(0.65)
    }
    pub fn divider(self) -> Hsla {
        Hsla::from(rgb(self.border)).opacity(0.12)
    }
    pub fn tint(self, alpha: f32) -> Hsla {
        Hsla::from(rgb(self.primary)).opacity(alpha)
    }

    /// A composable control. Callers supply content and bind their own on_click listener.
    pub fn button(self, id: impl Into<ElementId>, style: ButtonStyle) -> Stateful<Div> {
        let base = div()
            .id(id)
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .h(px(self.control_height_md))
            .px(px(self.space_md))
            .gap_2()
            .rounded(px(8.))
            .text_size(px(13.))
            .font_weight(FontWeight::MEDIUM)
            .cursor_pointer();
        match style {
            ButtonStyle::Primary => base
                .bg(rgb(self.primary_action))
                .text_color(rgb(0x1e465a))
                .hover(move |s| s.bg(rgb(self.primary_action_hover)))
                .active(move |s| s.bg(rgb(self.primary))),
            _ => base
                .text_color(rgb(self.text))
                .when(style == ButtonStyle::Secondary, |s| {
                    s.border_1()
                        .border_color(self.divider())
                        .bg(rgb(self.surface))
                })
                .hover(move |s| s.bg(self.tint(0.12)))
                .active(move |s| s.bg(self.tint(0.22))),
        }
    }

    pub fn list_item(self, id: impl Into<ElementId>, selected: bool) -> Stateful<Div> {
        div()
            .id(id)
            .flex()
            .items_center()
            .flex_none()
            .gap_2()
            .px(px(self.space_md))
            .h(px(40.))
            .rounded(px(8.))
            .cursor_pointer()
            .text_color(rgb(self.text))
            .when(selected, |s| {
                s.bg(self.tint(0.16)).font_weight(FontWeight::SEMIBOLD)
            })
            .when(!selected, |s| s.hover(move |s| s.bg(self.tint(0.08))))
    }

    pub fn panel(self) -> Div {
        div()
            .flex()
            .flex_col()
            .min_h_0()
            .min_w_0()
            .bg(rgb(self.surface))
            .text_color(rgb(self.text))
    }
}

/// GPUI's App::hide is a no-op on Windows. Keep the view alive across hide/show.
pub fn set_window_visible(window: &Window, visible: bool) {
    #[cfg(windows)]
    {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindowAsync, SW_HIDE, SW_SHOW};
        if let Ok(handle) = HasWindowHandle::window_handle(window) {
            if let RawWindowHandle::Win32(win) = handle.as_raw() {
                // SAFETY: the handle belongs to this live window. Post to avoid re-entering GPUI.
                unsafe {
                    ShowWindowAsync(win.hwnd.get() as _, if visible { SW_SHOW } else { SW_HIDE });
                }
            }
        }
    }
    #[cfg(not(windows))]
    if !visible {
        window.minimize_window();
    }
    if visible {
        window.activate_window();
    }
}
