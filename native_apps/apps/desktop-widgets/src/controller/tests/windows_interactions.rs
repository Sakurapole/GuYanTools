//! Drive only local test HWNDs. No global input and no Explorer interception.
use super::*;
use slint::winit_030::winit::platform::windows::WindowAttributesExtWindows;
use std::cell::RefCell;
use windows_sys::Win32::{
    Foundation::HWND,
    UI::{
        Controls::WM_MOUSELEAVE,
        HiDpi::SetThreadDpiAwarenessContext,
        Input::KeyboardAndMouse::{
            GetFocus, MapVirtualKeyW, MAPVK_VK_TO_VSC, VK_ESCAPE, VK_RETURN,
        },
        WindowsAndMessaging::*,
    },
};

fn key(hwnd: HWND, vk: u16) {
    unsafe {
        let scan = MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC);
        let flags = 1 | (scan << 16);
        PostMessageW(hwnd, WM_KEYDOWN, vk as usize, flags as isize);
        PostMessageW(hwnd, WM_KEYUP, vk as usize, (flags | 0xc0000000) as isize);
    }
}

fn window_appearance(hwnd: HWND) -> (Option<i32>, Option<i32>) {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMWA_SYSTEMBACKDROP_TYPE, DWMWA_USE_IMMERSIVE_DARK_MODE,
    };
    let get = |attribute| {
        let mut value = 0i32;
        let status = unsafe {
            DwmGetWindowAttribute(hwnd, attribute, std::ptr::from_mut(&mut value).cast(), 4)
        };
        (status >= 0).then_some(value)
    };
    (
        get(DWMWA_USE_IMMERSIVE_DARK_MODE as u32),
        get(DWMWA_SYSTEMBACKDROP_TYPE as u32),
    )
}

