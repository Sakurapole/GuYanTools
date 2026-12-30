//! Persistent transparent selection layers. Fall back to GDI on software-only
//! sessions or after GPU device loss.
mod compositor;
use crate::placement::Rect;
use std::ptr::{null, null_mut};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        Graphics::Gdi::*,
        System::LibraryLoader::GetModuleHandleW,
        UI::WindowsAndMessaging::*,
    },
};

// A single, lightly tinted selection, shared by both composition paths.
// COLORREF is BGR. DComp textures hold premultiplied BGRA.
use crate::view::ICON_SELECTION;
const SELECT_RGB: [u8; 3] = [ICON_SELECTION[0], ICON_SELECTION[1], ICON_SELECTION[2]];
const SELECT_ALPHA: u8 = ICON_SELECTION[3];
const SELECT_COLOR: u32 = u32::from_le_bytes([SELECT_RGB[0], SELECT_RGB[1], SELECT_RGB[2], 0]);
const fn selection_pixel() -> [u8; 4] {
    const fn premultiply(c: u8) -> u8 {
        ((c as u16 * SELECT_ALPHA as u16 + 127) / 255) as u8
    }
    [
        premultiply(SELECT_RGB[2]),
        premultiply(SELECT_RGB[1]),
        premultiply(SELECT_RGB[0]),
        SELECT_ALPHA,
    ]
}

pub(super) const CLASS: &str = "GuYanTools.DesktopSelection";

unsafe extern "system" fn procedure(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    match msg {
        WM_NCCREATE => {
            let create = &*(lp as *const CREATESTRUCTW);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, create.lpCreateParams as isize);
            1
        }
        WM_NCHITTEST => HTTRANSPARENT as isize,
        WM_MOUSEACTIVATE => MA_NOACTIVATE as isize,
        WM_ERASEBKGND => 1,
        WM_PAINT => {
            let mut paint = PAINTSTRUCT::default();
            let dc = BeginPaint(hwnd, &mut paint);
            if !dc.is_null() && GetWindowLongPtrW(hwnd, GWLP_USERDATA) != 0 {
                SetDCBrushColor(dc, GetWindowLongPtrW(hwnd, GWLP_USERDATA) as u32);
                FillRect(dc, &paint.rcPaint, GetStockObject(DC_BRUSH));
            }
            EndPaint(hwnd, &paint);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wp, lp),
    }
}

struct PaintWindow(HWND);

impl PaintWindow {
    fn composition(anchor: HWND) -> Option<Self> {
        let owner = unsafe { GetWindow(anchor, GW_OWNER) };
        if owner.is_null() {
            return None;
        }
        Self::new(owner, 0, 255)
    }

    fn new(owner: HWND, color: u32, alpha: u8) -> Option<Self> {
        unsafe {
            let instance = GetModuleHandleW(null());
            let class = w!("GuYanTools.DesktopSelection");
            RegisterClassW(&WNDCLASSW {
                hInstance: instance,
                lpfnWndProc: Some(procedure),
                lpszClassName: class,
                ..Default::default()
            });
            let hwnd = CreateWindowExW(
                WS_EX_LAYERED
                    | WS_EX_TRANSPARENT
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOOLWINDOW
                    | if color == 0 {
                        WS_EX_NOREDIRECTIONBITMAP
                    } else {
                        0
                    },
                class,
                w!(""),
                WS_POPUP,
                0,
                0,
                1,
                1,
                owner,
                null_mut(),
                instance,
                color as usize as *const _,
            );
            if hwnd.is_null() {
                return None;
            }
            let window = Self(hwnd);
            (SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA) != 0).then_some(window)
        }
    }

    fn use_outline(&self, width: i32, height: i32) -> bool {
        unsafe {
            let outline = CreateRectRgn(0, 0, width, height);
            if outline.is_null() {
                return false;
            }
            if width > 2 && height > 2 {
                let inside = CreateRectRgn(1, 1, width - 1, height - 1);
                let valid =
                    !inside.is_null() && CombineRgn(outline, outline, inside, RGN_DIFF) != 0;
                if !inside.is_null() {
                    DeleteObject(inside);
                }
                if !valid {
                    DeleteObject(outline);
                    return false;
                }
            }
            if SetWindowRgn(self.0, outline, 0) == 0 {
                DeleteObject(outline);
                return false;
            }
            true
        }
    }
}

