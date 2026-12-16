use super::*;

pub(super) fn parse(value: &str) -> Option<Color> {
    let hex = value.trim().strip_prefix("#")?;
    if !matches!(hex.len(), 3 | 4 | 6 | 8) || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let width = if hex.len() <= 4 { 1 } else { 2 };
    let mut channels = [1.; 4];
    for (index, channel) in channels.iter_mut().take(hex.len() / width).enumerate() {
        let n = u8::from_str_radix(&hex[index * width..(index + 1) * width], 16).ok()?;
        *channel = n as f32 / if width == 1 { 15. } else { 255. };
    }
    Some(Color(channels[0], channels[1], channels[2], channels[3]))
}
fn valid(props: &Value, draft: &str) -> bool {
    let value = draft.trim();
    parse(value).is_some()
        || value.is_empty() && props["allowEmpty"] == true
        || value == "transparent" && props["allowTransparent"] == true
}
pub(super) fn commit(props: &Value, draft: &str) -> Vec<Action> {
    if valid(props, draft) {
        vec![action("change", json!(draft.trim()))]
    } else {
        vec![]
    }
}
#[cfg(windows)]
pub(super) fn native_dialog(draft: &str) -> Vec<Action> {
    use windows_sys::Win32::UI::{Controls::Dialogs::*, Input::KeyboardAndMouse::GetActiveWindow};
    // The gallery may have been launched by a hidden console host. Make this owned
    // dialog visible even if the process inherited SW_HIDE at startup.
    unsafe extern "system" fn show_picker(
        hwnd: windows_sys::Win32::Foundation::HWND,
        msg: u32,
        _: usize,
        _: isize,
    ) -> usize {
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        if msg == WM_INITDIALOG {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_SHOWWINDOW | SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER,
            );
        }
        0
    }
    let c = parse(draft).unwrap_or(Color(1., 1., 1., 1.));
    let rgb = u32::from_le_bytes([
        (c.0 * 255.).round() as u8,
        (c.1 * 255.).round() as u8,
        (c.2 * 255.).round() as u8,
        0,
    ]);
    let mut custom = [0x00ffffff; 16];
    // ChooseColorW is synchronous. Windows borrows the custom palette until it returns.
    let mut dlg = CHOOSECOLORW {
        lStructSize: std::mem::size_of::<CHOOSECOLORW>() as u32,
        hwndOwner: unsafe { GetActiveWindow() },
        rgbResult: rgb,
        lpCustColors: custom.as_mut_ptr(),
        Flags: CC_FULLOPEN | CC_RGBINIT | CC_ENABLEHOOK,
        lpfnHook: Some(show_picker),
        ..Default::default()
    };
    if unsafe { ChooseColorW(&mut dlg) } == 0 {
        return vec![];
    }
    let [r, g, b, _] = dlg.rgbResult.to_le_bytes();
    vec![action("change", json!(format!("#{r:02x}{g:02x}{b:02x}")))]
}
fn swatches(props: &Value) -> Vec<&str> {
    let mut values = Vec::new();
    for s in array(props, "swatches")
        .iter()
        .filter_map(Value::as_str)
        .map(str::trim)
    {
        if !s.is_empty() && s != "transparent" && !values.contains(&s) {
            values.push(s)
        }
    }
    if props["allowTransparent"] == true {
        values.push("transparent")
    }
    values
}
impl Ui<'_> {
    pub(super) fn paint_swatch(&mut self, r: Rect, value: &str) {
        let t = self.c.t;
        let ink = parse(value);
        if ink.is_none_or(|c| c.3 < 1.) {
            for i in 0..4 {
                for j in 0..4 {
                    if (i + j) % 2 == 0 {
                        self.c.round(
                            r.sub(
                                i as f32 * r.width / 4.,
                                j as f32 * r.height / 4.,
                                r.width / 4.,
                                r.height / 4.,
                            ),
                            0.,
                            t.text.alpha(0.18),
                        )
                    }
                }
            }
        }
        if let Some(c) = ink {
            self.c.round(r, 5., c)
        } else if value.is_empty() {
            self.c.line(
                &[(r.x + 2., r.bottom() - 2.), (r.right() - 2., r.y + 2.)],
                1.6,
                t.danger,
            )
        }
        self.c.border(r, 5., t.border)
    }
    pub(super) fn color_height(&self) -> f32 {
        let count = swatches(self.p).len();
        let rows = count.div_ceil(7).min(4);
        16. + rows as f32 * 38.
            + 42.
            + if self.p["showInput"] != false {
                44.
            } else {
                0.
            }
    }
    pub(super) fn color_panel(&mut self, b: Rect) {
        let p = self.p;
        let t = self.c.t;
        let values = swatches(p);
        let rows = values.len().div_ceil(7);
        self.s.limit = rows.saturating_sub(4);
        self.s.scroll = self.s.scroll.min(self.s.limit);
        for (i, swatch) in values.iter().skip(self.s.scroll * 7).take(28).enumerate() {
            let cell = b.sub(
                6. + (i % 7) as f32 * 38.,
                4. + (i / 7) as f32 * 38.,
                28.,
                28.,
            );
            if self.hit(cell, emit("change", json!(swatch))) || *swatch == self.s.edit.value {
                self.c.border(cell.inset(-3.), 8., t.primary)
            }
            self.paint_swatch(cell, swatch);
        }
        let y = rows.min(4) as f32 * 38. + 6.;
        let draft = self.s.edit.value.clone();
        let preview = b.sub(6., y, 34., 32.);
        self.paint_swatch(preview, &draft);
        #[cfg(windows)]
        {
            self.button(
                b.sub(46., y, 96., 32.),
                "选择颜色…",
                "secondary",
                Intent::PickColor,
            );
            self.button(
                b.sub(146., y, 48., 32.),
                "取色",
                "ghost",
                Intent::PickPixel(self.c.pixels.width() as f32 / self.c.area.width),
            );
            if self.s.picker.is_some() {
                let notice = b.row(0., 34.);
                self.c.round(notice, 6., self.c.t.surface);
                self.c.center(notice, "单击取色，Esc 取消");
            }
        }
        if p["allowEmpty"] == true && !draft.is_empty() {
            self.button(
                b.sub(b.width - 78., y, 72., 32.),
                "重置",
                "ghost",
                emit("change", json!("")),
            )
        }
        if p["showInput"] != false {
            let field = b.sub(4., y + 42., b.width - 74., 34.);
            self.editor(field, text(p, "placeholder", "#RRGGBB"), false);
            let ok = valid(p, &draft);
            if !ok {
                self.c.border(field, 7., t.danger)
            }
            let opacity = self.c.opacity;
            if !ok {
                self.c.opacity *= 0.45;
            }
            self.button(
                b.sub(b.width - 62., y + 42., 58., 34.),
                "OK",
                "primary",
                if ok {
                    Intent::CommitColor
                } else {
                    Intent::Disabled
                },
            );
            self.c.opacity = opacity;
        }
    }
}

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{HWND, POINT},
    Graphics::Gdi::{ClientToScreen, GetDC, GetPixel, ReleaseDC},
    UI::Input::KeyboardAndMouse::{GetActiveWindow, GetCapture, ReleaseCapture, SetCapture},
};

