use super::*;

pub(super) fn color(text: &str) -> Option<u32> {
    let raw = text.trim().strip_prefix("#")?;
    if !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    match raw.len() {
        3 => {
            let v = u32::from_str_radix(raw, 16).ok()?;
            Some((((v >> 8) << 16) | (((v >> 4) & 15) << 8) | (v & 15)) * 17)
        }
        6 => u32::from_str_radix(raw, 16).ok(),
        _ => None,
    }
}

#[cfg(windows)]
fn swap_rgb(value: u32) -> u32 {
    (value & 0xff00) | ((value & 255) << 16) | ((value >> 16) & 255)
}

#[cfg(all(windows, not(test)))]
fn windows_color(owner: isize, initial: u32, mut custom: [u32; 16]) -> Option<String> {
    use windows_sys::Win32::UI::Controls::Dialogs::{
        ChooseColorW, CC_FULLOPEN, CC_RGBINIT, CHOOSECOLORW,
    };
    let mut picker = CHOOSECOLORW {
        lStructSize: std::mem::size_of::<CHOOSECOLORW>() as u32,
        hwndOwner: owner as *mut _,
        lpCustColors: custom.as_mut_ptr(),
        rgbResult: swap_rgb(initial),
        Flags: CC_RGBINIT | CC_FULLOPEN,
        ..Default::default()
    };
    // SAFETY: the dialog owns no borrowed data after this call. Its 16 custom colors stay live throughout.
    if unsafe { ChooseColorW(&mut picker) } == 0 {
        return None;
    }
    Some(format!("#{:06x}", swap_rgb(picker.rgbResult)))
}

#[cfg(all(windows, not(test)))]
fn sample_at(w: &Window, point: Point<Pixels>) -> Option<u32> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows_sys::Win32::{
        Foundation::POINT,
        Graphics::Gdi::{ClientToScreen, GetDC, GetPixel, ReleaseDC},
    };
    let handle = HasWindowHandle::window_handle(w).ok()?;
    let RawWindowHandle::Win32(handle) = handle.as_raw() else {
        return None;
    };
    let to_pixel = |v: Pixels| (f32::from(v) * w.scale_factor()).round() as i32;
    let mut p = POINT {
        x: to_pixel(point.x),
        y: to_pixel(point.y),
    };
    // SAFETY: read one pixel at release and return the display DC on the same thread.
    unsafe {
        if ClientToScreen(handle.hwnd.get() as *mut _, &mut p) == 0 {
            return None;
        }
        let display = std::ptr::null_mut();
        let dc = GetDC(display);
        if dc.is_null() {
            return None;
        }
        let value = GetPixel(dc, p.x, p.y);
        ReleaseDC(display, dc);
        (value != u32::MAX).then(|| swap_rgb(value))
    }
}
impl NativeComponent {
    #[cfg(windows)]
    fn eyedropper(&self, cx: &Cx) -> impl IntoElement {
        let t = self.theme;
        center()
            .id("eyedropper")
            .debug_selector(|| "#eyedropper".into())
            .size(px(28.))
            .rounded_md()
            .cursor_pointer()
            .bg(rgb(if self.sampling {
                self.tint()
            } else {
                t.surface
            }))
            .text_color(rgb(t.primary))
            .text_size(px(20.))
            .child("⌖")
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|s, _, w, cx| {
                    if !s.disabled() && !s.yes("readOnly") {
                        w.focus(&s.focus);
                        s.sampling = true;
                        cx.notify()
                    }
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|s, _, _, cx| {
                    s.sampling = false;
                    cx.notify()
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|s, _e: &gpui::MouseUpEvent, _w, cx| {
                    if std::mem::take(&mut s.sampling) {
                        #[cfg(not(test))]
                        if let Some(color) = sample_at(_w, _e.position) {
                            s.send("change", json!(format!("#{color:06x}")), cx)
                        }
                        cx.notify()
                    }
                }),
            )
    }

