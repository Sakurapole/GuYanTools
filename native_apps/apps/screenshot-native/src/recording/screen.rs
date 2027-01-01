use super::model::Area;
use windows_sys::Win32::{
    Foundation::POINT,
    Graphics::Gdi::*,
    UI::{
        HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
        WindowsAndMessaging::*,
    },
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Screen {
    pub area: Area,
    pub handle: isize,
    pub dpi: u32,
    pub orientation: u32,
}

impl Screen {
    pub fn at(x: i32, y: i32) -> Result<Self, String> {
        unsafe {
            let handle = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONULL);
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
            if handle.is_null() || GetMonitorInfoW(handle, &mut info.monitorInfo) == 0 {
                return Err("显示器已断开，请重新框选".into());
            }
            let mut dpi = 0;
            let mut y_dpi = 0;
            let mut settings = DEVMODEW {
                dmSize: size_of::<DEVMODEW>() as u16,
                ..Default::default()
            };
            if GetDpiForMonitor(handle, MDT_EFFECTIVE_DPI, &mut dpi, &mut y_dpi) < 0
                || EnumDisplaySettingsW(
                    info.szDevice.as_ptr(),
                    ENUM_CURRENT_SETTINGS,
                    &mut settings,
                ) == 0
            {
                return Err("无法读取显示器设置".into());
            }
            let r = info.monitorInfo.rcMonitor;
            Ok(Self {
                area: Area {
                    x: r.left,
                    y: r.top,
                    width: (r.right - r.left) as u32,
                    height: (r.bottom - r.top) as u32,
                },
                handle: handle as isize,
                dpi,
                orientation: settings.Anonymous1.Anonymous2.dmDisplayOrientation,
            })
        }
    }

    pub fn check(self) -> Result<(), String> {
        if Self::at(self.area.x, self.area.y)? != self {
            return Err("显示器位置、方向或缩放已变更，请重新框选".into());
        }
        Ok(())
    }
}

/// A titled top-level window is a separate, explicit user choice. Validate its
/// process on every use so a recycled HWND can't redirect an existing capture.
#[derive(Debug, Clone)]
pub struct WindowTarget {
    pub title: String,
    pub handle: isize,
    pid: u32,
}

impl WindowTarget {
    #[cfg(test)]
    pub fn fixture(handle: isize) -> Self {
        Self {
            title: "Fixture".into(),
            handle,
            pid: std::process::id(),
        }
    }
    pub fn list() -> Vec<Self> {
        unsafe extern "system" fn add(hwnd: *mut std::ffi::c_void, data: isize) -> i32 {
            let result = &mut *(data as *mut Vec<WindowTarget>);
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == 0
                || pid == std::process::id()
                || IsWindowVisible(hwnd) == 0
                || IsIconic(hwnd) != 0
                || GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW != 0
            {
                return 1;
            }
            let mut title = [0u16; 256];
            let n = GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32);
            if n > 0 {
                result.push(WindowTarget {
                    title: String::from_utf16_lossy(&title[..n as usize]),
                    handle: hwnd as isize,
                    pid,
                });
            }
            1
        }
        let mut windows = Vec::new();
        unsafe {
            EnumWindows(Some(add), (&mut windows as *mut Vec<Self>) as isize);
        }
        windows
    }

    pub fn monitor(&self) -> Result<isize, String> {
        unsafe {
            let mut pid = 0;
            let hwnd = self.handle as _;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid != self.pid || IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
                return Err("所选窗口已关闭或最小化".into());
            }
            Ok(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) as isize)
        }
    }
}