#[test]
#[ignore = "uses only local non-activating test card HWNDs and captured client coordinates"]
fn native_tab_input_switches_and_detaches_without_opening_or_reassigning_items() {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.panel.hide().unwrap();
    c.layout.options.animations = false;
    c.layout.cards.retain(|card| card.kind.files());
    let last = c.layout.add(Kind::Desktop).unwrap();
    c.layout.card_mut(last).unwrap().title = "第三组".into();
    assert!(c.layout.merge_boxes(2, 1));
    assert!(c.layout.merge_boxes(last, 1));
    let saved = c.layout.clone();
    c.widgets.clear();
    for card in &c.layout.cards {
        c.widgets
            .insert(card.id, Widget::new(card, c.io.tx.clone(), true).unwrap());
    }
    c.rebuild().unwrap();
    c.tick(Instant::now()).unwrap();
    let send = |c: &Controller, id: Id, msg: u32, x: f32, y: f32| {
        let w = &c.widgets[&id];
        let hwnd = w.surface.as_ref().unwrap().hwnd();
        assert!(!hwnd.is_null());
        let scale = w.ui.window().scale_factor();
        let pos =
            ((((y * scale).round() as i32) << 16) | ((x * scale).round() as i32 & 0xffff)) as isize;
        unsafe {
            SendMessageW(hwnd, msg, usize::from(msg == WM_LBUTTONDOWN), pos);
        }
    };
    for msg in [WM_LBUTTONDOWN, WM_LBUTTONUP] {
        send(&c, 1, msg, 143., 22.);
    }
    c.tick(Instant::now()).unwrap();
    assert!(c.layout.shown(c.layout.card(2).unwrap()));
    assert!(c.widgets[&1].placed.is_none());
    assert!(c.widgets[&2].placed.is_some());
    // The second click is delivered to the newly active card, not the HWND
    // that received the first click. It must edit tab 2 in the same row.
    for msg in [WM_LBUTTONDOWN, WM_LBUTTONUP] {
        send(&c, 2, msg, 143., 22.);
    }
    c.tick(Instant::now()).unwrap();
    let active = c.widgets[&2].ui.clone_strong();
    let edit = active.global::<crate::TitleEdit>();
    let target = c.widgets[&2].surface.as_ref().unwrap().hwnd();
    assert!(edit.get_active());
    assert_eq!(unsafe { GetFocus() }, target);
    assert_eq!(edit.get_draft(), saved.card(2).unwrap().title);
    frame(active.window(), "merged-edit-second");
    assert!((92.0..108.0).contains(&edit.get_left()));
    assert!(edit.get_top() + edit.get_height() <= 44.);
    let input = |msg, code: u16| unsafe { SendMessageW(target, msg, code as usize, 1) };
    // While composing, Enter/Esc belong to the IME. Only committed characters
    // should reach the field, and neither key should dismiss the editor.
    input(WM_IME_STARTCOMPOSITION, 0);
    for key in [VK_RETURN, VK_ESCAPE] {
        input(WM_KEYDOWN, key);
        input(WM_KEYUP, key);
        c.tick(Instant::now()).unwrap();
        assert!(edit.get_active());
        assert_eq!(edit.get_draft(), saved.card(2).unwrap().title);
    }
    input(WM_IME_ENDCOMPOSITION, 0);
    for unit in "收纳📁盒".encode_utf16() {
        input(WM_CHAR, unit);
    }
    assert_eq!(edit.get_draft(), "收纳📁盒");
    input(WM_KEYDOWN, 0x11); // Ctrl+A
    input(WM_KEYDOWN, 0x41);
    input(WM_KEYUP, 0x41);
    input(WM_KEYUP, 0x11);
    for unit in "新标题".encode_utf16() {
        input(WM_CHAR, unit);
    }
    assert_eq!(edit.get_draft(), "新标题");
    input(WM_KEYDOWN, VK_RETURN);
    c.tick(Instant::now()).unwrap();
    assert_eq!(c.layout.card(2).unwrap().title, "新标题");
    assert_eq!(
        c.layout.card(1).unwrap().title,
        saved.card(1).unwrap().title
    );
    assert!(!edit.get_active() && unsafe { GetFocus() } != target);
    frame(active.window(), "merged-renamed");
    // A fast switch and second press can also arrive in the same controller tick.
    for _ in 0..2 {
        send(&c, 2, WM_LBUTTONDOWN, 44., 22.);
        send(&c, 2, WM_LBUTTONUP, 44., 22.);
    }
    c.tick(Instant::now()).unwrap();
    let first = c.widgets[&1].surface.as_ref().unwrap().input_hwnd();
    assert_eq!(c.rename.as_ref().map(|r| r.id), Some(1));
    assert!(!first.is_null() && unsafe { GetFocus() } == first);
    unsafe {
        SendMessageW(first, WM_KEYDOWN, VK_ESCAPE as usize, 1);
    }
    c.tick(Instant::now()).unwrap();
    assert!(c.rename.is_none());
    // A click on another tab must save the draft on its original owner
    // before hiding that HWND, even if both events are handled in one tick.
    for _ in 0..2 {
        send(&c, 1, WM_LBUTTONDOWN, 44., 22.);
        send(&c, 1, WM_LBUTTONUP, 44., 22.);
    }
    c.tick(Instant::now()).unwrap();
    assert_eq!(unsafe { GetFocus() }, first);
    for unit in "常用文件".encode_utf16() {
        unsafe {
            SendMessageW(first, WM_CHAR, unit as usize, 1);
        }
    }
    send(&c, 1, WM_LBUTTONDOWN, 143., 22.);
    send(&c, 1, WM_LBUTTONUP, 143., 22.);
    c.tick(Instant::now()).unwrap();
    assert!(c.rename.is_none());
    assert_eq!(c.layout.card(1).unwrap().title, "常用文件");
    assert_eq!(c.layout.card(2).unwrap().title, "新标题");
    assert_eq!(c.layout.stack(1).unwrap().active, 2);
    assert_eq!(
        active.get_data().box_tabs.row_data(0).unwrap().label,
        "常用文件"
    );
    let before = c.layout.clone();
    send(&c, 2, WM_LBUTTONDOWN, 238., 22.);
    send(&c, 2, WM_CANCELMODE, 0., 0.);
    c.tick(Instant::now()).unwrap();
    assert!(c.drag.is_none());
    assert_eq!(c.layout, before);
    assert!(!c.captured_drag(2));
    send(&c, 2, WM_LBUTTONDOWN, 238., 22.);
    send(&c, 2, WM_LBUTTONUP, -320., 204.);
    c.tick(Instant::now()).unwrap();
    assert!(c.layout.stack(last).is_none());
    assert_eq!(c.layout.stack(2).unwrap().members, [1, 2]);
    assert_eq!(c.layout.stack(2).unwrap().active, 2);
    assert_ne!(
        c.layout.card(last).unwrap().pos,
        c.layout.card(2).unwrap().pos
    );
    assert!(c.widgets[&last].placed.is_some());
    frame(active.window(), "merged-two");
    frame(c.widgets[&last].ui.window(), "split-single");
    assert_eq!(c.layout.rules, saved.rules);
    assert_eq!(c.layout.pins, saved.pins);
    assert!(c.layout.validate().is_ok());
}