#[cfg(windows)]
pub(super) struct PixelPicker {
    window: HWND,
    scale: f32,
}
#[cfg(windows)]
impl PixelPicker {
    pub fn start(scale: f32) -> Option<Self> {
        // Capture belongs to the UI thread. It only spans the explicit picking gesture.
        unsafe {
            let window = GetActiveWindow();
            if window.is_null() {
                return None;
            }
            SetCapture(window);
            (GetCapture() == window).then_some(Self { window, scale })
        }
    }
    pub fn sample(&self, pos: Option<(f32, f32)>) -> Vec<Action> {
        let Some((x, y)) = pos else { return vec![] };
        let mut point = POINT {
            x: (x * self.scale).round() as i32,
            y: (y * self.scale).round() as i32,
        };
        // Read one pixel at the confirmed client point, releasing the DC even on error.
        let color = unsafe {
            if GetCapture() != self.window || ClientToScreen(self.window, &mut point) == 0 {
                return vec![];
            }
            let dc = GetDC(std::ptr::null_mut());
            if dc.is_null() {
                return vec![];
            }
            let color = GetPixel(dc, point.x, point.y);
            ReleaseDC(std::ptr::null_mut(), dc);
            color
        };
        if color == u32::MAX {
            return vec![];
        }
        let [r, g, b, _] = color.to_le_bytes();
        vec![action("change", json!(format!("#{r:02x}{g:02x}{b:02x}")))]
    }
}
#[cfg(windows)]
impl Drop for PixelPicker {
    fn drop(&mut self) {
        unsafe {
            if GetCapture() == self.window {
                ReleaseCapture();
            }
        }
    }
}