impl Drop for PaintWindow {
    fn drop(&mut self) {
        unsafe { DestroyWindow(self.0) };
    }
}

/// Device construction may load the graphics driver. Start it while the
/// Shell is enumerating the desktop, never inside a pointer handler.
pub(crate) struct SelectionDevice(std::sync::mpsc::Receiver<Option<compositor::Graphics>>);

impl SelectionDevice {
    pub fn start() -> Self {
        let (tx, rx) = std::sync::mpsc::channel();
        let _ = std::thread::Builder::new()
            .name("desktop-compositor".into())
            .spawn(move || {
                let _com = crate::platform::Apartment::start();
                let _ = tx.send(compositor::graphics());
            });
        Self(rx)
    }
}

pub(crate) struct SelectionBand {
    anchor: HWND,
    scene: Option<compositor::Scene>,
    pending: Option<SelectionDevice>,
    canvas: Rect,
    software: Option<SoftwareBand>,
}

impl SelectionBand {
    pub fn new(anchor: HWND, canvas: Rect, device: SelectionDevice) -> Option<Self> {
        let (scene, pending) = match device.0.try_recv() {
            Ok(Some(graphics)) => (compositor::Scene::new(anchor, canvas, graphics), None),
            Err(std::sync::mpsc::TryRecvError::Empty) => (None, Some(device)),
            _ => (None, None),
        };
        let software = if scene.is_none() {
            Some(SoftwareBand::new(anchor)?)
        } else {
            None
        };
        Some(Self {
            anchor,
            scene,
            pending,
            canvas,
            software,
        })
    }

    /// If driver setup outlasted icon decoding, switch between gestures.
    pub fn promote(&mut self) -> bool {
        let Some(ref device) = self.pending else {
            return false;
        };
        let result = device.0.try_recv();
        if matches!(result, Err(std::sync::mpsc::TryRecvError::Empty)) {
            return false;
        }
        self.pending = None;
        self.scene = result
            .ok()
            .flatten()
            .and_then(|graphics| compositor::Scene::new(self.anchor, self.canvas, graphics));
        if self.scene.is_some() {
            self.software = None;
            return true;
        }
        false
    }

    pub fn anchor(&self) -> HWND {
        self.anchor
    }

    #[cfg(test)]
    pub fn accelerated(&self) -> bool {
        self.scene.is_some()
    }

    #[cfg(test)]
    pub(super) fn test_scene(anchor: HWND, canvas: Rect) -> Option<Self> {
        let (tx, rx) = std::sync::mpsc::channel();
        tx.send(compositor::graphics()).ok()?;
        Self::new(anchor, canvas, SelectionDevice(rx))
    }

    #[cfg(test)]
    pub(super) fn use_software(&mut self) {
        self.scene = None;
        self.software = SoftwareBand::new(self.anchor);
        assert!(self.software.is_some());
    }

    pub fn update(&mut self, cells: &[Rect], rect: Option<Rect>) {
        if let Some(scene) = &mut self.scene {
            if scene.update(rect, cells).is_ok() {
                return;
            }
            self.scene = None;
            self.software = SoftwareBand::new(self.anchor);
        }
        if let Some(band) = &mut self.software {
            band.highlight(cells);
            if let Some(bounds) = rect {
                band.present(bounds, false);
            } else {
                band.hide_band();
            }
        }
    }
}

