//! Build a Windows Shell menu for the exact files selected in the card.
use crate::placement::Point;
use std::{
    mem::size_of,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    ptr::null_mut,
};
use windows::{
    core::{Interface, PCSTR, PCWSTR},
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
        System::Com::CoTaskMemFree,
        UI::{
            Shell::{
                BHID_SFUIObject, Common::ITEMIDLIST, DefSubclassProc, IContextMenu, IContextMenu2,
                IContextMenu3, IShellFolder, RemoveWindowSubclass, SHBindToParent,
                SHCreateShellItemArrayFromIDLists, SHParseDisplayName, SetWindowSubclass,
                CMF_EXTENDEDVERBS, CMF_NORMAL, CMIC_MASK_PTINVOKE, CMINVOKECOMMANDINFOEX,
                SEE_MASK_UNICODE,
            },
            WindowsAndMessaging::HMENU,
        },
    },
};
use windows_sys::Win32::UI::{
    Input::KeyboardAndMouse::{GetKeyState, VK_SHIFT},
    WindowsAndMessaging::{
        AppendMenuW, CreatePopupMenu, DestroyMenu, TrackPopupMenu, MF_SEPARATOR, MF_STRING,
        SW_SHOWNORMAL, TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_DRAWITEM, WM_INITMENUPOPUP,
        WM_MEASUREITEM, WM_MENUCHAR,
    },
};

const FIRST_SHELL_COMMAND: u32 = 1;
const LAST_SHELL_COMMAND: u32 = 0x6fff;
const FIRST_PLUGIN_COMMAND: usize = 0x7000;

struct Pidl(*mut ITEMIDLIST);
impl Drop for Pidl {
    fn drop(&mut self) {
        unsafe { CoTaskMemFree(Some(self.0.cast())) }
    }
}

struct Popup(HMENU);
impl Drop for Popup {
    fn drop(&mut self) {
        unsafe { DestroyMenu(self.0 .0) };
    }
}

struct MenuHandler {
    v2: Option<IContextMenu2>,
    v3: Option<IContextMenu3>,
}

unsafe extern "system" fn forward_menu_message(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    _: usize,
    data: usize,
) -> LRESULT {
    let handler = &*(data as *const MenuHandler);
    if matches!(
        msg,
        WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM | WM_MENUCHAR
    ) && (!matches!(msg, WM_DRAWITEM | WM_MEASUREITEM) || wp.0 == 0)
    {
        let mut result = LRESULT(0);
        if handler
            .v3
            .as_ref()
            .is_some_and(|menu| menu.HandleMenuMsg2(msg, wp, lp, Some(&mut result)).is_ok())
        {
            return result;
        }
        if msg != WM_MENUCHAR
            && handler
                .v2
                .as_ref()
                .is_some_and(|menu| menu.HandleMenuMsg(msg, wp, lp).is_ok())
        {
            return LRESULT(1);
        }
    }
    DefSubclassProc(hwnd, msg, wp, lp)
}

struct Subclass<'a> {
    hwnd: HWND,
    handler: &'a MenuHandler,
}
impl Drop for Subclass<'_> {
    fn drop(&mut self) {
        unsafe {
            let _ = RemoveWindowSubclass(
                self.hwnd,
                Some(forward_menu_message),
                self.handler as *const _ as usize,
            );
        }
    }
}

fn parse(path: &Path) -> Result<Pidl, &'static str> {
    let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    if name.len() < 2 || name[..name.len() - 1].contains(&0) {
        return Err("无法定位这个文件");
    }
    unsafe {
        let mut absolute = Pidl(null_mut());
        SHParseDisplayName(PCWSTR(name.as_ptr()), None, &mut absolute.0, 0, None)
            .map_err(|_| "无法找到这个文件，请刷新后重试")?;
        Ok(absolute)
    }
}

