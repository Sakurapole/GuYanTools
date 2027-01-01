//! Opt-in tests on an interactive Windows desktop. A private solid-colour
//! window is the only target. Pixels from desktop capture never leave RAM.
use super::{
    frame, mf,
    model::{Area, Options},
    screen::{Screen, WindowTarget},
    source::{Source, Target},
    video,
};
use slint::{
    winit_030::{
        winit::{
            event_loop::EventLoop,
            platform::windows::{EventLoopBuilderExtWindows, WindowAttributesExtWindows},
        },
        SlintEvent,
    },
    ComponentHandle,
};
use std::{
    ptr::null_mut,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::{
        Dwm::{DwmFlush, DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED},
        Gdi::*,
    },
    System::LibraryLoader::GetModuleHandleW,
    UI::WindowsAndMessaging::*,
};

pub(super) struct Fixture(pub(super) HWND);
impl Fixture {
    pub(super) fn show(r: Area) -> Self {
        unsafe {
            let class = windows_sys::core::w!("GuYanTools.Recording.Test.Source");
            let instance = GetModuleHandleW(std::ptr::null());
            let registration = WNDCLASSW {
                lpfnWndProc: Some(DefWindowProcW),
                lpszClassName: class,
                hInstance: instance,
                hbrBackground: CreateSolidBrush(0x00ff00),
                ..Default::default()
            };
            assert_ne!(RegisterClassW(&registration), 0);
            let window = CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE,
                class,
                class,
                WS_POPUP,
                r.x,
                r.y,
                r.width as i32,
                r.height as i32,
                null_mut(),
                null_mut(),
                instance,
                std::ptr::null(),
            );
            assert!(!window.is_null());
            let yes = 1i32;
            DwmSetWindowAttribute(
                window,
                DWMWA_TRANSITIONS_FORCEDISABLED as u32,
                (&yes as *const i32).cast(),
                4,
            );
            ShowWindow(window, SW_SHOWNOACTIVATE);
            UpdateWindow(window);
            let dc = GetDC(window);
            FillRect(
                dc,
                &RECT {
                    left: 0,
                    top: 0,
                    right: r.width as i32,
                    bottom: r.height as i32,
                },
                registration.hbrBackground,
            );
            ReleaseDC(window, dc);
            DwmFlush();
            Self(window)
        }
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.0);
            UnregisterClassW(
                windows_sys::core::w!("GuYanTools.Recording.Test.Source"),
                GetModuleHandleW(std::ptr::null()),
            );
        }
    }
}

fn check_frame(source: &mut Source) {
    let begin = Instant::now();
    loop {
        if source.refresh().unwrap() {
            let y = video::test_luma(source);
            let green = y.iter().filter(|v| (158..=184).contains(*v)).count();
            if green * 100 >= y.len() * 97 {
                eprintln!("{} solid green samples {green}/{}", source.name, y.len());
                break;
            }
            assert!(
                begin.elapsed() < Duration::from_secs(2),
                "{} solid green samples {green}/{}",
                source.name,
                y.len()
            );
        }
        assert!(
            begin.elapsed() < Duration::from_secs(3),
            "fresh frame timeout"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
#[ignore = "Interactive Windows desktop, controlled test surface only"]
fn controlled_window_and_desktop() {
    backend();
    // Like a real record.open request, construct/show the toolbar *inside*
    // the active Winit event loop. Before resume there is no HWND.
    let result = std::rc::Rc::new(std::cell::Cell::new(false));
    let done = result.clone();
    let _dispatch = slint::spawn_local(async move {
        use slint::winit_030::WinitWindowAccessor;
        let bar = crate::RecordingToolbar::new().unwrap();
        bar.show().unwrap();
        let _hwnd = bar.window().winit_window().await.unwrap();
        done.set(
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| check_visible_windows(&bar)))
                .is_ok(),
        );
        slint::quit_event_loop().unwrap();
    })
    .unwrap();
    slint::run_event_loop_until_quit().unwrap();
    assert!(result.get());
}

pub(super) fn backend() {
    let mut builder = EventLoop::<SlintEvent>::with_user_event();
    builder.with_any_thread(true);
    slint::BackendSelector::new()
        .renderer_name("software".into())
        .with_winit_event_loop_builder(builder)
        .with_winit_window_attributes_hook(|attrs| {
            attrs
                .with_decorations(false)
                .with_visible(false)
                .with_skip_taskbar(true)
                .with_no_redirection_bitmap(false)
        })
        .select()
        .unwrap();
}

fn check_visible_windows(bar: &crate::RecordingToolbar) {
    let screen = Screen::at(0, 0).unwrap();
    let area = Area {
        x: screen.area.x + 64,
        y: screen.area.y + 96,
        width: 480,
        height: 240,
    };
    area.within(screen.area).unwrap();
    let fixture = Fixture::show(area);
    let outline = frame::Outline::create(area, screen.area).unwrap();
    outline.visible(true);
    let position = Area {
        x: area.x + 8,
        y: area.y + 36,
        width: 706,
        height: 78,
    };
    bar.window()
        .set_position(slint::PhysicalPosition::new(position.x, position.y));
    bar.window()
        .set_size(slint::PhysicalSize::new(position.width, position.height));
    frame::place(bar.window(), position).unwrap();
    frame::protect(bar.window(), true).unwrap();
    eprintln!("protected toolbar");
    unsafe {
        DwmFlush();
        assert_eq!(
            WindowFromPoint(POINT {
                x: area.x + 160,
                y: area.y + 185
            }),
            fixture.0
        );
    }
    let handle = fixture.0 as isize;
    std::thread::sleep(Duration::from_millis(400));
    let mut first = super::screen::Dib::new(area).unwrap();
    let first = first.capture(false).unwrap();
    let green = first
        .as_chunks::<4>()
        .0
        .iter()
        .filter(|p| p[1] > 224 && p[0] < 45 && p[2] < 45)
        .count();
    eprintln!("GDI solid green samples {green}/{}", first.len() / 4);
    assert!(green * 100 >= first.len() / 4 * 99);
    std::thread::spawn(move || {
        let _platform = mf::Platform::start().unwrap();
        let opts = Options {
            cursor: false,
            ..Default::default()
        };
        let mut capture = Source::open(Target::Region { screen, area }, &opts).unwrap();
        assert_eq!(capture.name, "DXGI");
        check_frame(&mut capture);
        capture.pause().unwrap();
        capture.resume().unwrap();
        check_frame(&mut capture);
        drop(capture);
        let mut window =
            Source::open(Target::Window(WindowTarget::fixture(handle)), &opts).unwrap();
        check_frame(&mut window);
        window.pause().unwrap();
        window.resume().unwrap();
        check_frame(&mut window);
        // The OS draws a window capture indicator while WGC is live. The
        // independent GDI fixture check must happen before that session.
    })
    .join()
    .unwrap();
    frame::protect(bar.window(), false).unwrap();
    bar.hide().unwrap();
}