#[test]
#[ignore = "dragging with Shift moves the entire stack using local pointer messages"]
fn move_stack_without_detaching_and_revert_invalid_blur() {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.panel.hide().unwrap();
    c.layout.cards.retain(|card| card.kind.files());
    c.layout.options.animations = false;
    c.layout.options.snap = false;
    let display = c
        .screens
        .iter()
        .find(|s| s.primary)
        .unwrap_or(&c.screens[0]);
    c.layout.card_mut(1).unwrap().pos = display.capture(
        crate::placement::Rect {
            x: display.work.x + display.physical(100),
            y: display.work.y + display.physical(95),
            w: display.physical(352),
            h: display.physical(296),
        },
        false,
    );
    assert!(c.layout.merge_boxes(2, 1));
    c.widgets.clear();
    for card in &c.layout.cards {
        c.widgets
            .insert(card.id, Widget::new(card, c.io.tx.clone(), true).unwrap());
    }
    c.rebuild().unwrap();
    c.tick(Instant::now()).unwrap();
    let window = c.widgets[&1].ui.clone_strong();
    let hwnd = c.widgets[&1].surface.as_ref().unwrap().input_hwnd();
    let scale = window.window().scale_factor();
    let send = |msg, buttons, x: f32, y: f32| unsafe {
        let lp = (((y * scale).round() as i32) << 16) | (x * scale).round() as i32;
        SendMessageW(hwnd, msg, buttons, lp as isize);
    };
    send(WM_LBUTTONDOWN, 5, 66., 22.);
    send(WM_LBUTTONUP, 4, 126., 66.);
    c.tick(Instant::now()).unwrap();
    let moved = &c.layout.card(1).unwrap().pos;
    assert_eq!((moved.x, moved.y), (160, 139));
    assert_eq!(moved, &c.layout.card(2).unwrap().pos);
    assert_eq!(c.layout.stack(1).unwrap().active, 1);
    let saved = c.layout.clone();
    for _ in 0..2 {
        send(WM_LBUTTONDOWN, 1, 64., 22.);
        send(WM_LBUTTONUP, 0, 64., 22.);
        c.tick(Instant::now()).unwrap();
    }
    let edit = window.global::<crate::TitleEdit>();
    assert!(edit.get_active());
    unsafe {
        SendMessageW(hwnd, WM_CHAR, 32, 1);
        SendMessageW(hwnd, WM_KEYDOWN, VK_RETURN as usize, 1);
    }
    c.tick(Instant::now()).unwrap();
    assert!(!edit.get_error().is_empty());
    assert_eq!(c.layout, saved);
    unsafe {
        windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus(std::ptr::null_mut());
    }
    c.tick(Instant::now()).unwrap();
    assert!(!edit.get_active());
    assert_eq!(c.layout, saved);
}