    pub(super) fn accept_color(&self, text: &str) -> bool {
        color(text).is_some()
            || (self.yes("allowEmpty") && text.is_empty())
            || (self.yes("allowTransparent") && text.eq_ignore_ascii_case("transparent"))
    }
    #[cfg(all(windows, not(test)))]
    pub(super) fn choose_color(&mut self, w: &Window, cx: &mut Cx) {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        if self.disabled() || self.yes("readOnly") {
            return;
        }
        let Ok(handle) = HasWindowHandle::window_handle(w) else {
            return;
        };
        let RawWindowHandle::Win32(handle) = handle.as_raw() else {
            return;
        };
        let owner = handle.hwnd.get();
        let initial = color(&self.get("value", "")).unwrap_or(0xffffff);
        let mut custom = [0xffffff; 16];
        for (dst, src) in custom.iter_mut().zip(
            list(&self.props["swatches"])
                .iter()
                .filter_map(|v| color(v.as_str()?)),
        ) {
            *dst = swap_rgb(src)
        }
        // Keep GPUI responsive to stdin while the modal Windows picker owns its message loop.
        let picker = cx
            .background_executor()
            .spawn(async move { windows_color(owner, initial, custom) });
        cx.spawn(async move |view, cx| {
            if let Some(value) = picker.await {
                view.update(cx, |s, cx| s.send("change", json!(value), cx))
                    .ok();
            }
        })
        .detach();
    }
    #[cfg(any(not(windows), test))]
    pub(super) fn choose_color(&self, w: &mut Window, _: &mut Cx) {
        w.focus(&self.focus)
    }
    pub(super) fn color_picker(&self, w: &Window, cx: &Cx) -> Div {
        let t = self.theme;
        let value = self.get("value", "");
        let editable = self.editable();
        let raw = if editable {
            self.editor.text.as_str()
        } else {
            &value
        };
        let preview = color(raw).or_else(|| color(&value));
        let mut colors = Vec::new();
        if self.yes("allowTransparent") {
            colors.push("transparent")
        }
        for swatch in list(&self.props["swatches"])
            .iter()
            .filter_map(Value::as_str)
            .map(str::trim)
        {
            if !swatch.is_empty() && !colors.contains(&swatch) {
                colors.push(swatch)
            }
        }
        let swatches =
            row()
                .w_full()
                .flex_none()
                .flex_wrap()
                .children(colors.iter().enumerate().map(|(i, &v)| {
                    let c = color(v);
                    let selected = v.eq_ignore_ascii_case(value.trim());
                    let base = center()
                        .size(px(28.))
                        .rounded_md()
                        .border_2()
                        .border_color(rgb(if selected { t.text } else { t.border }))
                        .when_some(c, |d, c| d.bg(rgb(c)))
                        .when(c.is_none(), |d| d.child("╱"));
                    self.click_with_hover(
                        base,
                        format!("swatch-{i}"),
                        "change",
                        json!(v),
                        c.unwrap_or(t.surface),
                        cx,
                    )
                }));
        let button = center()
            .size(px(self.height()))
            .rounded_md()
            .border_1()
            .border_color(rgb(t.border))
            .bg(rgb(preview.unwrap_or(t.surface)))
            .when(preview.is_none(), |d| d.child("╱"))
            .id("custom-color")
            .debug_selector(|| "#custom-color".into())
            .cursor_pointer()
            .on_click(cx.listener(|s, _, w, cx| s.choose_color(w, cx)));
        column()
            .w(px(276.))
            .max_w_full()
            .when_some(self.props["label"].as_str(), |d, label| {
                d.child(self.subtle(label.to_owned()))
            })
            .when(!colors.is_empty(), |d| d.child(swatches))
            .child(
                row()
                    .w_full()
                    .flex_none()
                    .child(button)
                    .when(editable, |d| {
                        d.child(
                            self.editor(w, cx)
                                .w(px(152.))
                                .id("color-input")
                                .debug_selector(|| "#color-input".into()),
                        )
                    })
                    .map(|d| {
                        #[cfg(windows)]
                        let d = d.child(self.eyedropper(cx));
                        d
                    })
                    .when(self.yes("allowEmpty"), |d| {
                        d.child(self.click(
                            center().size(px(26.)).rounded_md().child("×"),
                            "clear",
                            "change",
                            json!(""),
                            cx,
                        ))
                    }),
            )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hex_colors() {
        assert_eq!(color(" #9aF "), Some(0x99aaff));
        assert_eq!(color("#9a"), None);
        assert_eq!(color("#+00000"), None);
        assert_eq!(color("#113355"), Some(0x113355));
        #[cfg(windows)]
        assert_eq!(swap_rgb(0x113355), 0x553311);
    }
}
