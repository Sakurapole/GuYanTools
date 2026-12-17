//! Winit omits client coordinates from MouseInput. A repeated WM_MOUSEMOVE can be
//! suppressed, and WM_MOUSELEAVE can clear hover before a button event arrives.
use std::sync::mpsc::{self, Receiver, Sender};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
    Graphics::Gdi::ScreenToClient,
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{
            WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEWHEEL, WM_NCDESTROY,
            WM_RBUTTONDOWN,
        },
    },
};
use winit::{
    dpi::PhysicalPosition,
    raw_window_handle::{HasWindowHandle, RawWindowHandle},
    window::Window,
};

type Position = PhysicalPosition<i32>;

pub struct Positions {
    pub buttons: Receiver<Position>,
    pub wheel: Receiver<Position>,
}
struct Senders {
    buttons: Sender<Position>,
    wheel: Sender<Position>,
}
pub fn positions(window: &Window) -> Positions {
    let RawWindowHandle::Win32(handle) = window.window_handle().expect("window thread").as_raw()
    else {
        unreachable!()
    };
    let (tx, buttons) = mpsc::channel();
    let (wheel_tx, wheel) = mpsc::channel();
    let data = Box::into_raw(Box::new(Senders {
        buttons: tx,
        wheel: wheel_tx,
    }));
    // The window owns the sender until WM_NCDESTROY. Installation runs on its UI thread.
    unsafe {
        if SetWindowSubclass(
            handle.hwnd.get() as HWND,
            Some(button_proc),
            1,
            data as usize,
        ) == 0
        {
            drop(Box::from_raw(data));
            eprintln!("Could not attach Windows button positions, using cursor events");
        }
    }
    Positions { buttons, wheel }
}

unsafe extern "system" fn button_proc(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    id: usize,
    data: usize,
) -> LRESULT {
    let tx = data as *mut Senders;
    // Keep message order even when winit queues several events before invoking the app.
    match msg {
        WM_LBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONDOWN => {
            let pos = PhysicalPosition::new(l as i16 as i32, (l >> 16) as i16 as i32);
            let _ = (*tx).buttons.send(pos);
        }
        WM_MOUSEWHEEL | WM_MOUSEHWHEEL => {
            // Unlike button messages, wheel messages carry physical screen coordinates.
            let mut point = POINT {
                x: l as i16 as i32,
                y: (l >> 16) as i16 as i32,
            };
            if ScreenToClient(hwnd, &mut point) != 0 {
                let _ = (*tx).wheel.send(Position::new(point.x, point.y));
            }
        }
        WM_NCDESTROY => {
            RemoveWindowSubclass(hwnd, Some(button_proc), id);
            drop(Box::from_raw(tx));
        }
        _ => {}
    }
    DefSubclassProc(hwnd, msg, w, l)
}
