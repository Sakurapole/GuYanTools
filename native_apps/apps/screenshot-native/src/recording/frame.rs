use super::model::Area;
use slint::winit_030::{
    winit::raw_window_handle::{HasWindowHandle, RawWindowHandle},
    WinitWindowAccessor,
};
use std::{ptr::null_mut, sync::OnceLock};
use windows_sys::Win32::{
    Foundation::HWND,
    Graphics::Gdi::{CreateSolidBrush, DeleteObject},
    System::LibraryLoader::GetModuleHandleW,
    UI::WindowsAndMessaging::*,
};

fn handle(window: &slint::Window) -> Result<HWND, String> {
    window
        .with_winit_window(|w| match w.window_handle().ok()?.as_raw() {
            RawWindowHandle::Win32(handle) => Some(handle.hwnd.get() as HWND),
            _ => None,
        })
        .flatten()
        .ok_or_else(|| "无法获取原生录屏窗口".into())
}

pub fn protect(window: &slint::Window, enabled: bool) -> Result<(), String> {
    let hwnd = handle(window)?;
    let flag = if enabled {
        WDA_EXCLUDEFROMCAPTURE
    } else {
        WDA_NONE
    };
    if unsafe { SetWindowDisplayAffinity(hwnd, flag) } == 0 && enabled {
        return Err("系统无法从录屏中排除工具栏，请检查桌面合成设置".into());
    }
    if enabled {
        // Wait for the compositor to apply capture exclusion before the first
        // desktop frame can be acquired, even on a full-screen selection.
        unsafe {
            windows_sys::Win32::Graphics::Dwm::DwmFlush();
        }
    }
    Ok(())
}

pub fn place(window: &slint::Window, area: Area) -> Result<(), String> {
    let hwnd = handle(window)?;
    if unsafe {
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            area.x,
            area.y,
            area.width as i32,
            area.height as i32,
            SWP_NOACTIVATE,
        )
    } == 0
    {
        return Err("无法定位录屏工具栏".into());
    }
    Ok(())
}

/// Four small strips avoid a full-screen transparent framebuffer. They are
/// deliberately layered and transparent to mouse input, and never activated.
pub struct Outline(Vec<HWND>);

const CLASS: *const u16 = windows_sys::core::w!("GuYanTools.ScreenRecording.Edge");
static REGISTERED: OnceLock<bool> = OnceLock::new();

impl Outline {
    pub fn create(rect: Area, display: Area) -> Result<Self, String> {
        let mut outline = Self(Vec::with_capacity(4));
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            if !*REGISTERED.get_or_init(|| {
                let brush = CreateSolidBrush(0xffcc66);
                let class = WNDCLASSW {
                    lpfnWndProc: Some(DefWindowProcW),
                    hInstance: instance,
                    hbrBackground: brush,
                    lpszClassName: CLASS,
                    ..Default::default()
                };
                if RegisterClassW(&class) == 0 {
                    DeleteObject(brush);
                    return false;
                }
                true
            }) {
                return Err("录屏边框初始化失败".into());
            }
            for area in edges(rect, display) {
                let hwnd = CreateWindowExW(
                    WS_EX_TOPMOST
                        | WS_EX_NOACTIVATE
                        | WS_EX_LAYERED
                        | WS_EX_TRANSPARENT
                        | WS_EX_TOOLWINDOW,
                    CLASS,
                    std::ptr::null(),
                    WS_POPUP | WS_DISABLED,
                    area.x,
                    area.y,
                    area.width as i32,
                    area.height as i32,
                    null_mut(),
                    null_mut(),
                    instance,
                    std::ptr::null(),
                );
                if hwnd.is_null() {
                    return Err("无法创建录屏边框".into());
                }
                outline.0.push(hwnd);
                if SetLayeredWindowAttributes(hwnd, 0, 255, LWA_ALPHA) == 0
                    || SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) == 0
                {
                    return Err("无法从视频中排除录屏边框".into());
                }
            }
        }
        Ok(outline)
    }
    pub fn visible(&self, show: bool) {
        for hwnd in &self.0 {
            unsafe {
                ShowWindow(*hwnd, if show { SW_SHOWNOACTIVATE } else { SW_HIDE });
            }
        }
    }
}

impl Drop for Outline {
    fn drop(&mut self) {
        for hwnd in self.0.drain(..) {
            unsafe {
                DestroyWindow(hwnd);
            }
        }
    }
}

fn edges(r: Area, d: Area) -> [Area; 4] {
    let x = (r.x - 3).max(d.x);
    let y = (r.y - 3).max(d.y);
    let right = (r.x + r.width as i32 + 3).min(d.x + d.width as i32);
    let bottom = (r.y + r.height as i32 + 3).min(d.y + d.height as i32);
    let horizontal = Area {
        x,
        y,
        width: (right - x) as u32,
        height: 2,
    };
    let vertical = Area {
        x,
        y,
        width: 2,
        height: (bottom - y) as u32,
    };
    [
        horizontal,
        Area {
            y: bottom - 2,
            ..horizontal
        },
        vertical,
        Area {
            x: right - 2,
            ..vertical
        },
    ]
}

pub fn toolbar(
    region: Area,
    work: Area,
    scale: f64,
    panel: f64,
    message: bool,
    position: Option<(i32, i32)>,
) -> Area {
    let px = |v: f64| (v * scale).round() as i32;
    let width = px(706.).min(work.width as i32);
    let compact = width < px(674.);
    let bar = if width < px(390.) {
        152.
    } else if compact {
        116.
    } else {
        78.
    };
    let height = px(bar + panel + if message { 36. } else { 0. }).min(work.height as i32);
    let right = work.x + work.width as i32 - width;
    let bottom = work.y + work.height as i32 - height;
    let below = region.y + region.height as i32 + px(8.);
    let above = region.y - height - px(8.);
    let (x, y) = position.unwrap_or_else(|| {
        (
            region.x + (region.width as i32 - width) / 2,
            if below <= bottom {
                below
            } else if above >= work.y {
                above
            } else {
                bottom - px(8.)
            },
        )
    });
    Area {
        x: x.clamp(work.x, right),
        y: y.clamp(work.y, bottom),
        width: width as u32,
        height: height as u32,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn outline_and_toolbar_remain_on_negative_display() {
        let monitor = Area {
            x: -1280,
            y: -720,
            width: 1280,
            height: 720,
        };
        for edge in edges(monitor, monitor) {
            assert!(edge.within(monitor).is_ok());
        }
        let small = Area {
            x: -203,
            y: -180,
            width: 199,
            height: 179,
        };
        let bar = toolbar(small, monitor, 1.25, 0., false, None);
        assert!(bar.within(monitor).is_ok());
        assert!(bar.y + bar.height as i32 <= small.y);
        let work = Area {
            width: 600,
            height: 480,
            ..monitor
        };
        let compact = toolbar(monitor, work, 1.5, 408., true, Some((800, 800)));
        assert_eq!(compact, work);
    }
}
