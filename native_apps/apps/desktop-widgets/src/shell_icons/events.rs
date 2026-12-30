//! Out-of-context accessibility events run on our UI message loop. Observe
//! only the Shell's desktop list, and never read names or call COM here.
use std::{
    cell::Cell,
    ptr::null_mut,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::HWND,
    UI::{
        Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
        WindowsAndMessaging::*,
    },
};

thread_local! {
    static LIST:Cell<HWND>=const{Cell::new(null_mut())};
    static DIRTY:Cell<bool>=const{Cell::new(false)};
}

unsafe extern "system" fn notify(
    _: HWINEVENTHOOK,
    event: u32,
    hwnd: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    if !hwnd.is_null()
        && matches!(
            event,
            EVENT_OBJECT_DESTROY
                | EVENT_OBJECT_SHOW
                | EVENT_OBJECT_HIDE
                | EVENT_OBJECT_REORDER
                | EVENT_OBJECT_LOCATIONCHANGE
                | EVENT_OBJECT_NAMECHANGE
        )
        && LIST.get() == hwnd
    {
        DIRTY.set(true);
    }
}

pub struct ViewEvents {
    hook: HWINEVENTHOOK,
    list: HWND,
    since: Option<Instant>,
    due: Option<Instant>,
}

impl ViewEvents {
    pub fn observe() -> Option<Self> {
        let list = crate::surface::desktop_list();
        if list.is_null() {
            return None;
        }
        let mut pid = 0;
        let thread = unsafe { GetWindowThreadProcessId(list, &mut pid) };
        if pid == 0 || thread == 0 {
            return None;
        }
        let hook = unsafe {
            SetWinEventHook(
                EVENT_OBJECT_DESTROY,
                EVENT_OBJECT_NAMECHANGE,
                null_mut(),
                Some(notify),
                pid,
                thread,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
            )
        };
        if hook.is_null() {
            return None;
        }
        LIST.set(list);
        DIRTY.set(false);
        Some(Self {
            hook,
            list,
            since: None,
            due: None,
        })
    }

    pub fn current(&self) -> bool {
        self.list == crate::surface::desktop_list()
    }

    pub fn changed(&mut self, now: Instant) -> bool {
        if DIRTY.replace(false) {
            let first = *self.since.get_or_insert(now);
            self.due =
                Some((now + Duration::from_millis(200)).min(first + Duration::from_millis(900)));
        }
        if self.due.is_some_and(|t| now >= t) {
            self.due = None;
            self.since = None;
            return true;
        }
        false
    }
}

impl Drop for ViewEvents {
    fn drop(&mut self) {
        LIST.set(null_mut());
        DIRTY.set(false);
        unsafe {
            UnhookWinEvent(self.hook);
        }
    }
}