fn create(
    owner: HWND,
    paths: &[&Path],
    flags: u32,
) -> Result<(Popup, IContextMenu, u32), &'static str> {
    if !same_folder(paths.iter().copied()) {
        return Err("所选项目来自不同目录");
    }
    let items = paths
        .iter()
        .map(|path| parse(path))
        .collect::<Result<Vec<_>, _>>()?;
    unsafe {
        let shell: IContextMenu = match items.as_slice() {
            [] => return Err("未选择文件"),
            [absolute] => {
                let mut child = null_mut();
                let folder: IShellFolder = SHBindToParent(absolute.0, Some(&mut child))
                    .map_err(|_| "无法打开文件的 Shell 目录")?;
                folder.GetUIObjectOf(owner, &[child], None)
            }
            _ => {
                // BHID_SFUIObject requires a flat selection. Never reduce a
                // multi-item request to a context menu for the first file.
                let ids = items
                    .iter()
                    .map(|item| item.0.cast_const())
                    .collect::<Vec<_>>();
                let files = SHCreateShellItemArrayFromIDLists(&ids)
                    .map_err(|_| "无法定位所选项目，请刷新后重试")?;
                files.BindToHandler(None, &BHID_SFUIObject)
            }
        }
        .map_err(|_| "无法读取 Windows 文件菜单")?;
        let menu = Popup(HMENU(CreatePopupMenu()));
        if menu.0.is_invalid() {
            return Err("无法创建 Windows 文件菜单");
        }
        let result =
            shell.QueryContextMenu(menu.0, 0, FIRST_SHELL_COMMAND, LAST_SHELL_COMMAND, flags);
        result.ok().map_err(|_| "无法生成 Windows 文件菜单")?;
        // A successful HRESULT returns the number of command IDs reserved.
        let count = result.0 as u32 & 0xffff;
        if count == 0 || count > LAST_SHELL_COMMAND - FIRST_SHELL_COMMAND + 1 {
            return Err("Windows 未提供有效的文件菜单");
        }
        Ok((menu, shell, count))
    }
}

pub fn same_folder<'a>(mut paths: impl Iterator<Item = &'a Path>) -> bool {
    let Some(first) = paths.next() else {
        return false;
    };
    paths.all(|p| p.parent() == first.parent())
}

pub fn open(
    owner: isize,
    paths: &[PathBuf],
    point: Point,
    extras: &[(&str, &str)],
) -> Result<Option<usize>, &'static str> {
    if paths.is_empty() || paths.iter().any(|path| !path.is_absolute()) {
        return Err("无法定位这个文件");
    }
    show(
        owner,
        &paths.iter().map(PathBuf::as_path).collect::<Vec<_>>(),
        point,
        extras,
    )
}

pub fn open_desktop(owner: isize, parsing_name: &Path, point: Point) -> Result<(), &'static str> {
    show(owner, &[parsing_name], point, &[]).map(|_| ())
}

fn show(
    owner: isize,
    paths: &[&Path],
    point: Point,
    extras: &[(&str, &str)],
) -> Result<Option<usize>, &'static str> {
    let owner = HWND(owner as _);
    let flags = CMF_NORMAL
        | if unsafe { GetKeyState(i32::from(VK_SHIFT)) } < 0 {
            CMF_EXTENDEDVERBS
        } else {
            0
        };
    let (menu, shell, count) = create(owner, paths, flags)?;
    if !extras.is_empty() {
        unsafe { AppendMenuW(menu.0 .0, MF_SEPARATOR, 0, std::ptr::null()) };
        for (i, (_, label)) in extras.iter().enumerate() {
            let label: Vec<_> = label.encode_utf16().chain([0]).collect();
            unsafe {
                AppendMenuW(
                    menu.0 .0,
                    MF_STRING,
                    FIRST_PLUGIN_COMMAND + i,
                    label.as_ptr(),
                )
            };
        }
    }

    let handler = MenuHandler {
        v2: shell.cast().ok(),
        v3: shell.cast().ok(),
    };
    let command = unsafe {
        let id = &handler as *const _ as usize;
        let _subclass = if handler.v2.is_some() || handler.v3.is_some() {
            if !SetWindowSubclass(owner, Some(forward_menu_message), id, id).as_bool() {
                return Err("无法转发 Windows 文件菜单消息");
            }
            Some(Subclass {
                hwnd: owner,
                handler: &handler,
            })
        } else {
            None
        };
        TrackPopupMenu(
            menu.0 .0,
            TPM_RETURNCMD | TPM_RIGHTBUTTON,
            point.x,
            point.y,
            0,
            owner.0,
            std::ptr::null(),
        ) as u32
    };
    if let Some(index) = (command as usize).checked_sub(FIRST_PLUGIN_COMMAND) {
        return Ok((index < extras.len()).then_some(index));
    }
    if let Some(offset) = command
        .checked_sub(FIRST_SHELL_COMMAND)
        .filter(|&n| n < count)
    {
        let info = CMINVOKECOMMANDINFOEX {
            cbSize: size_of::<CMINVOKECOMMANDINFOEX>() as u32,
            fMask: SEE_MASK_UNICODE | CMIC_MASK_PTINVOKE,
            hwnd: owner,
            lpVerb: PCSTR(offset as usize as _),
            lpVerbW: PCWSTR(offset as usize as _),
            nShow: SW_SHOWNORMAL,
            ptInvoke: POINT {
                x: point.x,
                y: point.y,
            },
            ..Default::default()
        };
        unsafe { shell.InvokeCommand((&info as *const CMINVOKECOMMANDINFOEX).cast()) }
            .map_err(|_| "Windows 未能执行所选操作")?;
    }
    Ok(None)
}