#[test]
#[ignore = "single row controls, click-through and bottom title on a temporary card"]
fn merged_header_keeps_actions_and_edits_on_the_original_input_surface() {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.panel.hide().unwrap();
    c.layout.cards.retain(|card| card.kind.files());
    c.layout.options.animations = false;
    c.layout.options.native_menu = false;
    c.layout.look.title_bottom = true;
    c.layout.card_mut(1).unwrap().click_through = true;
    assert!(c.layout.merge_boxes(2, 1));
    c.widgets.clear();
    for card in &c.layout.cards {
        c.widgets
            .insert(card.id, Widget::new(card, c.io.tx.clone(), true).unwrap());
    }
    c.rebuild().unwrap();
    c.tick(Instant::now()).unwrap();
    let ui = c.widgets[&1].ui.clone_strong();
    let scale = ui.window().scale_factor();
    let width = ui.window().size().to_logical(scale).width;
    let send = |c: &Controller, x: f32| {
        let hwnd = c.widgets[&1].surface.as_ref().unwrap().input_hwnd();
        let p = (((22. * scale).round() as i32) << 16 | (x * scale).round() as i32) as isize;
        unsafe {
            SendMessageW(hwnd, WM_LBUTTONDOWN, 1, p);
            SendMessageW(hwnd, WM_LBUTTONUP, 0, p);
        }
    };
    for _ in 0..2 {
        send(&c, 70.);
        c.tick(Instant::now()).unwrap();
    }
    let ctrl = c.widgets[&1].surface.as_ref().unwrap().input_hwnd();
    let mut rect = windows_sys::Win32::Foundation::RECT::default();
    assert_ne!(unsafe { GetClientRect(ctrl, &mut rect) }, 0);
    assert_eq!(rect.bottom, (44. * scale).round() as i32);
    assert_eq!(unsafe { GetFocus() }, ctrl);
    let edit = ui.global::<crate::TitleEdit>();
    assert!(edit.get_active());
    assert!(edit.get_top() > ui.window().size().to_logical(scale).height - 44.);
    frame(ui.window(), "merged-bottom-through");
    for unit in "工作区".encode_utf16() {
        unsafe {
            SendMessageW(ctrl, WM_CHAR, unit as usize, 1);
        }
    }
    send(&c, width - 53.);
    c.tick(Instant::now()).unwrap();
    assert_eq!(c.layout.card(1).unwrap().title, "工作区");
    assert!(c.layout.card(1).unwrap().folded);
    assert_eq!(
        c.widgets[&1].placed.unwrap().h,
        (44. * scale).round() as i32
    );
    assert!(!edit.get_active());
    frame(ui.window(), "merged-folded");
    send(&c, width - 53.);
    c.tick(Instant::now()).unwrap();
    assert!(!c.layout.card(1).unwrap().folded);
    send(&c, width - 22.);
    assert!(ui.get_menu_open());
    assert!(!c.panel.window().is_visible());
}

