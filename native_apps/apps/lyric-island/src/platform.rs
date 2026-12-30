//! Window policy and output-device discovery are local to this trusted Windows UI.
use crate::{
    placement::{Fullscreen, Rect, Screen},
    settings::Point,
};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Output {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Devices {
    pub current: String,
    pub outputs: Vec<Output>,
}

/// Conservatively identifies a foreground process that is likely to be a game.
/// A full-screen rectangle alone is not enough because browsers, office apps and
/// media players can use the same geometry. The path rules cover common game
/// installation directories, while the executable and engine class rules cover
/// games that do not expose a useful installation directory. Unknown processes
/// stay visible.
pub(crate) fn looks_like_game_process(image_path: &str, class_name: &str, style: u32) -> bool {
    const WS_POPUP: u32 = 0x8000_0000;
    const WS_CAPTION: u32 = 0x00c0_0000;
    const WS_THICKFRAME: u32 = 0x0004_0000;

    let path = image_path.replace('/', "\\").to_ascii_lowercase();
    let executable = path.rsplit('\\').next().unwrap_or(path.as_str());
    let class = class_name.to_ascii_lowercase();
    let strong_path_hint = [
        "\\steamapps\\common\\",
        "\\epic games\\",
        "\\gog games\\",
        "\\ubisoft game launcher\\games\\",
        "\\riot games\\",
        "\\battle.net\\",
        "\\blizzard entertainment\\",
        "\\rockstar games\\",
        "\\ea games\\",
        "\\electronic arts\\",
        "\\bandai namco\\",
        "\\square enix\\",
        "\\capcom\\",
        "\\kuro games\\",
        "\\mihoyo\\",
        "\\hoyoverse\\",
        "\\netease\\",
        "\\perfect world\\",
        "\\garena\\",
    ]
    .iter()
    .any(|hint| path.contains(hint));
    let generic_path_hint = path.contains("\\games\\") || path.contains("\\game\\");
    let executable_hint = [
        "genshinimpact.exe",
        "starrail.exe",
        "zenlesszonezero.exe",
        "league of legends.exe",
        "valorant-win64-shipping.exe",
        "cs2.exe",
        "dota2.exe",
        "eldenring.exe",
        "overwatch.exe",
        "pubg.exe",
        "minecraft.exe",
    ]
    .contains(&executable);
    let launcher_process = [
        "steam.exe",
        "steamwebhelper.exe",
        "epicgameslauncher.exe",
        "riotclientservices.exe",
        "riotclientux.exe",
        "wegame.exe",
        "goggalaxy.exe",
        "ubisoftconnect.exe",
        "battle.net.exe",
        "mihoyolauncher.exe",
        "launcher.exe",
    ]
    .contains(&executable);
    let engine_class = ["unitywndclass", "unrealwindow", "cryengine", "godot_engine"]
        .iter()
        .any(|hint| class == *hint);
    let borderless =
        style & WS_CAPTION == 0 && ((style & WS_POPUP) != 0 || (style & WS_THICKFRAME) == 0);

    !launcher_process
        && (engine_class
            || executable_hint
            || ((strong_path_hint || generic_path_hint) && borderless))
}

#[cfg(test)]
mod tests {
    use super::looks_like_game_process;

    const WS_POPUP: u32 = 0x8000_0000;
    const WS_OVERLAPPEDWINDOW: u32 = 0x00cf_0000;

    #[test]
    fn recognizes_common_game_processes_but_keeps_normal_apps_visible() {
        assert!(looks_like_game_process(
            r"C:\Program Files (x86)\Steam\steamapps\common\Example Game\game.exe",
            "SDL_app",
            WS_POPUP,
        ));
        assert!(looks_like_game_process(
            r"D:\apps\game.exe",
            "UnityWndClass",
            WS_OVERLAPPEDWINDOW,
        ));
        assert!(looks_like_game_process(
            r"D:\games\valorant-win64-shipping.exe",
            "UnrealWindow",
            WS_POPUP,
        ));
        assert!(!looks_like_game_process(
            r"E:\Games\miHoYo Launcher\launcher.exe",
            "Chrome_WidgetWin_1",
            WS_POPUP,
        ));
        assert!(!looks_like_game_process(
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            "Chrome_WidgetWin_1",
            WS_POPUP,
        ));
        assert!(!looks_like_game_process(
            r"C:\Program Files\Netease\CloudMusic\cloudmusic.exe",
            "Chrome_WidgetWin_1",
            WS_OVERLAPPEDWINDOW,
        ));
    }
}

#[cfg(windows)]
pub use win::*;

#[cfg(windows)]
mod win {
    use super::*;
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use slint::winit_030::{
        winit::{platform::windows::WindowExtWindows, window::WindowLevel},
        WinitWindowAccessor,
    };
    use std::{
        mem::size_of,
        ptr::{null, null_mut},
    };
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HWND, POINT, RECT},
        Graphics::Gdi::*,
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::{Controls::Dialogs::*, HiDpi::*, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    };

    fn string(buf: &[u16]) -> String {
        String::from_utf16_lossy(&buf[..buf.iter().position(|&u| u == 0).unwrap_or(buf.len())])
    }

    pub fn screens() -> Vec<Screen> {
        unsafe extern "system" fn visit(
            monitor: HMONITOR,
            _: HDC,
            _: *mut RECT,
            data: isize,
        ) -> i32 {
            let list = &mut *(data as *mut Vec<Screen>);
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
            if GetMonitorInfoW(monitor, &mut info.monitorInfo) != 0 {
                let r = info.monitorInfo.rcMonitor;
                let mut dx = 96;
                let mut dy = 96;
                let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
                if r.right > r.left && r.bottom > r.top {
                    list.push(Screen {
                        id: string(&info.szDevice),
                        primary: info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
                        area: Rect {
                            x: r.left,
                            y: r.top,
                            width: r.right - r.left,
                            height: r.bottom - r.top,
                        },
                        scale: dx.max(96) as f32 / 96.,
                    });
                }
            }
            1
        }
        let mut list: Vec<Screen> = Vec::new();
        // The callback is synchronous; no monitor handle outlives enumeration.
        unsafe {
            EnumDisplayMonitors(
                null_mut(),
                null(),
                Some(visit),
                &mut list as *mut _ as isize,
            )
        };
        if list.is_empty() {
            list.push(Screen::default())
        }
        list.sort_by_key(|s| (!s.primary, s.id.clone()));
        list
    }

    pub fn cursor() -> Option<Point> {
        let mut pt = POINT::default();
        (unsafe { GetCursorPos(&mut pt) } != 0).then_some(Point { x: pt.x, y: pt.y })
    }

    pub fn pressed() -> bool {
        unsafe { GetAsyncKeyState(VK_LBUTTON as i32) < 0 }
    }

    pub fn reduced_motion() -> bool {
        let mut enabled = 1i32;
        // Windows writes one BOOL for SPI_GETCLIENTAREAANIMATION.
        unsafe {
            SystemParametersInfoW(
                SPI_GETCLIENTAREAANIMATION,
                0,
                std::ptr::addr_of_mut!(enabled).cast(),
                0,
            ) != 0
                && enabled == 0
        }
    }

    fn process_image_path(pid: u32) -> String {
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if process.is_null() {
            return String::new();
        }
        let mut buffer = [0u16; 32_768];
        let mut length = buffer.len() as u32;
        let ok = unsafe {
            QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                buffer.as_mut_ptr(),
                &mut length,
            ) != 0
        };
        unsafe { CloseHandle(process) };
        if ok {
            String::from_utf16_lossy(&buffer[..length as usize])
        } else {
            String::new()
        }
    }

    pub fn fullscreen(screen: &Screen) -> Fullscreen {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return Fullscreen::No;
            }
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if hwnd == GetShellWindow()
                || hwnd == GetDesktopWindow()
                || pid == std::process::id()
                || IsIconic(hwnd) != 0
            {
                return Fullscreen::No;
            }
            let a = screen.area;
            let mut r = RECT::default();
            if GetWindowRect(hwnd, &mut r) == 0
                || r.left > a.x
                || r.top > a.y
                || r.right < a.x + a.width
                || r.bottom < a.y + a.height
            {
                return Fullscreen::No;
            }
            let mut class = [0u16; 64];
            GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
            let class_name = string(&class);
            if matches!(class_name.as_str(), "WorkerW" | "Progman" | "Shell_TrayWnd") {
                return Fullscreen::No;
            }
            let mut title = [0u16; 512];
            GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32);
            let title = string(&title);
            if title.contains("歌词")
                || title.contains("歌詞")
                || title.to_ascii_lowercase().contains("lyrics")
            {
                Fullscreen::Lyrics
            } else if looks_like_game_process(
                &process_image_path(pid),
                &class_name,
                GetWindowLongW(hwnd, GWL_STYLE) as u32,
            ) {
                Fullscreen::Game
            } else {
                Fullscreen::No
            }
        }
    }

    fn handle(window: &slint::Window) -> HWND {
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

    pub fn configure(window: &slint::Window, docked: bool) {
        window.with_winit_window(|w| {
            w.set_skip_taskbar(true);
            w.set_window_level(WindowLevel::AlwaysOnTop);
            let _ = w.set_cursor_hittest(!docked);
        });
        let hwnd = handle(window);
        if hwnd.is_null() {
            return;
        }
        unsafe {
            let style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            SetWindowLongW(
                hwnd,
                GWL_EXSTYLE,
                ((style | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) & !WS_EX_APPWINDOW) as i32,
            );
        }
    }

    pub fn maintain_topmost(window: &slint::Window, rect: Rect) {
        let hwnd = handle(window);
        if hwnd.is_null() {
            return;
        }
        // Submit Topmost placement on every visible frame. Winit updates its
        // flags asynchronously, and host-window activation can otherwise leave
        // this HWND in the normal Z-order. NOACTIVATE preserves user focus.
        unsafe {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                rect.x,
                rect.y,
                rect.width,
                rect.height,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }

    pub fn move_island(window: &slint::Window, r: Rect) {
        let hwnd = handle(window);
        if hwnd.is_null() {
            return;
        }
        unsafe {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                r.x,
                r.y,
                r.width,
                r.height,
                SWP_NOACTIVATE,
            )
        };
    }

    pub fn menu(window: &slint::Window) -> Option<&'static str> {
        let hwnd = handle(window);
        let pt = cursor()?;
        if hwnd.is_null() {
            return None;
        }
        unsafe {
            let menu = CreatePopupMenu();
            if menu.is_null() {
                return None;
            }
            for (id, label) in [(1, "词岛设置"), (2, "吸附到屏幕顶部"), (3, "关闭灵动词岛")]
            {
                let wide: Vec<_> = label.encode_utf16().chain([0]).collect();
                AppendMenuW(menu, MF_STRING, id, wide.as_ptr());
            }
            let id = TrackPopupMenu(
                menu,
                TPM_RETURNCMD | TPM_RIGHTBUTTON,
                pt.x,
                pt.y,
                0,
                hwnd,
                null(),
            );
            DestroyMenu(menu);
            match id {
                1 => Some("settings"),
                2 => Some("dock"),
                3 => Some("off"),
                _ => None,
            }
        }
    }

    pub fn choose_font(window: &slint::Window, current: &str) -> Option<String> {
        let mut font = LOGFONTW::default();
        for (target, code) in font
            .lfFaceName
            .iter_mut()
            .take(31)
            .zip(current.encode_utf16())
        {
            *target = code;
        }
        let mut dialog = CHOOSEFONTW {
            lStructSize: size_of::<CHOOSEFONTW>() as u32,
            hwndOwner: handle(window),
            lpLogFont: &mut font,
            Flags: CF_SCREENFONTS | CF_NOSIZESEL | CF_NOSTYLESEL | CF_INITTOLOGFONTSTRUCT,
            ..Default::default()
        };
        (unsafe { ChooseFontW(&mut dialog) } != 0).then(|| string(&font.lfFaceName))
    }

    pub fn choose_color(window: &slint::Window, current: u32) -> Option<u32> {
        let mut custom = [0xffffff; 16];
        let mut dialog = CHOOSECOLORW {
            lStructSize: size_of::<CHOOSECOLORW>() as u32,
            hwndOwner: handle(window),
            rgbResult: current.swap_bytes() >> 8,
            lpCustColors: custom.as_mut_ptr(),
            Flags: CC_RGBINIT | CC_FULLOPEN,
            ..Default::default()
        };
        (unsafe { ChooseColorW(&mut dialog) } != 0).then(|| dialog.rgbResult.swap_bytes() >> 8)
    }

    pub fn open_preview() -> Option<std::path::PathBuf> {
        use std::{ffi::OsString, os::windows::ffi::OsStringExt};
        let mut path = vec![0u16; 32768];
        let filter: Vec<_> = "LRC (*.lrc)\0*.lrc\0\0".encode_utf16().collect();
        let mut dialog = OPENFILENAMEW {
            lStructSize: size_of::<OPENFILENAMEW>() as u32,
            lpstrFilter: filter.as_ptr(),
            lpstrFile: path.as_mut_ptr(),
            nMaxFile: path.len() as u32,
            Flags: OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER,
            ..Default::default()
        };
        if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
            return None;
        }
        Some(OsString::from_wide(&path[..path.iter().position(|&c| c == 0)?]).into())
    }

    pub fn devices() -> Result<Devices, &'static str> {
        use windows::{
            Devices::Enumeration::{DeviceClass, DeviceInformation},
            Media::Devices::{AudioDeviceRole, MediaDevice},
            Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        };
        fn query() -> windows::core::Result<Devices> {
            let current = MediaDevice::GetDefaultAudioRenderId(AudioDeviceRole::Default)
                .map(|s| s.to_string_lossy())
                .unwrap_or_default();
            let list =
                DeviceInformation::FindAllAsyncDeviceClass(DeviceClass::AudioRender)?.join()?;
            let mut outputs = Vec::new();
            for index in 0..list.Size()? {
                let device = list.GetAt(index)?;
                let id = device.Id()?.to_string_lossy();
                if !id.is_empty() {
                    outputs.push(Output {
                        id,
                        name: device.Name()?.to_string_lossy(),
                    });
                }
            }
            outputs.sort_by_key(|o| (o.id != current, o.name.clone()));
            Ok(Devices { current, outputs })
        }
        // Runs on a worker thread. Each successful RoInitialize needs one release.
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(|_| "无法连接音频服务")?;
        let result = query().map_err(|_| "读取输出设备失败，请刷新");
        unsafe { RoUninitialize() };
        result
    }
}

