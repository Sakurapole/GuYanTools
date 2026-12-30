use crate::placement::{Point, Rect, Screen};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug)]
pub struct LocalTime {
    pub day: i32,
    pub label: String,
}

#[cfg(windows)]
pub use win::*;

#[cfg(windows)]
mod win {
    use super::*;
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use slint::winit_030::{winit::platform::windows::WindowExtWindows, WinitWindowAccessor};
    use std::{
        ffi::OsString,
        mem::size_of,
        os::windows::ffi::{OsStrExt, OsStringExt},
        ptr::{null, null_mut},
    };
    use windows::Win32::UI::{
        Controls::{IImageList, ILD_NORMAL},
        Shell::{SHGetImageList, SHIL_EXTRALARGE, SHIL_JUMBO},
    };
    use windows_sys::Win32::{
        Foundation::{HWND, POINT, RECT},
        Graphics::Gdi::*,
        System::{Com::*, SystemInformation::*},
        UI::{HiDpi::*, Input::KeyboardAndMouse::*, Shell::*, WindowsAndMessaging::*},
    };

    pub struct Apartment(bool);
    impl Apartment {
        pub fn start() -> Self {
            Self(unsafe { CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32) } >= 0)
        }
    }
    impl Drop for Apartment {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() }
            }
        }
    }

    fn known_folder(id: &windows_sys::core::GUID) -> Option<PathBuf> {
        unsafe {
            let mut ptr = null_mut();
            let hr = SHGetKnownFolderPath(id as *const _, 0, null_mut(), &mut ptr);
            if ptr.is_null() {
                return None;
            }
            let result = (hr >= 0).then(|| {
                let mut len = 0;
                while *ptr.add(len) != 0 {
                    len += 1;
                }
                PathBuf::from(OsString::from_wide(std::slice::from_raw_parts(ptr, len)))
            });
            CoTaskMemFree(ptr.cast());
            result.filter(|p| p.is_absolute() && p.parent().is_some())
        }
    }

    pub fn icon_cache_path() -> Option<PathBuf> {
        known_folder(&FOLDERID_LocalAppData).map(|base| {
            base.join("GuYanTools")
                .join("Cache")
                .join("desktop-icons-v2.bin")
        })
    }

    pub fn desktop_root() -> Option<PathBuf> {
        known_folder(&FOLDERID_Desktop)
    }

    /// Shortcuts in the shared desktop participate in the same Explorer view.
    pub fn shared_desktop_root() -> Option<PathBuf> {
        known_folder(&windows_sys::Win32::UI::Shell::FOLDERID_PublicDesktop)
    }

    pub fn clock() -> LocalTime {
        let mut t = windows_sys::Win32::Foundation::SYSTEMTIME::default();
        unsafe {
            GetLocalTime(&mut t);
        }
        let (y, m, d) = (i32::from(t.wYear), i32::from(t.wMonth), i32::from(t.wDay));
        // Gregorian day number, independent of daylight saving transitions.
        let year = y - i32::from(m < 3);
        let month = if m < 3 { m + 9 } else { m - 3 };
        LocalTime {
            day: year * 365 + year / 4 - year / 100 + year / 400 + (153 * month + 2) / 5 + d,
            label: format!(
                "{y}-{m:02}-{d:02}  {:02}:{:02}:{:02}",
                t.wHour, t.wMinute, t.wSecond
            ),
        }
    }

    pub fn screens() -> Vec<Screen> {
        unsafe extern "system" fn visit(
            monitor: HMONITOR,
            _: HDC,
            _: *mut RECT,
            data: isize,
        ) -> i32 {
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
            if GetMonitorInfoW(monitor, &mut info.monitorInfo) != 0 {
                let r = info.monitorInfo.rcWork;
                let (mut x, mut y) = (96, 96);
                let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut x, &mut y);
                let len = info
                    .szDevice
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(info.szDevice.len());
                if r.right > r.left && r.bottom > r.top {
                    (&mut *(data as *mut Vec<Screen>)).push(Screen {
                        id: String::from_utf16_lossy(&info.szDevice[..len]),
                        primary: info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
                        scale: x.max(96) as f32 / 96.,
                        work: Rect {
                            x: r.left,
                            y: r.top,
                            w: r.right - r.left,
                            h: r.bottom - r.top,
                        },
                    });
                }
            }
            1
        }
        let mut result = Vec::<Screen>::new();
        // EnumDisplayMonitors completes all callbacks before returning.
        unsafe {
            EnumDisplayMonitors(
                null_mut(),
                null(),
                Some(visit),
                &mut result as *mut _ as isize,
            );
        }
        if result.is_empty() {
            result.push(Screen::default());
        }
        result
    }

    pub(crate) fn handle(window: &slint::Window) -> HWND {
        window
            .with_winit_window(|w| {
                if let Ok(h) = w.window_handle() {
                    if let RawWindowHandle::Win32(win) = h.as_raw() {
                        return win.hwnd.get() as HWND;
                    }
                }
                null_mut()
            })
            .unwrap_or(null_mut())
    }

    pub struct Ole(bool);
    impl Ole {
        pub fn start() -> Self {
            Self(unsafe { windows::Win32::System::Ole::OleInitialize(None) }.is_ok())
        }
    }
    impl Drop for Ole {
        fn drop(&mut self) {
            if self.0 {
                unsafe { windows::Win32::System::Ole::OleUninitialize() }
            }
        }
    }

    pub fn fit_settings(window: &slint::Window) {
        let hwnd = handle(window);
        if hwnd.is_null() {
            return;
        }
        unsafe {
            if IsIconic(hwnd) != 0 || IsZoomed(hwnd) != 0 {
                return;
            }
            let mut frame = RECT::default();
            let mut info = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetWindowRect(hwnd, &mut frame) == 0
                || GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut info)
                    == 0
            {
                return;
            }
            let work = info.rcWork;
            let width = (frame.right - frame.left).min(work.right - work.left);
            let height = (frame.bottom - frame.top).min(work.bottom - work.top);
            if width <= 0 || height <= 0 {
                return;
            }
            let x = frame.left.clamp(work.left, work.right - width);
            let y = frame.top.clamp(work.top, work.bottom - height);
            if (x, y, x + width, y + height) != (frame.left, frame.top, frame.right, frame.bottom) {
                SetWindowPos(
                    hwnd,
                    null_mut(),
                    x,
                    y,
                    width,
                    height,
                    SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER,
                );
            }
        }
    }

    pub fn focus_editor(window: &slint::Window) -> bool {
        let hwnd = handle(window);
        if hwnd.is_null() || unsafe { IsWindowVisible(hwnd) } == 0 {
            return false;
        }
        window.with_winit_window(|w| w.set_skip_taskbar(true));
        unsafe {
            let style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            SetWindowLongW(
                hwnd,
                GWL_EXSTYLE,
                ((style | WS_EX_TOOLWINDOW) & !WS_EX_APPWINDOW) as i32,
            );
            SetWindowPos(
                hwnd,
                HWND_TOP,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_FRAMECHANGED,
            );
            SetForegroundWindow(hwnd);
            SetFocus(hwnd);
        }
        true
    }

    pub fn configure_settings(window: &slint::Window) {
        // The settings window is the only plugin window that is allowed to
        // have a taskbar button.
        window.with_winit_window(|w| w.set_skip_taskbar(false));
        let hwnd = handle(window);
        if hwnd.is_null() {
            return;
        }
        unsafe {
            let style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            SetWindowLongW(
                hwnd,
                GWL_EXSTYLE,
                ((style | WS_EX_APPWINDOW) & !WS_EX_TOOLWINDOW) as i32,
            );
            SetWindowPos(
                hwnd,
                HWND_TOP,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }

    pub fn left_button_down() -> bool {
        unsafe { GetAsyncKeyState(VK_LBUTTON as i32) < 0 }
    }

    pub fn escape_down() -> bool {
        unsafe { GetAsyncKeyState(VK_ESCAPE as i32) < 0 }
    }

    pub fn class_name(hwnd: HWND) -> String {
        let mut value = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, value.as_mut_ptr(), value.len() as i32) };
        String::from_utf16_lossy(&value[..len.max(0) as usize])
    }

    pub fn desktop_blank(pt: Point) -> bool {
        crate::surface::is_desktop_blank(pt)
    }

    pub fn double_click_limits() -> (u32, i32, i32) {
        unsafe {
            (
                GetDoubleClickTime(),
                GetSystemMetrics(SM_CXDOUBLECLK),
                GetSystemMetrics(SM_CYDOUBLECLK),
            )
        }
    }

    pub fn cursor() -> Option<Point> {
        let mut pt = POINT::default();
        (unsafe { GetCursorPos(&mut pt) } != 0).then_some(Point { x: pt.x, y: pt.y })
    }

    pub fn under_cursor(window: &slint::Window, pt: Point) -> bool {
        let hwnd = handle(window);
        !hwnd.is_null() && unsafe { WindowFromPoint(POINT { x: pt.x, y: pt.y }) } == hwnd
    }

    pub fn motion_allowed() -> bool {
        let mut enabled = 1i32;
        unsafe {
            SystemParametersInfoW(
                SPI_GETCLIENTAREAANIMATION,
                0,
                (&mut enabled as *mut i32).cast(),
                0,
            );
        }
        enabled != 0
    }

    pub fn popup(
        window: &slint::Window,
        native: Option<isize>,
        entries: &[(&str, &str)],
    ) -> Option<String> {
        let owner = native.map(|h| h as HWND).unwrap_or_else(|| handle(window));
        let cursor = cursor()?;
        if owner.is_null() {
            return None;
        }
        unsafe {
            let menu = CreatePopupMenu();
            if menu.is_null() {
                return None;
            }
            for (i, (_, title)) in entries.iter().enumerate() {
                let label: Vec<_> = title.encode_utf16().chain([0]).collect();
                AppendMenuW(menu, MF_STRING, i + 1, label.as_ptr());
            }
            let command = TrackPopupMenu(
                menu,
                TPM_RETURNCMD | TPM_RIGHTBUTTON,
                cursor.x,
                cursor.y,
                0,
                owner,
                null(),
            );
            DestroyMenu(menu);
            entries
                .get(command.checked_sub(1)? as usize)
                .map(|(key, _)| (*key).to_owned())
        }
    }

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str().encode_wide().chain([0]).collect()
    }

    pub fn show_desktop() -> bool {
        use windows::Win32::{
            System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER, CLSCTX_LOCAL_SERVER},
            UI::Shell::{IShellDispatch, Shell},
        };

        // Runs in the worker's COM apartment. Explorer keeps the desktop
        // and its owned cards visible when the Shell minimizes ordinary windows.
        unsafe {
            CoCreateInstance::<_, IShellDispatch>(
                &Shell,
                None,
                CLSCTX_INPROC_SERVER | CLSCTX_LOCAL_SERVER,
            )
            .and_then(|shell| shell.MinimizeAll())
            .is_ok()
        }
    }

    pub fn open(path: &Path) -> bool {
        if !path.is_absolute() || !path.exists() {
            return false;
        }
        let name = wide(path);
        let verb = wide(Path::new("open"));
        let status = unsafe {
            ShellExecuteW(
                null_mut(),
                verb.as_ptr(),
                name.as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            )
        };
        status as isize > 32
    }

    #[path = "icon_source.rs"]
    mod icon_source;
    pub(crate) use icon_source::resource_location;
    pub use icon_source::IconSource;

    #[cfg(test)]
    pub fn icon(path: &Path) -> Option<image::RgbaImage> {
        IconSource::default().load(&crate::icon_cache::IconFile::new(path), 96, false, None)
    }

    /// Render an Explorer-style desktop caption with the system GDI text
    /// rasterizer. Slint's software text rasterizer is portable, but it does
    /// not use the same font metrics and antialiasing as Explorer.
    pub fn desktop_label(
        text: &str,
        font: &str,
        font_size: i32,
        width: i32,
        height: i32,
    ) -> Option<image::RgbaImage> {
        let (width, height) = (width.max(1), height.max(1));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut face = [0u16; LF_FACESIZE as usize];
        let face_len = face.len() - 1;
        for (slot, value) in face[..face_len].iter_mut().zip(font.encode_utf16()) {
            *slot = value;
        }
        // Use grayscale coverage for a layer whose background can change.
        // ClearType renders against an opaque background using RGB subpixels.
        let logfont = LOGFONTW {
            lfHeight: -font_size.max(1),
            lfWeight: FW_NORMAL as i32,
            lfCharSet: DEFAULT_CHARSET,
            lfOutPrecision: OUT_TT_PRECIS,
            lfClipPrecision: CLIP_DEFAULT_PRECIS,
            lfQuality: ANTIALIASED_QUALITY,
            lfPitchAndFamily: DEFAULT_PITCH | FF_DONTCARE,
            lfFaceName: face,
            ..Default::default()
        };
        let wide = text.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return None;
            }
            let mut bits = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            let hfont = CreateFontIndirectW(&logfont);
            let mut result = None;
            if !bitmap.is_null() && !bits.is_null() && !hfont.is_null() {
                let old = SelectObject(dc, bitmap);
                let previous_font = SelectObject(dc, hfont);
                let stride = width as usize * 4;
                let bytes = stride * height as usize;
                std::ptr::write_bytes(bits.cast::<u8>(), 0, bytes);
                SetBkMode(dc, TRANSPARENT as i32);
                SetTextColor(dc, 0x00ff_ffff);
                let mut rect = RECT {
                    left: 1,
                    top: 2,
                    right: width - 1,
                    bottom: height,
                };
                DrawTextW(
                    dc,
                    wide.as_ptr(),
                    -1,
                    &mut rect,
                    DT_CENTER | DT_WORDBREAK | DT_EDITCONTROL | DT_END_ELLIPSIS | DT_NOPREFIX,
                );
                GdiFlush();
                let pixels = std::slice::from_raw_parts(bits.cast::<u8>(), bytes);
                let mut caption = image::RgbaImage::new(width as u32, height as u32);
                for (index, pixel) in caption.pixels_mut().enumerate() {
                    let addr = 4 * index;
                    let glyph = u32::from(pixels[addr]);
                    let x = addr % stride;
                    let outline = [
                        if x > 0 { pixels[addr - 4] } else { 0 },
                        if x + 4 < stride { pixels[addr + 4] } else { 0 },
                        if addr >= stride {
                            pixels[addr - stride]
                        } else {
                            0
                        },
                        pixels.get(addr + stride).copied().unwrap_or(0),
                    ]
                    .into_iter()
                    .max()
                    .unwrap();
                    // One physical pixel of dark outline keeps the white text
                    // readable on both wallpaper extremes without a second
                    // shifted copy of the glyph.
                    let alpha = glyph + u32::from(outline) * (255 - glyph) * 9 / (255 * 10);
                    let white = (glyph * 255).checked_div(alpha).unwrap_or(0) as u8;
                    *pixel = image::Rgba([white, white, white, alpha as u8]);
                }
                result = Some(caption);
                SelectObject(dc, previous_font);
                SelectObject(dc, old);
            }
            if !hfont.is_null() {
                DeleteObject(hfont);
            }
            if !bitmap.is_null() {
                DeleteObject(bitmap);
            }
            DeleteDC(dc);
            result
        }
    }

    pub fn open_desktop_item(name: &Path) -> bool {
        use windows::{core::PCWSTR, Win32::UI::Shell::SHParseDisplayName};
        let name = wide(name);
        let mut pidl = null_mut();
        unsafe {
            if SHParseDisplayName(PCWSTR(name.as_ptr()), None, &mut pidl, 0, None).is_err() {
                return false;
            }
            let mut execute = SHELLEXECUTEINFOW {
                cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_IDLIST,
                lpIDList: pidl.cast(),
                nShow: SW_SHOWNORMAL,
                ..Default::default()
            };
            let ok = ShellExecuteExW(&mut execute) != 0;
            CoTaskMemFree(pidl.cast());
            ok
        }
    }

    pub(super) fn icon_bounds(image: &image::RgbaImage) -> Option<(u32, u32, u32, u32)> {
        let (mut left, mut top) = image.dimensions();
        let (mut right, mut bottom) = (0, 0);
        for (x, y, pixel) in image.enumerate_pixels() {
            if pixel[3] < 12 {
                continue;
            }
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + 1);
            bottom = bottom.max(y + 1);
        }
        (left < right && top < bottom).then(|| (left, top, right - left, bottom - top))
    }

    #[cfg(test)]
    pub(super) fn normalize_icon(
        raw: &image::RgbaImage,
        bounds: (u32, u32, u32, u32),
    ) -> image::RgbaImage {
        icon_source::fit(raw, bounds, 96)
    }

    fn bgra_icon(w: i32, h: i32, mut pixels: Vec<u8>) -> Option<image::RgbaImage> {
        let (rgba, _) = pixels.as_chunks_mut::<4>();
        let alpha = rgba.iter().any(|p| p[3] != 0);
        for p in rgba {
            p.swap(0, 2);
            if !alpha && p[..3] != [0, 0, 0] {
                p[3] = 255;
            }
            if p[3] > 0 && p[3] < 255 {
                let a = p[3] as u16;
                for v in &mut p[..3] {
                    *v = ((*v as u16 * 255 / a).min(255)) as u8;
                }
            }
        }
        image::RgbaImage::from_raw(w as u32, h as u32, pixels)
    }

    unsafe fn rasterize(icon: HICON, size: i32) -> Option<image::RgbaImage> {
        let size = size.clamp(16, 256);
        let dc = CreateCompatibleDC(null_mut());
        if dc.is_null() {
            return None;
        }
        let bitmap_info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: size,
                biHeight: -size,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = null_mut();
        let bitmap = CreateDIBSection(dc, &bitmap_info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        let mut result = None;
        if !bitmap.is_null() && !bits.is_null() {
            let old = SelectObject(dc, bitmap);
            let len = (size * size * 4) as usize;
            std::ptr::write_bytes(bits.cast::<u8>(), 0, len);
            if DrawIconEx(dc, 0, 0, icon, size, size, 0, null_mut(), DI_NORMAL) != 0 {
                GdiFlush();
                let pixels = std::slice::from_raw_parts(bits.cast::<u8>(), len).to_vec();
                result = bgra_icon(size, size, pixels);
            }
            SelectObject(dc, old);
        }
        if !bitmap.is_null() {
            DeleteObject(bitmap);
        }
        DeleteDC(dc);
        result
    }
}

