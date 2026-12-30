//! A card normally ignores activation. During a title edit its existing input
//! HWND owns keyboard focus and the Slint field paints into the same bitmap.
use crate::{CardWindow, TitleEdit, TitleEnd};
use slint::{
    platform::{Key, WindowEvent},
    ComponentHandle, SharedString,
};
use std::{cell::Cell, ptr::null_mut};
use windows_sys::Win32::{
    Foundation::{HWND, POINT},
    UI::{
        Input::{Ime::*, KeyboardAndMouse::*},
        WindowsAndMessaging::*,
    },
};

pub(crate) fn begin_title_input(raw: isize) -> bool {
    let hwnd = raw as HWND;
    unsafe {
        if hwnd.is_null() || IsWindowVisible(hwnd) == 0 {
            return false;
        }
        // WS_EX_NOACTIVATE blocks automatic activation, not an explicit
        // request made in response to a double click.
        SetForegroundWindow(hwnd);
        SetFocus(hwnd);
        GetFocus() == hwnd
    }
}

pub(crate) fn finish_title_input(raw: isize) {
    unsafe {
        if GetFocus() == raw as HWND && raw != 0 {
            SetFocus(null_mut());
        }
    }
}

#[derive(Default)]
pub(super) struct Keyboard {
    composing: Cell<bool>,
    high: Cell<Option<u16>>,
    control: Cell<bool>,
    shift: Cell<bool>,
}

impl Keyboard {
    fn reset(&self, ui: &CardWindow) {
        self.high.set(None);
        self.composing.set(false);
        for (down, key) in [(&self.control, Key::Control), (&self.shift, Key::Shift)] {
            if down.replace(false) {
                ui.window()
                    .dispatch_event(WindowEvent::KeyReleased { text: key.into() });
            }
        }
    }

    pub(super) fn handle(
        &self,
        hwnd: HWND,
        ui: &CardWindow,
        msg: u32,
        wp: usize,
        offset: i32,
    ) -> bool {
        let edit = ui.global::<TitleEdit>();
        if msg == WM_KILLFOCUS {
            self.reset(ui);
            ui.window()
                .dispatch_event(WindowEvent::WindowActiveChanged(false));
            if edit.get_active() {
                edit.invoke_finish(TitleEnd::Blur);
            }
            return false;
        }
        if !edit.get_active() {
            return false;
        }
        match msg {
            WM_SETFOCUS => ui
                .window()
                .dispatch_event(WindowEvent::WindowActiveChanged(true)),
            WM_IME_STARTCOMPOSITION => {
                self.composing.set(true);
                position_ime(hwnd, ui, offset);
            }
            WM_IME_ENDCOMPOSITION => self.composing.set(false),
            WM_CHAR => {
                let code = wp as u16;
                if (0xd800..=0xdbff).contains(&code) {
                    self.high.set(Some(code));
                    return true;
                }
                let high = self.high.take();
                if code < 32 || code == 127 {
                    return true;
                }
                let text: String = char::decode_utf16(high.into_iter().chain([code]))
                    .flatten()
                    .collect();
                if !text.is_empty() {
                    ui.window()
                        .dispatch_event(WindowEvent::KeyPressed { text: text.into() });
                }
                return true;
            }
            WM_KEYDOWN | WM_KEYUP if !self.composing.get() => {
                let down = msg == WM_KEYDOWN;
                let text: SharedString = match wp as u16 {
                    VK_CONTROL => {
                        self.control.set(down);
                        Key::Control.into()
                    }
                    VK_SHIFT => {
                        self.shift.set(down);
                        Key::Shift.into()
                    }
                    VK_LEFT => Key::LeftArrow.into(),
                    VK_RIGHT => Key::RightArrow.into(),
                    VK_HOME => Key::Home.into(),
                    VK_END => Key::End.into(),
                    VK_BACK => Key::Backspace.into(),
                    VK_DELETE => Key::Delete.into(),
                    VK_ESCAPE | VK_RETURN => {
                        if down {
                            edit.invoke_finish(if wp as u16 == VK_RETURN {
                                TitleEnd::Save
                            } else {
                                TitleEnd::Cancel
                            });
                        }
                        return true;
                    }
                    k @ (0x41 | 0x43 | 0x56 | 0x58 | 0x59 | 0x5a) if self.control.get() => {
                        (k as u8 as char).to_ascii_lowercase().to_string().into()
                    }
                    _ => return false,
                };
                ui.window().dispatch_event(if down {
                    WindowEvent::KeyPressed { text }
                } else {
                    WindowEvent::KeyReleased { text }
                });
                return true;
            }
            _ => (),
        }
        // Let the system IME draw preedit and deliver the committed Unicode
        // text as WM_CHAR. Do not consume the IME's Enter/Escape keystrokes.
        false
    }
}

fn position_ime(hwnd: HWND, ui: &CardWindow, offset: i32) {
    let edit = ui.global::<TitleEdit>();
    let px = |v: f32| (v * ui.window().scale_factor()).round() as i32;
    let x = px(edit.get_left() + edit.get_caret().clamp(0., edit.get_width().max(0.)));
    let y = px(edit.get_top()) - offset;
    unsafe {
        let context = ImmGetContext(hwnd);
        if context.is_null() {
            return;
        }
        ImmSetCompositionWindow(
            context,
            &COMPOSITIONFORM {
                dwStyle: CFS_POINT,
                ptCurrentPos: POINT { x, y },
                ..Default::default()
            },
        );
        ImmSetCandidateWindow(
            context,
            &CANDIDATEFORM {
                dwStyle: CFS_CANDIDATEPOS,
                ptCurrentPos: POINT {
                    x,
                    y: y + px(edit.get_height()),
                },
                ..Default::default()
            },
        );
        ImmReleaseContext(hwnd, context);
    }
}
