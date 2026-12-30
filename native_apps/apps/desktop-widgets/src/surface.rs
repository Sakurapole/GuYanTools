//! Windows owns the desktop z-order. Slint owns all drawing and pointer semantics.
//! The settings window stays on winit and never shares an HWND with Explorer.
mod bitmap;
mod drag_preview;
mod drop_target;
mod input;
mod title_input;
pub(crate) use title_input::{begin_title_input, finish_title_input};
mod web_card;
pub(crate) use web_card::anchor_web_card;
mod selection_band;
pub use drag_preview::DragPreview;
pub(crate) use selection_band::{SelectionBand, SelectionDevice};

use crate::{
    model::Id,
    placement::{Point, Rect},
    worker::Event,
    CardWindow,
};
use bitmap::Bitmap;
use slint::{
    platform::{
        software_renderer::{MinimalSoftwareWindow, RepaintBufferType},
        WindowEvent,
    },
    ComponentHandle, PhysicalSize, PlatformError,
};
use std::sync::mpsc::Sender;
use std::{
    cell::Cell,
    ptr::{null, null_mut},
    rc::Rc,
};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{HWND, LPARAM, POINT, RECT},
        System::LibraryLoader::GetModuleHandleW,
        UI::WindowsAndMessaging::*,
    },
};

fn child(parent: HWND, class: *const u16) -> HWND {
    unsafe { FindWindowExW(parent, null_mut(), class, null()) }
}

/// Return the top-level window that owns the icon view. Depending on Explorer and
/// wallpaper software it can live in Progman or a top-level WorkerW.
pub fn desktop_host() -> HWND {
    unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> i32 {
        if IsWindowVisible(hwnd) != 0
            && matches!(
                crate::platform::class_name(hwnd).as_str(),
                "WorkerW" | "Progman"
            )
            && !child(hwnd, w!("SHELLDLL_DefView")).is_null()
        {
            *(data as *mut HWND) = hwnd;
            return 0;
        }
        1
    }
    unsafe {
        let shell = GetShellWindow();
        if !shell.is_null()
            && IsWindowVisible(shell) != 0
            && !child(shell, w!("SHELLDLL_DefView")).is_null()
        {
            return shell;
        }
        let mut host: HWND = null_mut();
        EnumWindows(Some(visit), &mut host as *mut HWND as LPARAM);
        host
    }
}

fn explorer_list(view: HWND) -> HWND {
    if view.is_null() {
        return null_mut();
    }
    unsafe {
        let mut owner = 0;
        GetWindowThreadProcessId(view, &mut owner);
        let mut after = null_mut();
        loop {
            after = FindWindowExW(view, after, w!("SysListView32"), w!("FolderView"));
            if after.is_null() {
                return null_mut();
            }
            let mut pid = 0;
            GetWindowThreadProcessId(after, &mut pid);
            if owner != 0 && owner == pid {
                return after;
            }
        }
    }
}

pub fn competing_desktop() -> bool {
    let host = desktop_host();
    if host.is_null() {
        return false;
    }
    let view = child(host, w!("SHELLDLL_DefView"));
    if view.is_null() {
        return false;
    }
    let shell = explorer_list(view);
    let mut after = null_mut();
    unsafe {
        loop {
            after = FindWindowExW(view, after, w!("SysListView32"), null());
            if after.is_null() {
                return false;
            }
            if after != shell && IsWindowVisible(after) != 0 {
                return true;
            }
        }
    }
}

pub fn desktop_list() -> HWND {
    let host = desktop_host();
    if host.is_null() {
        return null_mut();
    }
    let view = child(host, w!("SHELLDLL_DefView"));
    if view.is_null() {
        null_mut()
    } else {
        // A second desktop manager may have created another list before Explorer's.
        // Only Explorer's own view is a valid origin for Shell coordinates.
        explorer_list(view)
    }
}

