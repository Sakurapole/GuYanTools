//! Desktop ownership for a host-created, non-activating Web component.
//! Only a Chromium window in the authenticated parent process is eligible.
use super::*;
use windows_sys::Win32::{
    Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
    System::{Diagnostics::ToolHelp::*, Threading::GetCurrentProcessId},
};

fn parent_pid() -> Option<u32> {
    unsafe {
        let h = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if h == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut e = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut found = Process32FirstW(h, &mut e);
        while found != 0 && e.th32ProcessID != GetCurrentProcessId() {
            found = Process32NextW(h, &mut e);
        }
        CloseHandle(h);
        (found != 0).then_some(e.th32ParentProcessID)
    }
}

pub(crate) fn anchor_web_card(raw: u64) -> bool {
    use std::sync::OnceLock;
    static PARENT: OnceLock<Option<u32>> = OnceLock::new();
    let Ok(raw) = usize::try_from(raw) else {
        return false;
    };
    let hwnd = raw as HWND;
    let Some(parent) = *PARENT.get_or_init(parent_pid) else {
        return false;
    };
    if hwnd.is_null() || parent == 0 {
        return false;
    }
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid != parent
            || crate::platform::class_name(hwnd) != "Chrome_WidgetWin_1"
            || (GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_CHILD) != 0
            || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_NOACTIVATE == 0
        {
            return false;
        }
        let host = desktop_host();
        if host.is_null() {
            return false;
        }
        if GetWindow(hwnd, GW_OWNER) != host {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, host as isize);
            if GetWindow(hwnd, GW_OWNER) != host {
                return false;
            }
        }
        SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOSIZE | SWP_NOMOVE | SWP_ASYNCWINDOWPOS,
        ) != 0
    }
}

#[test]
fn unrelated_or_invalid_windows_cannot_be_anchored() {
    assert!(!anchor_web_card(0));
    assert!(!anchor_web_card(unsafe { GetShellWindow() } as usize as u64));
}