#[test]
#[ignore = "drives only the test box HWND, including capture loss, modifiers and edge resizing"]
fn box_gestures_on_real_hwnd_are_local_and_release_capture() {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.panel.hide().unwrap();
    c.layout.options.animations = false;
    c.layout.cards.retain(|card| card.kind.files());
    let display = c
        .screens
        .iter()
        .find(|s| s.primary)
        .unwrap_or(&c.screens[0]);
    let area = display.work;
    c.layout.card_mut(1).unwrap().pos = display.capture(
        crate::placement::Rect {
            x: area.x + display.physical(110),
            y: area.y + display.physical(110),
            w: display.physical(352),
            h: display.physical(296),
        },
        false,
    );
    c.widgets.clear();
    for card in &c.layout.cards {
        c.widgets
            .insert(card.id, Widget::new(card, c.io.tx.clone(), true).unwrap());
    }
    c.rebuild().unwrap();
    c.tick(Instant::now()).unwrap();
    let ui = c.widgets[&1].ui.clone_strong();
    let hwnd = c.widgets[&1].surface.as_ref().unwrap().hwnd();
    assert!(!hwnd.is_null());
    let scale = ui.window().scale_factor();
    let send = |msg: u32, flags: usize, x: f32, y: f32| {
        let lp = (((y * scale).round() as i32) << 16) | ((x * scale).round() as i32 & 0xffff);
        unsafe {
            SendMessageW(hwnd, msg, flags, lp as isize);
        }
    };
    let selected = || {
        (0..ui.get_data().files.row_count())
            .filter(|&i| ui.get_data().files.row_data(i).unwrap().picked)
            .collect::<Vec<_>>()
    };
    let before = c.layout.clone();
    send(WM_LBUTTONDOWN, 1, 50., 108.);
    send(WM_LBUTTONUP, 0, 50., 108.);
    send(WM_LBUTTONDOWN, 5, 220., 115.); // MK_LBUTTON | MK_SHIFT
    send(WM_LBUTTONUP, 4, 220., 115.);
    assert_eq!(selected(), [0, 1, 2]);
    send(WM_LBUTTONDOWN, 1, 10., 81.);
    send(WM_MOUSEMOVE, 1, 300., 225.);
    assert!(c.captured_drag(1) && ui.get_selecting());
    unsafe {
        windows_sys::Win32::UI::Input::KeyboardAndMouse::ReleaseCapture();
    }
    assert!(!c.captured_drag(1) && !ui.get_selecting());
    assert_eq!(selected(), [0, 1, 2]);
    send(WM_LBUTTONDOWN, 1, 10., 81.);
    send(WM_MOUSEMOVE, 1, 157., 192.);
    assert!(c.captured_drag(1) && ui.get_selecting());
    send(WM_LBUTTONUP, 0, 157., 192.);
    assert_eq!(selected(), [0, 1, 4, 5]);
    send(WM_LBUTTONDOWN, 9, 220., 115.);
    send(WM_LBUTTONUP, 8, 220., 115.);
    assert_eq!(selected(), [0, 1, 2, 4, 5]);
    send(WM_LBUTTONDOWN, 1, 10., 80.);
    send(WM_MOUSEMOVE, 1, 318., 215.);
    send(WM_MOUSELEAVE, 0, 0., 0.);
    send(WM_MOUSEMOVE, 1, 392., 302.);
    assert!(
        ui.get_selecting(),
        "captured selection must survive crossing the window edge"
    );
    send(WM_CANCELMODE, 0, 0., 0.);
    assert!(!c.captured_drag(1) && !ui.get_selecting());
    assert_eq!(selected(), [0, 1, 2, 4, 5]);
    c.tick(Instant::now()).unwrap();
    assert!(c.drag.is_none());
    assert_eq!(c.layout, before);
    frame(ui.window(), "resize-start");
    for (x, y, dx, dy, width, height, left, shot) in [
        (4., 132., -32., 46., 384, 296, 78, "resize-left"),
        (380., 148., 24., -32., 408, 296, 78, "resize-right"),
        (120., 294., -40., 36., 408, 332, 78, "resize-bottom"),
        (12., 324., 24., -16., 384, 316, 102, "resize-bottom-left"),
        (379., 310., 32., 18., 416, 334, 102, "resize-bottom-right"),
    ] {
        send(WM_LBUTTONDOWN, 1, x, y);
        send(WM_MOUSEMOVE, 1, x + dx, y + dy);
        send(WM_LBUTTONUP, 0, x + dx, y + dy);
        c.tick(Instant::now()).unwrap();
        let p = &c.layout.card(1).unwrap().pos;
        assert_eq!((p.width, p.height, p.x, p.y), (width, height, left, 110));
        assert!(!c.captured_drag(1));
        assert_eq!(selected(), [0, 1, 2, 4, 5]);
        frame(ui.window(), shot);
    }
    assert!(!c.panel.window().is_visible());
    assert_eq!(c.layout.pins, before.pins);
    assert_eq!(c.layout.rules, before.rules);

    // Keep the test target hittable even when another application covers the
    // desktop. Only raise our temporary non-activating window for this drop.
    let dest = c.widgets[&2].placed.unwrap();
    let dest_hwnd = c.widgets[&2].surface.as_ref().unwrap().hwnd();
    let at = Point {
        x: dest.x + dest.w / 2,
        y: dest.y + dest.h / 2,
    };
    if !c.widgets[&2].hit(at) {
        unsafe {
            assert_ne!(
                SetWindowPos(
                    dest_hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER
                ),
                0
            );
            // On a busy compositor the non-activating popup can be drawn
            // one frame before WindowFromPoint sees its new position.
            for _ in 0..8 {
                windows_sys::Win32::Graphics::Dwm::DwmFlush();
                if c.widgets[&2].hit(at) {
                    break;
                }
            }
        }
    }
    assert!(
        c.widgets[&2].hit(at),
        "test drop target is obscured at {at:?}"
    );
    let origin = c.widgets[&1].placed.unwrap();
    let group = c.widgets[&1].nav.visible.picked_paths();
    assert_eq!(group.len(), 5);
    send(WM_LBUTTONDOWN, 1, 50., 108.);
    send(
        WM_LBUTTONUP,
        0,
        (at.x - origin.x) as f32 / scale,
        (at.y - origin.y) as f32 / scale,
    );
    // A quick subsequent click can arrive before the controller drains its
    // queue. It must not shrink the group from the preceding press.
    send(WM_LBUTTONDOWN, 1, 10., 81.);
    send(WM_LBUTTONUP, 0, 10., 81.);
    assert!(selected().is_empty());
    c.tick(Instant::now()).unwrap();
    assert!(
        group.iter().all(|path| c.groups[&2]
            .items
            .iter()
            .any(|(item, _)| &item.path == path)),
        "the entire original selection must reach the other box"
    );
    assert_eq!(c.groups[&1].items.len(), 3);
    frame(ui.window(), "group-drag-source");
    frame(c.widgets[&2].ui.window(), "group-drag-target");
    assert!(!c.captured_drag(1));
    assert!(c.drag.is_none() && !c.panel.window().is_visible());
}