pub fn is_desktop_blank(pt: Point) -> bool {
    use windows::{
        core::Interface,
        Win32::{
            Foundation::HWND as WindowHandle,
            System::Variant::VT_I4,
            UI::Accessibility::{AccessibleObjectFromWindow, IAccessible},
        },
    };
    unsafe {
        let host = desktop_host();
        if host.is_null() {
            return false;
        }
        let hit = WindowFromPoint(POINT { x: pt.x, y: pt.y });
        let view = child(host, w!("SHELLDLL_DefView"));
        if hit.is_null() || view.is_null() {
            return false;
        }
        if hit == host || hit == view {
            return true;
        }
        let icons = explorer_list(view);
        if !icons.is_null() && IsWindowVisible(icons) == 0 {
            // Dynamic wallpaper can receive the hit through a WorkerW child
            // while Explorer's own list is hidden. Stay within the desktop host.
            let mut branch = hit;
            while !branch.is_null() && IsChild(host, branch) != 0 {
                if GetParent(branch) == host {
                    return crate::platform::class_name(branch) == "WorkerW";
                }
                branch = GetParent(branch);
            }
        }
        if hit != icons || icons.is_null() {
            return false;
        }
        // MSAA marshals the hit test into Explorer. A list-view message with a
        // pointer to our own address space is not valid across processes.
        let mut raw = null_mut();
        if AccessibleObjectFromWindow(
            WindowHandle(hit),
            OBJID_CLIENT as u32,
            &IAccessible::IID,
            &mut raw,
        )
        .is_err()
            || raw.is_null()
        {
            return false;
        }
        let list = IAccessible::from_raw(raw);
        // Only VT_I4 / CHILDID_SELF describes empty space. A child ID or
        // IDispatch represents an icon and VT_EMPTY is outside the list.
        list.accHitTest(pt.x, pt.y)
            .is_ok_and(|v| v.Anonymous.Anonymous.vt == VT_I4 && i32::try_from(&v).ok() == Some(0))
    }
}

struct Layer {
    hwnd: HWND,
    owner: HWND,
    // WM_NCDESTROY detaches this pointer before the backing allocation is dropped.
    input: Box<input::Input>,
    registered: bool,
    position: Option<Rect>,
}

impl Layer {
    fn create(
        host: HWND,
        window: Rc<MinimalSoftwareWindow>,
        drops: drop_target::Receiver,
        pointer: Rc<Cell<Option<Point>>>,
        controls: bool,
    ) -> Option<Self> {
        if host.is_null() {
            return None;
        }
        let class = if controls {
            w!("GuYanTools.DesktopCardControls")
        } else {
            w!("GuYanTools.DesktopCard")
        };
        let input = Box::new(input::Input::new(window, drops.clone(), pointer));
        unsafe {
            let instance = GetModuleHandleW(null());
            let definition = WNDCLASSW {
                lpfnWndProc: Some(input::procedure),
                hInstance: instance,
                hCursor: LoadCursorW(null_mut(), IDC_ARROW),
                lpszClassName: class,
                ..Default::default()
            };
            // Re-registering the process-local class returns CLASS_ALREADY_EXISTS.
            RegisterClassW(&definition);
            // Explorer can hit-test cross-process layered children whose
            // pixels DWM never composites. A desktop-owned popup has its own
            // composited surface and stays out of the taskbar and Alt+Tab.
            let hwnd = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                class,
                w!(""),
                WS_POPUP,
                0,
                0,
                1,
                1,
                host,
                null_mut(),
                instance,
                null(),
            );
            if hwnd.is_null() {
                return None;
            }
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, &*input as *const input::Input as isize);
            let accepts_drop = !controls && drops.id != 0;
            let registered = accepts_drop && drop_target::register(hwnd, drops);
            if accepts_drop && !registered {
                windows_sys::Win32::UI::Shell::DragAcceptFiles(hwnd, 1);
            }
            Some(Self {
                hwnd,
                owner: host,
                input,
                registered,
                position: None,
            })
        }
    }

    fn owns_window(&self) -> bool {
        unsafe {
            IsWindow(self.hwnd) != 0
                && GetWindowLongPtrW(self.hwnd, GWLP_USERDATA) == &*self.input as *const _ as isize
        }
    }

    fn alive(&self) -> bool {
        self.owns_window() && unsafe { GetWindow(self.hwnd, GW_OWNER) == self.owner }
    }

    fn anchored_to_desktop(&self) -> bool {
        unsafe {
            // Walk up from Explorer through the contiguous stack of cards.
            // Keep the cards in their current order as long as no other
            // window has moved between them and Explorer.
            let mut above = GetWindow(self.owner, GW_HWNDPREV);
            for _ in 0..64 {
                if above.is_null()
                    || GetWindowLongW(above, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST != 0
                    || GetWindow(above, GW_OWNER) != self.owner
                    || !matches!(
                        crate::platform::class_name(above).as_str(),
                        "GuYanTools.DesktopCard"
                            | "GuYanTools.DesktopCardControls"
                            | selection_band::CLASS
                            | "Chrome_WidgetWin_1"
                    )
                {
                    return false;
                }
                if above == self.hwnd {
                    return true;
                }
                above = GetWindow(above, GW_HWNDPREV);
            }
            false
        }
    }

    fn place(&mut self, rect: Rect, verify: bool) -> bool {
        unsafe {
            let mut actual = RECT::default();
            let first = self.position.is_none();
            let moved = self.position != Some(rect);
            let drift = verify
                && (GetWindowRect(self.hwnd, &mut actual) == 0
                    || (actual.left, actual.top, actual.right, actual.bottom)
                        != (rect.x, rect.y, rect.x + rect.w, rect.y + rect.h));
            let anchored = (!first && !verify) || self.anchored_to_desktop();
            let restore = verify && !first && IsWindowVisible(self.hwnd) == 0;
            if moved || drift || restore || !anchored {
                let mut flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER;
                if anchored {
                    flags |= SWP_NOZORDER;
                }
                if !moved && !drift {
                    flags |= SWP_NOMOVE | SWP_NOSIZE;
                } else if !drift
                    && self
                        .position
                        .is_some_and(|old| (old.w, old.h) == (rect.w, rect.h))
                {
                    flags |= SWP_NOSIZE | SWP_NOSENDCHANGING;
                }
                if restore {
                    flags |= SWP_SHOWWINDOW;
                }
                // Windows keeps a popup above its owner even at HWND_BOTTOM.
                // Referencing another application's window for insertion can
                // fail if Windows denies access to that window.
                if SetWindowPos(
                    self.hwnd,
                    HWND_BOTTOM,
                    rect.x,
                    rect.y,
                    rect.w,
                    rect.h,
                    flags,
                ) == 0
                {
                    return false;
                }
                self.position = Some(rect);
            }
            true
        }
    }
}