#[cfg(not(windows))]
pub use other::*;

#[cfg(windows)]
#[test]
fn shell_icon_prefers_a_high_resolution_source() {
    let _com = win::Apartment::start();
    let fixture = tempfile::tempdir().unwrap();
    let text = fixture.path().join("测试文本.txt");
    std::fs::write(&text, b"example").unwrap();
    for (name, path) in [
        ("executable", std::env::current_exe().unwrap()),
        ("folder", fixture.path().to_owned()),
        ("text", text),
    ] {
        let icon = win::icon(&path).expect("shell icon");
        assert_eq!(icon.dimensions(), (96, 96));
        assert!(icon.pixels().any(|pixel| pixel[3] > 128));
        let (x, y, w, h) = win::icon_bounds(&icon).unwrap();
        assert!(w.max(h) >= 90, "{name} used an undersized icon");
        assert!((x * 2 + w).abs_diff(96) <= 1 && (y * 2 + h).abs_diff(96) <= 1);
        if let Some(dir) = std::env::var_os("GT_WIDGET_SNAPSHOTS") {
            std::fs::create_dir_all(&dir).unwrap();
            icon.save(PathBuf::from(dir).join(format!("shell-{name}.png")))
                .unwrap();
        }
    }
}

#[cfg(windows)]
#[test]
fn shell_icon_normalizes_transparent_padding_without_stretching() {
    let mut raw = image::RgbaImage::new(96, 96);
    for y in 4..10 {
        for x in 79..91 {
            raw.put_pixel(x, y, image::Rgba([36, 161, 244, 255]));
        }
    }
    let bounds = win::icon_bounds(&raw).unwrap();
    assert_eq!(bounds, (79, 4, 12, 6));
    let centered = win::normalize_icon(&raw, bounds);
    assert_eq!(win::icon_bounds(&centered), Some((2, 25, 92, 46)));
}

