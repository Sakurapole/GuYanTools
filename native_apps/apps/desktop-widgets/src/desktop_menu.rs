//! Optional Explorer background menu. Commands can only signal a running
//! instance in the same Windows session. No command file survives a restart.
#[cfg(windows)]
pub use win::*;

#[cfg(windows)]
mod win {
    use std::{
        ffi::OsStr,
        os::windows::ffi::OsStrExt,
        ptr::{null, null_mut},
    };
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE, WAIT_OBJECT_0},
        System::{Registry::*, Threading::*},
        UI::WindowsAndMessaging::AllowSetForegroundWindow,
    };

    #[cfg(not(test))]
    const ROOT: &str = r"Software\Classes\DesktopBackground\Shell\GuYanToolsDesktopWidgets";
    #[cfg(not(test))]
    const COMMANDS: &str = r"Software\Classes\GuYanTools.DesktopWidgets.Commands";
    // The test keys have no Shell association. Exercise the real registry API
    // without replacing the user's live context menu.
    #[cfg(test)]
    const ROOT: &str = r"Software\GuYanToolsDesktopWidgetsMenuTest";
    #[cfg(test)]
    const COMMANDS: &str = r"Software\GuYanToolsDesktopWidgetsCommandsTest";
    const VERBS: [(&str, &str); 3] = [
        ("create-box", "新建收纳盒"),
        ("manage", "管理桌面组件"),
        ("toggle", "显示或隐藏桌面组件"),
    ];

    fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
        value.as_ref().encode_wide().chain([0]).collect()
    }
    fn owner_name() -> Vec<u16> {
        // Keep the old receiver's first event as the session ownership guard.
        #[cfg(not(test))]
        let verb = "create-box";
        #[cfg(test)]
        let verb = format!("test.{}.owner", std::process::id());
        wide(format!(r"Local\GuYanTools.DesktopWidgets.{verb}"))
    }

    fn name(verb: &str, pid: u32) -> Vec<u16> {
        wide(format!(r"Local\GuYanTools.DesktopWidgets.{pid}.{verb}"))
    }

    // current_exe() may return a verbatim path. CreateProcess accepts it,
    // while Explorer's command resolution fails before launching the helper.
    fn shell_path(path: &str) -> String {
        if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{unc}")
        } else {
            path.strip_prefix(r"\\?\").unwrap_or(path).to_owned()
        }
    }

    fn in_use() -> bool {
        unsafe {
            let handle = OpenEventW(EVENT_MODIFY_STATE, 0, owner_name().as_ptr());
            if handle.is_null() {
                return false;
            }
            CloseHandle(handle);
            true
        }
    }

    pub fn emit(verb: &str, pid: u32) -> bool {
        if pid == 0 || pid == u32::MAX || !VERBS.iter().any(|(key, _)| *key == verb) {
            return false;
        }
        unsafe {
            let handle = OpenEventW(EVENT_MODIFY_STATE, 0, name(verb, pid).as_ptr());
            if handle.is_null() {
                return false;
            }
            if verb == "manage" {
                AllowSetForegroundWindow(pid);
            }
            let sent = SetEvent(handle);
            CloseHandle(handle);
            sent != 0
        }
    }

    fn set(path: &str, key: &str, value: &str) -> Result<(), String> {
        let v = wide(value);
        let status = unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                wide(path).as_ptr(),
                wide(key).as_ptr(),
                REG_SZ,
                v.as_ptr().cast(),
                (v.len() * 2) as u32,
            )
        };
        (status == 0)
            .then_some(())
            .ok_or_else(|| format!("注册桌面菜单失败（{status}）"))
    }

    fn refresh() {
        #[cfg(not(test))]
        use windows_sys::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};
        #[cfg(not(test))]
        unsafe {
            SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, null(), null());
        }
    }

    fn remove() {
        unsafe {
            let root = RegDeleteTreeW(HKEY_CURRENT_USER, wide(ROOT).as_ptr());
            let commands = RegDeleteTreeW(HKEY_CURRENT_USER, wide(COMMANDS).as_ptr());
            if root == 0 || commands == 0 {
                refresh();
            }
        }
    }

    // Only the active host session owns these keys. In particular a preview or
    // a --desktop-menu helper never creates a Menu or unregisters anything.
    pub struct Menu {
        owner: HANDLE,
        events: Vec<(&'static str, HANDLE)>,
    }

    impl Menu {
        pub fn register() -> Result<Self, String> {
            Self::register_for(&std::env::current_exe().map_err(|_| "无法定位桌面组件程序")?)
        }

        pub(crate) fn register_for(exe: &std::path::Path) -> Result<Self, String> {
            let exe = shell_path(exe.to_str().ok_or("程序路径无法注册到桌面菜单")?);
            let pid = std::process::id();
            let guard = owner_name();
            let owner = unsafe { CreateEventW(null(), 0, 0, guard.as_ptr()) };
            if owner.is_null() {
                return Err("创建桌面菜单通信事件失败".into());
            }
            if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
                unsafe {
                    CloseHandle(owner);
                }
                return Err("另一个桌面组件实例正在使用右键菜单".into());
            }
            let mut menu = Self {
                owner,
                events: Vec::new(),
            };
            remove();
            for (index, (verb, title)) in VERBS.iter().enumerate() {
                let handle = unsafe { CreateEventW(null(), 0, 0, name(verb, pid).as_ptr()) };
                if handle.is_null() {
                    return Err("创建桌面菜单通信事件失败".into());
                }
                menu.events.push((verb, handle));
                let sub = format!(r"{COMMANDS}\shell\{index}-{verb}");
                set(&sub, "MUIVerb", title)?;
                set(
                    &format!(r"{sub}\command"),
                    "",
                    &format!("\"{exe}\" --desktop-menu {verb} {pid}"),
                )?;
            }
            set(ROOT, "MUIVerb", "桌面组件")?;
            set(
                ROOT,
                "ExtendedSubCommandsKey",
                "GuYanTools.DesktopWidgets.Commands",
            )?;
            refresh();
            Ok(menu)
        }

        pub fn take(&self) -> Option<&'static str> {
            self.events.iter().find_map(|&(key, handle)| {
                (unsafe { WaitForSingleObject(handle, 0) } == WAIT_OBJECT_0).then_some(key)
            })
        }
    }

    impl Drop for Menu {
        fn drop(&mut self) {
            remove();
            for (_, handle) in self.events.drain(..) {
                unsafe {
                    CloseHandle(handle);
                }
            }
            unsafe {
                CloseHandle(self.owner);
            }
        }
    }

    pub fn clean_previous() {
        if in_use() {
            return;
        }
        let mut size = 0;
        // A crash of the old menu bridge may have left these app-specific keys.
        if unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                wide(ROOT).as_ptr(),
                wide("MUIVerb").as_ptr(),
                RRF_RT_REG_SZ,
                null_mut(),
                null_mut(),
                &mut size,
            )
        } == 0
        {
            remove();
        }
    }

    #[cfg(test)]
    pub static TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[cfg(test)]
    pub fn launch_test_verb(verb: &str, target: &std::path::Path) {
        use windows_sys::Win32::UI::Shell::*;
        let index = VERBS.iter().position(|&(v, _)| v == verb).unwrap();
        let verb = wide(format!("{index}-{verb}"));
        let file = wide(target);
        unsafe {
            let mut key = null_mut();
            assert_eq!(
                RegOpenKeyExW(
                    HKEY_CURRENT_USER,
                    wide(COMMANDS).as_ptr(),
                    0,
                    KEY_READ,
                    &mut key
                ),
                0
            );
            // ShellExecute resolves the actual verb from an unassociated test
            // key. In particular this covers paths that CreateProcess accepts
            // but Explorer rejects with ERROR_ACCESS_DENIED.
            let mut info = SHELLEXECUTEINFOW {
                cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                fMask: SEE_MASK_CLASSKEY
                    | SEE_MASK_NOCLOSEPROCESS
                    | SEE_MASK_NOASYNC
                    | SEE_MASK_FLAG_NO_UI,
                hkeyClass: key,
                lpVerb: verb.as_ptr(),
                lpFile: file.as_ptr(),
                nShow: 1,
                ..Default::default()
            };
            let ok = ShellExecuteExW(&mut info);
            let err = std::io::Error::last_os_error();
            RegCloseKey(key);
            assert_ne!(ok, 0, "{err}");
            assert!(!info.hProcess.is_null());
            let wait = WaitForSingleObject(info.hProcess, 5000);
            let mut exit = u32::MAX;
            GetExitCodeProcess(info.hProcess, &mut exit);
            CloseHandle(info.hProcess);
            assert_eq!(wait, WAIT_OBJECT_0);
            assert_eq!(exit, 0);
        }
    }

    #[test]
    fn menu_registers_only_known_verbs_and_cleanup_is_session_scoped() {
        let _guard = TEST_LOCK.lock().unwrap();
        let pid = std::process::id();
        assert_eq!(shell_path(r"\\?\C:\应用 1\app.exe"), r"C:\应用 1\app.exe");
        assert_eq!(
            shell_path(r"\\?\UNC\server\dir\app.exe"),
            r"\\server\dir\app.exe"
        );
        fn read(path: &str, key: &str) -> Option<String> {
            let mut value = [0u16; 2048];
            let mut bytes = std::mem::size_of_val(&value) as u32;
            let status = unsafe {
                RegGetValueW(
                    HKEY_CURRENT_USER,
                    wide(path).as_ptr(),
                    wide(key).as_ptr(),
                    RRF_RT_REG_SZ,
                    null_mut(),
                    value.as_mut_ptr().cast(),
                    &mut bytes,
                )
            };
            (status == 0)
                .then(|| String::from_utf16_lossy(&value[..(bytes as usize / 2).saturating_sub(1)]))
        }
        let menu = Menu::register().unwrap();
        assert!(Menu::register().is_err());
        clean_previous();
        assert_eq!(
            read(ROOT, "ExtendedSubCommandsKey").as_deref(),
            Some("GuYanTools.DesktopWidgets.Commands")
        );
        assert!(!emit("arbitrary", pid));
        assert!(!emit("manage", 0));
        for (index, (verb, _)) in VERBS.iter().enumerate() {
            let path = format!(r"{COMMANDS}\shell\{index}-{verb}\command");
            let command = read(&path, "").unwrap();
            assert!(!command.contains(r"\\?\"));
            assert!(command.ends_with(&format!("\" --desktop-menu {verb} {pid}")));
            assert!(emit(verb, pid));
            assert_eq!(menu.take(), Some(*verb));
            assert!(menu.take().is_none());
        }
        drop(menu);
        assert!(read(ROOT, "MUIVerb").is_none());
        assert!(!emit("manage", pid));
    }
}

#[cfg(not(windows))]
pub struct Menu;
#[cfg(not(windows))]
impl Menu {
    pub fn register() -> Result<Self, String> {
        Err("仅支持 Windows 桌面菜单".into())
    }
    pub fn take(&self) -> Option<&'static str> {
        None
    }
}
#[cfg(not(windows))]
pub fn clean_previous() {}
#[cfg(not(windows))]
pub fn emit(_: &str, _: u32) -> bool {
    false
}