impl Drop for Layer {
    fn drop(&mut self) {
        if self.owns_window() {
            unsafe {
                if self.registered {
                    drop_target::revoke(self.hwnd);
                }
                SetWindowLongPtrW(self.hwnd, GWLP_USERDATA, 0);
                DestroyWindow(self.hwnd);
            }
        }
    }
}

pub struct DesktopSurface {
    window: Rc<MinimalSoftwareWindow>,
    layer: Option<Layer>,
    controls: Option<Layer>,
    interactive_bar: Option<(i32, bool)>,
    bitmap: Option<Bitmap>,
    attempted: bool,
    pub painted: bool,
    drops: drop_target::Receiver,
    pointer: Rc<Cell<Option<Point>>>,
}

impl DesktopSurface {
    pub fn new(id: Id, tx: Sender<Event>) -> Result<(CardWindow, Self), PlatformError> {
        let window = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
        let ui = CardWindow::new_with_existing_window(&window)?;
        let drops = drop_target::Receiver {
            id,
            tx,
            ui: ui.as_weak(),
        };
        Ok((
            ui,
            Self {
                window,
                drops,
                pointer: Rc::default(),
                layer: None,
                controls: None,
                interactive_bar: None,
                bitmap: None,
                attempted: false,
                painted: false,
            },
        ))
    }

    pub fn hide(&mut self) {
        self.controls = None;
        self.layer = None;
        self.bitmap = None;
        self.attempted = false;
    }

    pub fn hwnd(&self) -> HWND {
        self.layer.as_ref().map_or(null_mut(), |l| l.hwnd)
    }

    pub fn action_pointer(&self) -> Rc<Cell<Option<Point>>> {
        self.pointer.clone()
    }

    /// A layered WS_EX_TRANSPARENT window passes input across process boundaries.
    /// HTTRANSPARENT alone only searches the caller's thread. Keep a single
    /// nearly invisible strip for the title and tabs, with no second renderer.
    pub fn set_interactive_bar(&mut self, bar: Option<(i32, bool)>) {
        if self.interactive_bar != bar {
            self.window.dispatch_event(WindowEvent::PointerExited);
            self.interactive_bar = bar;
        }
    }