#[cfg(not(windows))]
pub use portable::*;
#[cfg(not(windows))]
mod portable {
    use super::*;
    pub fn screens() -> Vec<Screen> {
        vec![Screen::default()]
    }
    pub fn cursor() -> Option<Point> {
        None
    }
    pub fn pressed() -> bool {
        false
    }
    pub fn fullscreen(_: &Screen) -> Fullscreen {
        Fullscreen::No
    }
    pub fn configure(_: &slint::Window, _: bool) {}
    pub fn reduced_motion() -> bool {
        false
    }
    pub fn maintain_topmost(_: &slint::Window, _: Rect) {}
    pub fn move_island(window: &slint::Window, r: Rect) {
        window.set_size(slint::PhysicalSize::new(r.width as u32, r.height as u32));
        window.set_position(slint::PhysicalPosition::new(r.x, r.y));
    }
    pub fn menu(_: &slint::Window) -> Option<&'static str> {
        None
    }
    pub fn choose_font(_: &slint::Window, _: &str) -> Option<String> {
        None
    }
    pub fn choose_color(_: &slint::Window, _: u32) -> Option<u32> {
        None
    }
    pub fn open_preview() -> Option<std::path::PathBuf> {
        None
    }
    pub fn devices() -> Result<Devices, &'static str> {
        Ok(Devices::default())
    }
}
