use super::{drop_target::Receiver, title_input};
use crate::{placement::Point, worker::Event};
use slint::{
    platform::{software_renderer::MinimalSoftwareWindow, PointerEventButton, WindowEvent},
    ComponentHandle, LogicalPosition,
};
use std::{cell::Cell, mem::size_of, ptr::null_mut, rc::Rc};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
    Graphics::Gdi::{ClientToScreen, ScreenToClient},
    UI::{
        Controls::WM_MOUSELEAVE, Input::KeyboardAndMouse::*, Shell::DragFinish,
        WindowsAndMessaging::*,
    },
};

pub(super) struct Input {
    window: Rc<MinimalSoftwareWindow>,
    drops: Receiver,
    pointer: Rc<Cell<Option<Point>>>,
    pub(super) offset_y: Cell<i32>,
    tracking: Cell<bool>,
    pressed: Cell<bool>,
    keyboard: title_input::Keyboard,
}

impl Input {
    pub fn new(
        window: Rc<MinimalSoftwareWindow>,
        drops: Receiver,
        pointer: Rc<Cell<Option<Point>>>,
    ) -> Self {
        Self {
            window,
            drops,
            pointer,
            offset_y: Cell::new(0),
            tracking: Cell::new(false),
            pressed: Cell::new(false),
            keyboard: title_input::Keyboard::default(),
        }
    }
}