    fn sync_input(&mut self, rect: Rect, scale: f32, verify: bool) -> bool {
        let Some(layer) = &self.layer else {
            return false;
        };
        let set_transparent = |enabled| unsafe {
            let style = GetWindowLongW(layer.hwnd, GWL_EXSTYLE) as u32;
            let next = if enabled {
                style | WS_EX_TRANSPARENT
            } else {
                style & !WS_EX_TRANSPARENT
            };
            style == next || SetWindowLongW(layer.hwnd, GWL_EXSTYLE, next as i32) != 0
        };
        let Some((height, bottom)) = self.interactive_bar else {
            if self.controls.is_some() {
                if !set_transparent(false) {
                    return false;
                }
                self.controls = None;
            }
            return true;
        };
        let height = ((height as f32 * scale).round() as i32).clamp(1, rect.h.max(1));
        // The built-in popup overlays the content. Temporarily let its input
        // strip cover the menu and its click-away area without a new HWND.
        let menu = self.drops.ui.upgrade().is_some_and(|ui| ui.get_menu_open());
        let strip = if menu {
            rect
        } else {
            rect.title_bar(height, bottom)
        };
        if self.controls.is_none() {
            let Some(mut controls) = Layer::create(
                layer.owner,
                self.window.clone(),
                self.drops.clone(),
                self.pointer.clone(),
                true,
            ) else {
                return false;
            };
            if unsafe { SetLayeredWindowAttributes(controls.hwnd, 0, 1, LWA_ALPHA) } == 0
                || !controls.place(strip, false)
                || !set_transparent(true)
            {
                return false;
            }
            controls.input.offset_y.set(strip.y - rect.y);
            unsafe {
                ShowWindow(controls.hwnd, SW_SHOWNOACTIVATE);
            }
            self.controls = Some(controls);
        } else if let Some(controls) = &mut self.controls {
            controls.input.offset_y.set(strip.y - rect.y);
            if (controls.position != Some(strip) || verify) && !controls.place(strip, verify) {
                return false;
            }
        }
        true
    }

    pub(crate) fn input_hwnd(&self) -> HWND {
        self.controls
            .as_ref()
            .or(self.layer.as_ref())
            .map_or(null_mut(), |l| l.hwnd)
    }

    pub fn has_capture(&self) -> bool {
        let hwnd = self.input_hwnd();
        !hwnd.is_null()
            && unsafe { windows_sys::Win32::UI::Input::KeyboardAndMouse::GetCapture() == hwnd }
    }

    pub fn hit(&self, pt: Point) -> bool {
        let hwnd = self.input_hwnd();
        !hwnd.is_null() && unsafe { WindowFromPoint(POINT { x: pt.x, y: pt.y }) } == hwnd
    }

    pub fn present(&mut self, rect: Rect, scale: f32, verify: bool) -> bool {
        self.painted = false;
        if verify
            && (self
                .layer
                .as_ref()
                .is_some_and(|l| !l.alive() || l.owner != desktop_host())
                || self.controls.as_ref().is_some_and(|l| !l.alive()))
        {
            self.hide();
        }
        if self.layer.is_none() {
            if self.attempted && !verify {
                return false;
            }
            self.attempted = true;
            self.bitmap = None;
            self.layer = Layer::create(
                desktop_host(),
                self.window.clone(),
                self.drops.clone(),
                self.pointer.clone(),
                false,
            );
            self.window.request_redraw();
        }
        let Some(layer) = &mut self.layer else {
            return false;
        };
        let first = layer.position.is_none();
        if (self.window.scale_factor() - scale).abs() > 0.001 {
            self.window.dispatch_event(WindowEvent::ScaleFactorChanged {
                scale_factor: scale,
            });
        }
        let size = PhysicalSize::new(rect.w.max(1) as u32, rect.h.max(1) as u32);
        if self.window.size() != size || first {
            self.window.set_size(size);
            self.window.request_redraw();
        }
        let moved = layer.position != Some(rect);

        if (moved || verify) && !layer.place(rect, verify) {
            self.controls = None;
            self.layer = None;
            return false;
        }
        // The translucent backing follows the window in DWM. Moving it
        // invalidates neither the Slint model nor the underlying bitmap.
        // draw_if_needed tracks the properties read by this window. Slint's
        // animation driver can be active because of a different window.
        let mut ok = true;
        self.painted = self.window.draw_if_needed(|renderer| {
            if self.bitmap.as_ref().is_none_or(|b| b.size != size) {
                self.bitmap = Bitmap::new(size);
            }
            ok = self
                .bitmap
                .as_mut()
                .is_some_and(|b| b.draw(layer.hwnd, renderer, true));
        });
        if !ok {
            self.controls = None;
            self.layer = None;
            return false;
        }
        if (self.interactive_bar.is_some() || self.controls.is_some())
            && !self.sync_input(rect, scale, verify)
        {
            self.hide();
            return false;
        }
        if first {
            unsafe {
                ShowWindow(self.hwnd(), SW_SHOWNOACTIVATE);
            }
        }
        true
    }
}

#[cfg(test)]
mod tests;