#[test]
fn shell_populates_a_menu_for_a_unicode_file() {
    let _ole = crate::platform::Ole::start();
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("右键菜单.txt");
    std::fs::write(&file, "fixture").unwrap();
    let (menu, _, count) = create(HWND::default(), &[&file], CMF_NORMAL).unwrap();
    assert!(count > 1);
    assert!(
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetMenuItemCount(menu.0 .0) } > 1
    );
    let second = dir.path().join("第二项.txt");
    let nested = dir.path().join("映射目录");
    std::fs::create_dir(&nested).unwrap();
    let third = nested.join("第三项.txt");
    std::fs::write(&second, "untouched").unwrap();
    std::fs::write(&third, "untouched").unwrap();
    let (_, _, count) = create(HWND::default(), &[&file, &second], CMF_NORMAL).unwrap();
    assert!(count > 1);
    assert_eq!(
        create(HWND::default(), &[&file, &third], CMF_NORMAL).err(),
        Some("所选项目来自不同目录")
    );
    assert_eq!(std::fs::read_to_string(&second).unwrap(), "untouched");
    assert_eq!(std::fs::read_to_string(&third).unwrap(), "untouched");
    assert!(create(
        HWND::default(),
        &[&file, &dir.path().join("removed.txt")],
        CMF_NORMAL
    )
    .is_err());
    assert_eq!(std::fs::read_to_string(file).unwrap(), "fixture");
}

#[test]
#[ignore = "requires an interactive Windows session for the native menu loop"]
fn native_file_menu_can_open_and_dismiss_on_a_nonactivating_owner() {
    use std::{cell::Cell, ptr::null};
    use windows_sys::{
        core::w,
        Win32::{
            Foundation::HWND,
            System::{LibraryLoader::GetModuleHandleW, Threading::GetCurrentThreadId},
            UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, EndMenu, GetGUIThreadInfo, KillTimer, SetTimer,
                ShowWindow, GUITHREADINFO, GUI_POPUPMENUMODE, SW_SHOWNOACTIVATE, WS_EX_NOACTIVATE,
                WS_EX_TOOLWINDOW, WS_POPUP,
            },
        },
    };
    thread_local! { static SAW_POPUP: Cell<bool> = const { Cell::new(false) }; }

    unsafe extern "system" fn cancel(hwnd: HWND, _: u32, _: usize, _: u32) {
        let mut info = GUITHREADINFO {
            cbSize: size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        let shown = GetGUIThreadInfo(GetCurrentThreadId(), &mut info) != 0
            && info.flags & GUI_POPUPMENUMODE != 0
            && info.hwndMenuOwner == hwnd;
        SAW_POPUP.set(shown);
        EndMenu();
    }

    let _ole = crate::platform::Ole::start();
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("测试原生菜单.txt");
    std::fs::write(&file, "fixture").unwrap();
    let point = crate::platform::cursor().unwrap();
    unsafe {
        let hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            w!("STATIC"),
            null(),
            WS_POPUP,
            point.x,
            point.y,
            1,
            1,
            null_mut(),
            null_mut(),
            GetModuleHandleW(null()),
            null(),
        );
        assert!(!hwnd.is_null());
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let timer = SetTimer(hwnd, 1, 200, Some(cancel));
        assert_ne!(timer, 0);
        let outcome = open(
            hwnd as isize,
            std::slice::from_ref(&file),
            point,
            &[("location", "打开所在目录")],
        );
        KillTimer(hwnd, timer);
        DestroyWindow(hwnd);
        assert_eq!(outcome, Ok(None));
        assert!(
            SAW_POPUP.get(),
            "Windows entered popup menu mode for the test window"
        );
    }
}