// This class is registered on the UI thread, which also owns the Slint windows.
// Only read the immutable input binding. A call such as ReleaseCapture can
// synchronously dispatch another window message.
pub(super) unsafe extern "system" fn procedure(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
) -> LRESULT {
    if msg == WM_NCDESTROY {
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
    }
    let Some(input) = (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Input).as_ref() else {
        return DefWindowProcW(hwnd, msg, wp, lp);
    };
    let dispatch = |event| input.window.dispatch_event(event);
    let client_pos = || {
        let mut pt = POINT {
            x: lp as i16 as i32,
            y: (lp >> 16) as i16 as i32,
        };
        if msg == WM_MOUSEWHEEL || msg == WM_MOUSEHWHEEL {
            ScreenToClient(hwnd, &mut pt);
        }
        pt
    };
    let pos = || {
        let pt = client_pos();
        let scale = input.window.scale_factor();
        LogicalPosition::new(
            pt.x as f32 / scale,
            (pt.y + input.offset_y.get()) as f32 / scale,
        )
    };
    let inside = || {
        let pt = client_pos();
        let mut bounds = windows_sys::Win32::Foundation::RECT::default();
        GetClientRect(hwnd, &mut bounds) != 0
            && pt.x >= 0
            && pt.x < bounds.right
            && pt.y >= 0
            && pt.y < bounds.bottom
    };
    match msg {
        WM_SETFOCUS
        | WM_KILLFOCUS
        | WM_KEYDOWN
        | WM_KEYUP
        | WM_CHAR
        | WM_IME_STARTCOMPOSITION
        | WM_IME_ENDCOMPOSITION => {
            if let Some(ui) = input.drops.ui.upgrade() {
                if input
                    .keyboard
                    .handle(hwnd, &ui, msg, wp, input.offset_y.get())
                {
                    return 0;
                }
            }
            return DefWindowProcW(hwnd, msg, wp, lp);
        }
        WM_DISPLAYCHANGE | WM_DPICHANGED | WM_SETTINGCHANGE => {
            // Do all monitor work once on the next controller tick. No reentrant layout here.
            let _ = input.drops.tx.send(Event::DisplayMetrics);
        }
        WM_CLOSE => return 0,
        WM_MOUSEACTIVATE => return MA_NOACTIVATE as isize,
        WM_ERASEBKGND => return 1,
        WM_SETCURSOR if lp as u16 == HTCLIENT as u16 => {
            if let Some(ui) = input.drops.ui.upgrade() {
                let scale = input.window.scale_factor();
                let size = input.window.size().to_logical(scale);
                let mut point = POINT::default();
                GetCursorPos(&mut point);
                ScreenToClient(hwnd, &mut point);
                let (x, y) = (
                    point.x as f32 / scale,
                    (point.y + input.offset_y.get()) as f32 / scale,
                );
                let face = ui.get_data();
                if ui.get_desktop_layer() {
                    SetCursor(LoadCursorW(null_mut(), IDC_ARROW));
                    return 1;
                }
                let header_y = if ui.get_skin().title_bottom {
                    size.height - y
                } else {
                    y
                };
                let title = header_y < crate::view::HEADER_HEIGHT as f32;
                let tab =
                    title && slint::Model::row_count(&face.box_tabs) > 1 && x < size.width - 68.;
                let files = matches!(face.kind.as_str(), "desktop" | "folder");
                let resize = !face.locked
                    && !face.click_through
                    && !face.folded
                    && ui.get_expansion() > 0.9
                    && !ui.get_menu_open();
                let cursor = if title && ui.global::<crate::TitleEdit>().invoke_contains(x, y) {
                    IDC_IBEAM
                } else if resize && x >= size.width - 20. && y >= size.height - 20. {
                    IDC_SIZENWSE
                } else if resize && files && x < 16. && y >= size.height - 16. {
                    IDC_SIZENESW
                } else if resize && files && y >= size.height - 6. {
                    IDC_SIZENS
                } else if resize && files && !tab && y >= 4. && (x < 6. || x >= size.width - 6.) {
                    IDC_SIZEWE
                } else if tab {
                    if !face.locked && GetKeyState(VK_SHIFT as i32) < 0 {
                        IDC_SIZEALL
                    } else {
                        IDC_HAND
                    }
                } else if title && (x >= size.width - 68. || (face.can_back && x < 39.)) {
                    IDC_HAND
                } else if title && !face.locked {
                    IDC_SIZEALL
                } else if !title
                    && files
                    && face.count > 0
                    && !ui.get_over_blank()
                    && !ui.get_selecting()
                {
                    IDC_HAND
                } else {
                    IDC_ARROW
                };
                SetCursor(LoadCursorW(null_mut(), cursor));
                return 1;
            }
        }
        WM_MOUSEMOVE => {
            if !input.tracking.get() && inside() {
                let mut tracking = TRACKMOUSEEVENT {
                    cbSize: size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE,
                    hwndTrack: hwnd,
                    dwHoverTime: 0,
                };
                input.tracking.set(TrackMouseEvent(&mut tracking) != 0);
            }
            dispatch(WindowEvent::PointerMoved { position: pos() });
        }
        WM_MOUSELEAVE => {
            input.tracking.set(false);
            // Slint treats PointerExited as a cancellation. Captured moves
            // outside the box must still drive selection and edge scrolling.
            if !input.pressed.get() || GetCapture() != hwnd {
                dispatch(WindowEvent::PointerExited);
            }
        }
        WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONUP => {
            let left = matches!(msg, WM_LBUTTONDOWN | WM_LBUTTONUP);
            let button = if left {
                PointerEventButton::Left
            } else {
                PointerEventButton::Right
            };
            let position = pos();
            let mut pt = client_pos();
            let screen = (ClientToScreen(hwnd, &mut pt) != 0).then_some(Point { x: pt.x, y: pt.y });
            // The cursor can already be far from the point in this message.
            // Give Slint callbacks the point that actually triggered the action.
            let previous = input.pointer.replace(screen);
            if msg == WM_LBUTTONDOWN || msg == WM_RBUTTONDOWN {
                if let Some(ui) = input.drops.ui.upgrade() {
                    let edit = ui.global::<crate::TitleEdit>();
                    if edit.get_active() && !edit.invoke_contains(position.x, position.y) {
                        edit.invoke_finish(crate::TitleEnd::Blur);
                    }
                }
                if left {
                    if let Some(ui) = input.drops.ui.upgrade() {
                        use windows::Win32::System::SystemServices::{MK_CONTROL, MK_SHIFT};
                        ui.set_control_key(wp as u32 & MK_CONTROL.0 != 0);
                        ui.set_shift_key(wp as u32 & MK_SHIFT.0 != 0);
                    }
                    input.pressed.set(true);
                    SetCapture(hwnd);
                }
                dispatch(WindowEvent::PointerPressed { position, button });
            } else {
                let releasing_drag = left && input.pressed.replace(false);
                dispatch(WindowEvent::PointerReleased { position, button });
                if let Some(point) = screen.filter(|_| releasing_drag) {
                    let _ = input
                        .drops
                        .tx
                        .send(Event::DragReleased(input.drops.id, point));
                }
                if left && GetCapture() == hwnd {
                    ReleaseCapture();
                }
                // A click can arrive without an earlier WM_MOUSEMOVE. In
                // that case exiting here would reset Slint's double-click count.
                if releasing_drag && !inside() {
                    dispatch(WindowEvent::PointerExited);
                }
            }
            input.pointer.set(previous);
        }
        WM_CAPTURECHANGED | WM_CANCELMODE if input.pressed.replace(false) => {
            // A synthetic release clears Slint's press, but it must never commit
            // an outstanding selection if another window took the capture.
            if let Some(ui) = input.drops.ui.upgrade() {
                ui.set_selecting(false);
            }
            let _ = input.drops.tx.send(Event::CancelDrag(input.drops.id));
            if msg == WM_CANCELMODE && GetCapture() == hwnd {
                ReleaseCapture();
            }
            let position = LogicalPosition::new(-100., -100.);
            dispatch(WindowEvent::PointerMoved { position });
            dispatch(WindowEvent::PointerReleased {
                position,
                button: PointerEventButton::Left,
            });
            dispatch(WindowEvent::PointerExited);
        }
        WM_MOUSEWHEEL | WM_MOUSEHWHEEL => {
            let delta = (wp >> 16) as i16 as f32 * 60. / WHEEL_DELTA as f32;
            dispatch(WindowEvent::PointerScrolled {
                position: pos(),
                delta_x: if msg == WM_MOUSEHWHEEL { -delta } else { 0. },
                delta_y: if msg == WM_MOUSEWHEEL { delta } else { 0. },
            });
        }
        WM_DROPFILES => {
            let drop = wp as *mut std::ffi::c_void;
            input.drops.receive(drop);
            DragFinish(drop);
        }
        _ => return DefWindowProcW(hwnd, msg, wp, lp),
    }
    0
}