struct SoftwareBand {
    anchor: HWND,
    // Both popups belong to Explorer, so they can sit below the icon layer.
    fill: PaintWindow,
    outline: PaintWindow,
    bounds: Option<Rect>,
    highlights: PaintWindow,
    highlighted: Vec<Rect>,
}

impl SoftwareBand {
    pub fn new(anchor: HWND) -> Option<Self> {
        let owner = unsafe { GetWindow(anchor, GW_OWNER) };
        if owner.is_null() {
            return None;
        }
        Some(Self {
            anchor,
            fill: PaintWindow::new(owner, 0xff9933, 0x26)?,
            outline: PaintWindow::new(owner, 0xffad63, 0xb8)?,
            bounds: None,
            highlights: PaintWindow::new(owner, SELECT_COLOR, SELECT_ALPHA)?,
            highlighted: Vec::new(),
        })
    }

    pub fn hide_band(&mut self) {
        if self.bounds.take().is_some() {
            unsafe {
                ShowWindow(self.fill.0, SW_HIDE);
                ShowWindow(self.outline.0, SW_HIDE);
            }
        }
    }

    // One shaped solid window behind the icons. Changing selection must not
    // invalidate a multi-monitor software bitmap or touch the Shell.
    pub fn highlight(&mut self, cells: &[Rect]) -> bool {
        if self.highlighted == cells {
            return true;
        }
        let Some(bounds) = cells.iter().copied().reduce(Rect::union) else {
            unsafe {
                ShowWindow(self.highlights.0, SW_HIDE);
            }
            self.highlighted.clear();
            return true;
        };
        unsafe {
            let region = CreateRectRgn(0, 0, 0, 0);
            let cell = CreateRectRgn(0, 0, 0, 0);
            let valid = !region.is_null()
                && !cell.is_null()
                && cells.iter().all(|rect| {
                    let (x, y) = (rect.x - bounds.x, rect.y - bounds.y);
                    SetRectRgn(cell, x, y, x + rect.w, y + rect.h) != 0
                        && CombineRgn(region, region, cell, RGN_OR) != 0
                });
            if !cell.is_null() {
                DeleteObject(cell);
            }
            // Windows takes ownership only on a successful SetWindowRgn.
            if !valid || SetWindowRgn(self.highlights.0, region, 0) == 0 {
                if !region.is_null() {
                    DeleteObject(region);
                }
                return false;
            }
            if SetWindowPos(
                self.highlights.0,
                self.anchor,
                bounds.x,
                bounds.y,
                bounds.w,
                bounds.h,
                SWP_SHOWWINDOW | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            ) == 0
            {
                return false;
            }
            InvalidateRect(self.highlights.0, null(), 0);
        }
        self.highlighted.clear();
        self.highlighted.extend_from_slice(cells);
        true
    }

    pub fn present(&mut self, bounds: Rect, verify: bool) -> bool {
        if self.bounds == Some(bounds) && !verify {
            return true;
        }
        if self
            .bounds
            .is_none_or(|previous| (previous.w, previous.h) != (bounds.w, bounds.h))
            && !self.outline.use_outline(bounds.w, bounds.h)
        {
            return false;
        }
        let mut flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW;
        if self.bounds.is_some() {
            flags |= SWP_NOZORDER;
        }
        unsafe {
            // Commit the geometry together so the edge never trails the fill.
            let batch = BeginDeferWindowPos(2);
            if batch.is_null() {
                return false;
            }
            let batch = DeferWindowPos(
                batch,
                self.outline.0,
                self.anchor,
                bounds.x,
                bounds.y,
                bounds.w,
                bounds.h,
                flags,
            );
            if batch.is_null() {
                return false;
            }
            let batch = DeferWindowPos(
                batch,
                self.fill.0,
                self.outline.0,
                bounds.x,
                bounds.y,
                bounds.w,
                bounds.h,
                flags,
            );
            if batch.is_null() || EndDeferWindowPos(batch) == 0 {
                return false;
            }
        }
        self.bounds = Some(bounds);
        true
    }
}