#[test]
#[ignore = "uses a temporary native card, inline title field and standalone dissolve confirmation"]
fn real_title_editor_and_card_menu_never_open_settings() {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    slint::BackendSelector::new()
        .with_winit_window_attributes_hook(|w| {
            w.with_active(false)
                .with_visible(false)
                .with_drag_and_drop(false)
                .with_skip_taskbar(false)
        })
        .select()
        .unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.panel.hide().unwrap();
    c.layout.cards.retain(|c| c.id == 1);
    c.layout.rules.retain(|r| r.target == 1);
    c.layout.options.animations = false;
    c.layout.options.native_menu = false;
    c.widgets.clear();
    c.widgets.insert(
        1,
        Widget::new(c.layout.card(1).unwrap(), c.io.tx.clone(), true).unwrap(),
    );
    c.rebuild().unwrap();
    c.tick(Instant::now()).unwrap();
    let hwnd = c.widgets[&1].surface.as_ref().unwrap().hwnd();
    assert!(!hwnd.is_null());
    let scale = c.widgets[&1].ui.window().scale_factor();
    let position = (((22. * scale) as i32) << 16 | (85. * scale) as i32) as isize;
    let initial = c.layout.cards[0].title.clone();
    assert_ne!(
        unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32 & WS_EX_NOACTIVATE,
        0
    );
    let controller = Rc::new(RefCell::new(c));
    let log = Rc::new(RefCell::new(Vec::new()));
    let timer = slint::Timer::default();
    let test = controller.clone();
    let events = log.clone();
    let materials = Rc::new(RefCell::new(Vec::new()));
    let samples = materials.clone();
    let n = Cell::new(0);
    timer.start(
        slint::TimerMode::Repeated,
        Duration::from_millis(50),
        move || {
            let mut c = test.borrow_mut();
            n.set(n.get() + 1);
            let step = n.get();
            if c.tick(Instant::now()).is_err() || step > 65 {
                let _ = slint::quit_event_loop();
                return;
            }
            if c.panel.window().is_visible() {
                events
                    .borrow_mut()
                    .push(format!("unexpected settings at {step}"));
                let _ = slint::quit_event_loop();
                return;
            }
            match step {
                7 | 41 => c.apply_appearance(true, Material::Acrylic),
                17 => c.apply_appearance(false, Material::Acrylic),
                26 => c.apply_appearance(true, Material::Normal),
                48 => c.apply_appearance(false, Material::Normal),
                2 | 4 | 18 | 20 => unsafe {
                    SendMessageW(hwnd, WM_LBUTTONDOWN, 1, position);
                    SendMessageW(hwnd, WM_LBUTTONUP, 0, position);
                },
                9 | 24 => {
                    if let Some(editor) = &c.rename {
                        let field = editor.ui.global::<crate::TitleEdit>();
                        let focus = unsafe { GetFocus() };
                        events.borrow_mut().push(format!(
                            "editor:{}:focused-on-card={}:inline={}",
                            field.get_draft(),
                            focus == hwnd,
                            field.get_active()
                                && field.get_left() >= 32.
                                && field.get_top() >= 0.
                                && field.get_top() + field.get_height() <= 44.
                        ));
                        frame(
                            editor.ui.window(),
                            if step == 9 {
                                "inline-native-dark"
                            } else {
                                "inline-native-light"
                            },
                        );
                        if step == 9 {
                            key(hwnd, VK_ESCAPE);
                        } else {
                            for vk in [0x31, 0x32, 0x33] {
                                key(hwnd, vk);
                            }
                        }
                    }
                }
                14 => events.borrow_mut().push(format!(
                    "cancel:{}:{}",
                    c.rename.is_none(),
                    c.layout.cards[0].title
                )),
                28 => {
                    if let Some(editor) = &c.rename {
                        events.borrow_mut().push(format!(
                            "input:{}",
                            editor.ui.global::<crate::TitleEdit>().get_draft()
                        ));
                        key(hwnd, VK_RETURN);
                    }
                }
                33 | 38 | 49 | 54 => unsafe {
                    let (x, y) = if step == 33 || step == 49 {
                        (330., 22.)
                    } else {
                        (273., 231.)
                    };
                    let p =
                        (((y * scale).round() as i32) << 16 | (x * scale).round() as i32) as isize;
                    SendMessageW(hwnd, WM_MOUSEMOVE, 0, p);
                    SendMessageW(hwnd, WM_LBUTTONDOWN, 1, p);
                    SendMessageW(hwnd, WM_LBUTTONUP, 0, p);
                },
                47 => {
                    if c.rename.is_none() && c.dissolve.is_none() {
                        if let Some(card) = c.layout.card(1) {
                            events
                                .borrow_mut()
                                .push(format!("kept:{}:folded={}", card.title, card.folded));
                        }
                    }
                }
                43 | 59 => {
                    if let Some(dialog) = &c.dissolve {
                        let target = platform::handle(dialog.ui.window());
                        if !target.is_null() {
                            samples.borrow_mut().push(window_appearance(target));
                            events.borrow_mut().push(format!(
                                "dissolve:visible={}:settings={}:tool={}",
                                unsafe { IsWindowVisible(target) != 0 },
                                c.panel.window().is_visible(),
                                unsafe {
                                    GetWindowLongW(target, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW
                                        != 0
                                }
                            ));
                            key(target, if step == 43 { VK_ESCAPE } else { VK_RETURN });
                        }
                    }
                }
                _ => (),
            }
        },
    );
    slint::run_event_loop_until_quit().unwrap();
    timer.stop();
    let c = controller.borrow();
    println!(
        "keyboard log={:?} remaining={}",
        log.borrow(),
        c.layout.cards.len()
    );
    let opened = format!("editor:{initial}:focused-on-card=true:inline=true");
    let materials = materials.borrow();
    println!("dissolve DWM states: {materials:?}");
    if materials.iter().any(|(_, backdrop)| backdrop.is_some()) {
        assert_eq!(*materials, [(Some(1), Some(3)), (Some(0), Some(1)),]);
    }
    assert_eq!(
        *log.borrow(),
        [
            opened.clone(),
            format!("cancel:true:{initial}"),
            opened,
            "input:123".into(),
            "dissolve:visible=true:settings=false:tool=true".into(),
            "kept:123:folded=false".into(),
            "dissolve:visible=true:settings=false:tool=true".into()
        ]
    );
    assert!(c.layout.cards.is_empty() && !c.widgets.contains_key(&1));
    assert!(c.rename.is_none());
    assert!(c.dissolve.is_none() && !c.panel.window().is_visible());
}
