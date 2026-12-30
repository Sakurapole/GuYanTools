use std::io;
use std::process::ExitCode;
use std::ptr::{null, null_mut};
use windows_sys::core::w;
use windows_sys::Win32::Foundation::LPARAM;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, SC_MONITORPOWER, WM_SYSCOMMAND, WS_POPUP,
};

const DISPLAY_POWER_OFF: LPARAM = 2;

fn turn_display_off() -> io::Result<()> {
    // Use this process's own hidden window to issue the system command.
    let window = unsafe {
        CreateWindowExW(
            0,
            w!("STATIC"),
            null(),
            WS_POPUP,
            0,
            0,
            0,
            0,
            null_mut(),
            null_mut(),
            GetModuleHandleW(null()),
            null(),
        )
    };
    if window.is_null() {
        return Err(io::Error::last_os_error());
    }

    unsafe {
        DefWindowProcW(
            window,
            WM_SYSCOMMAND,
            SC_MONITORPOWER as usize,
            DISPLAY_POWER_OFF,
        );
        DestroyWindow(window);
    }
    Ok(())
}

fn main() -> ExitCode {
    if std::env::args_os().nth(1).is_some() {
        eprintln!("screen-off does not take arguments");
        return ExitCode::from(2);
    }

    match turn_display_off() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("Failed to create a window for the display power request: {error}");
            ExitCode::FAILURE
        }
    }
}