pub struct Pointer {
    pub x: i32,
    pub y: i32,
    pub size: i32,
    icon: isize,
}
impl Pointer {
    pub fn current(area: Area) -> Option<Self> {
        unsafe {
            let mut info = CURSORINFO {
                cbSize: size_of::<CURSORINFO>() as u32,
                ..Default::default()
            };
            if GetCursorInfo(&mut info) == 0
                || info.flags != CURSOR_SHOWING
                || info.hCursor.is_null()
            {
                return None;
            }
            let mut icon = ICONINFO::default();
            if GetIconInfo(info.hCursor, &mut icon) == 0 {
                return None;
            }
            let x = info.ptScreenPos.x - area.x - icon.xHotspot as i32;
            let y = info.ptScreenPos.y - area.y - icon.yHotspot as i32;
            let mut bitmap = BITMAP::default();
            let bw = if !icon.hbmColor.is_null() {
                icon.hbmColor
            } else {
                icon.hbmMask
            };
            GetObjectW(
                bw,
                size_of::<BITMAP>() as i32,
                (&mut bitmap as *mut BITMAP).cast(),
            );
            if !icon.hbmColor.is_null() {
                DeleteObject(icon.hbmColor);
            }
            if !icon.hbmMask.is_null() {
                DeleteObject(icon.hbmMask);
            }
            let size = bitmap.bmWidth.clamp(1, 256);
            if x + size <= 0 || y + size <= 0 || x >= area.width as i32 || y >= area.height as i32 {
                return None;
            }
            Some(Self {
                x,
                y,
                size,
                icon: info.hCursor as isize,
            })
        }
    }

    pub fn draw(&self, dc: HDC, left: i32, top: i32) {
        unsafe {
            DrawIconEx(
                dc,
                self.x - left,
                self.y - top,
                self.icon as _,
                self.size,
                self.size,
                0,
                std::ptr::null_mut(),
                DI_NORMAL,
            );
        }
    }
}

/// Reusable top-down DIB for the CPU fallback. BitBlt sees only the user
/// rectangle, even on rotated screens. A GDI object is never shared with Slint.
pub struct Dib {
    dc: HDC,
    old: HGDIOBJ,
    bitmap: HBITMAP,
    bits: *const u8,
    area: Area,
}
impl Dib {
    pub fn new(area: Area) -> Result<Self, String> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: area.width as i32,
                biHeight: -(area.height as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        unsafe {
            let dc = CreateCompatibleDC(std::ptr::null_mut());
            if dc.is_null() {
                return Err("无法分配录屏设备".into());
            }
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(
                dc,
                &info,
                DIB_RGB_COLORS,
                &mut bits,
                std::ptr::null_mut(),
                0,
            );
            let old = if bitmap.is_null() {
                std::ptr::null_mut()
            } else {
                SelectObject(dc, bitmap)
            };
            let result = Self {
                dc,
                bitmap,
                old,
                bits: bits.cast(),
                area,
            };
            if bits.is_null() || old.is_null() {
                return Err("无法创建录屏画面".into());
            }
            Ok(result)
        }
    }
    pub fn capture(&mut self, cursor: bool) -> Result<&[u8], String> {
        let area = self.area;
        unsafe {
            let screen = GetDC(std::ptr::null_mut());
            if screen.is_null() {
                return Err("无法读取桌面".into());
            }
            let ok = BitBlt(
                self.dc,
                0,
                0,
                area.width as i32,
                area.height as i32,
                screen,
                area.x,
                area.y,
                SRCCOPY | CAPTUREBLT,
            );
            ReleaseDC(std::ptr::null_mut(), screen);
            if cursor {
                if let Some(pointer) = Pointer::current(area) {
                    pointer.draw(self.dc, 0, 0);
                }
            }
            if ok == 0 || GdiFlush() == 0 {
                return Err("桌面采集中断".into());
            }
            Ok(std::slice::from_raw_parts(
                self.bits,
                area.width as usize * area.height as usize * 4,
            ))
        }
    }
}
impl Drop for Dib {
    fn drop(&mut self) {
        unsafe {
            if !self.old.is_null() {
                SelectObject(self.dc, self.old);
            }
            if !self.bitmap.is_null() {
                DeleteObject(self.bitmap);
            }
            DeleteDC(self.dc);
        }
    }
}