#[cfg(windows)]
#[test]
fn shell_desktop_label_renders_antialiased_pixels() {
    let _com = win::Apartment::start();
    let label = win::desktop_label("Agents Anywhere", "Segoe UI", 15, 95, 79).unwrap();
    assert!(label.pixels().any(|pixel| pixel[3] > 0));
    assert!(label.pixels().any(|pixel| pixel[3] < 255));
}

#[cfg(not(windows))]
mod other {
    use super::*;
    pub struct Apartment;
    impl Apartment {
        pub fn start() -> Self {
            Self
        }
    }
    pub fn icon_cache_path() -> Option<PathBuf> {
        None
    }
    pub fn desktop_root() -> Option<PathBuf> {
        None
    }
    pub fn shared_desktop_root() -> Option<PathBuf> {
        None
    }
    pub fn clock() -> LocalTime {
        LocalTime {
            day: 0,
            label: String::new(),
        }
    }
    pub fn screens() -> Vec<Screen> {
        vec![Screen::default()]
    }
    pub fn fit_settings(_: &slint::Window) {}
    pub fn configure_settings(_: &slint::Window) {}
    pub fn cursor() -> Option<Point> {
        None
    }
    pub fn left_button_down() -> bool {
        false
    }
    pub fn double_click_limits() -> (u32, i32, i32) {
        (500, 4, 4)
    }
    pub fn desktop_blank(_: Point) -> bool {
        false
    }
    pub fn under_cursor(_: &slint::Window, _: Point) -> bool {
        false
    }
    pub fn motion_allowed() -> bool {
        true
    }
    pub fn popup(_: &slint::Window, _: Option<isize>, _: &[(&str, &str)]) -> Option<String> {
        None
    }
    pub fn show_desktop() -> bool {
        false
    }
    pub fn open(_: &Path) -> bool {
        false
    }
    #[derive(Default)]
    pub struct IconSource;
    impl IconSource {
        pub fn placeholder(_: i32) -> Option<image::RgbaImage> {
            None
        }
        pub fn load(
            &mut self,
            _: &crate::icon_cache::IconFile<'_>,
            _: i32,
            _: bool,
            _: Option<&[u8]>,
        ) -> Option<image::RgbaImage> {
            None
        }
    }
    pub fn desktop_label(_: &str, _: &str, _: i32, _: i32, _: i32) -> Option<image::RgbaImage> {
        None
    }
    pub fn open_desktop_item(_: &Path) -> bool {
        false
    }
}
