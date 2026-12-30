mod box_input;
use super::*;
use crate::{
    model::Layout,
    platform,
    view::Images,
    window::{Scene, Widget},
    worker::Event,
};
use std::{collections::BTreeMap, sync::mpsc, time::Instant};
use windows_sys::Win32::{
    Graphics::{Dwm::DwmFlush, Gdi::*},
    UI::HiDpi::SetThreadDpiAwarenessContext,
};

unsafe fn raise_fixture(hwnd: HWND) {
    // Restrict readback to our own pixels when other applications cover Explorer.
    assert_ne!(
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_NOMOVE | SWP_NOSIZE
        ),
        0
    );
    DwmFlush();
}

fn capture_screen_pixel(point: POINT) -> u32 {
    unsafe {
        // CAPTUREBLT includes layered windows. Read the actual desktop rather
        // than the card's own bitmap or a PrintWindow response.
        assert!(DwmFlush() >= 0);
        let desktop = GetDC(null_mut());
        let sample = CreateCompatibleDC(desktop);
        let bitmap = CreateCompatibleBitmap(desktop, 1, 1);
        let old = SelectObject(sample, bitmap);
        let copied = BitBlt(
            sample,
            0,
            0,
            1,
            1,
            desktop,
            point.x,
            point.y,
            SRCCOPY | CAPTUREBLT,
        );
        let pixel = GetPixel(sample, 0, 0);
        SelectObject(sample, old);
        DeleteObject(bitmap);
        DeleteDC(sample);
        ReleaseDC(null_mut(), desktop);
        assert_ne!(copied, 0);
        pixel
    }
}

#[test]
#[ignore = "requires an interactive Explorer desktop; creates and removes only a test card"]
fn desktop_popup_geometry_composition_input_and_release() {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let host = desktop_host();
    assert!(!host.is_null());
    let screens = platform::screens();
    let mut layout = Layout::desktop_mode_default();
    layout.look.opacity = 88;
    let id = layout.add(crate::model::Kind::Note).unwrap();
    let (tx, rx) = mpsc::channel();
    let (images, _) = mpsc::channel();
    let mut images = Images::new(images, true);
    let mut widget = Widget::new(layout.card(id).unwrap(), tx, true).unwrap();
    let mut composed = 0;
    for screen in &screens {
        let c = layout.card_mut(id).unwrap();
        c.pos = screen.free(c.pos.clone(), &[]);
        let c = layout.card(id).unwrap();
        let bounds = screen.fit(&c.pos, true);
        let scene = Scene {
            now: Instant::now(),
            screens: &screens,
            layout: &layout,
            show: true,
            motion: false,
            check_screen: true,
            cursor: None,
        };
        let center_screen = POINT {
            x: bounds.x + bounds.w / 2,
            y: bounds.y + bounds.h / 2,
        };
        let exposed = unsafe { GetAncestor(WindowFromPoint(center_screen), GA_ROOT) == host };
        widget.sync(c, &layout, &BTreeMap::new(), &mut images, false);
        widget.tick(c, &scene).unwrap();
        let surface = widget.surface.as_ref().unwrap();
        let hwnd = surface.hwnd();
        assert!(
            !hwnd.is_null(),
            "create/present failed {:?}",
            std::io::Error::last_os_error()
        );
        assert!(
            surface.layer.as_ref().unwrap().registered,
            "OLE registration"
        );
        let mut rc = RECT::default();
        unsafe {
            assert_ne!(GetWindowRect(hwnd, &mut rc), 0);
            assert_eq!(GetWindow(hwnd, GW_OWNER), host);
            assert_eq!(GetAncestor(hwnd, GA_ROOT), hwnd);
            assert_ne!(GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_POPUP, 0);
            let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            assert_eq!(ex_style & WS_EX_TOPMOST, 0);
            let required = WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
            assert_eq!(ex_style & required, required);
            assert_ne!(IsWindowVisible(hwnd), 0);
            assert_eq!(
                (rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top),
                (bounds.x, bounds.y, bounds.w, bounds.h)
            );
            let (corner, middle) = surface.bitmap.as_ref().unwrap().alpha_samples();
            assert_eq!(corner, 0);
            assert!(middle >= 190);
            if exposed {
                assert!(!is_desktop_blank(Point {
                    x: center_screen.x,
                    y: center_screen.y
                }));
                assert_eq!(
                    WindowFromPoint(center_screen),
                    hwnd,
                    "visible pixel must receive pointer input"
                );
                assert_ne!(
                    WindowFromPoint(POINT {
                        x: rc.left,
                        y: rc.top
                    }),
                    hwnd,
                    "rounded corner should pass through"
                );
            }
            assert!(surface.layer.as_ref().unwrap().anchored_to_desktop());
            widget
                .ui
                .global::<crate::UiTheme>()
                .set_reduced_motion(false);
            widget.ui.set_hovered(true);
            let surface = widget.surface.as_mut().unwrap();
            let mut opacity = vec![middle];
            for delay in [1, 50, 180] {
                i_slint_backend_testing::mock_elapsed_time(std::time::Duration::from_millis(delay));

                slint::platform::update_timers_and_animations();
                assert!(surface.present(bounds, screen.scale, false));
                opacity.push(surface.bitmap.as_ref().unwrap().alpha_samples().1);
            }
            assert!(
                opacity[0] < opacity[2] && opacity[2] < opacity[3],
                "hover frames {opacity:?}"
            );
            assert!((9..=11).contains(&(opacity[3] - opacity[0])));
            {
                if !exposed {
                    raise_fixture(hwnd);
                    assert_eq!(WindowFromPoint(center_screen), hwnd);
                    assert_ne!(
                        WindowFromPoint(POINT {
                            x: rc.left,
                            y: rc.top
                        }),
                        hwnd
                    );
                }
                let mut skin = widget.ui.get_skin();
                skin.opacity = 1.;
                widget.ui.set_skin(skin.clone());
                for delay in [1, 200] {
                    i_slint_backend_testing::mock_elapsed_time(std::time::Duration::from_millis(
                        delay,
                    ));
                    slint::platform::update_timers_and_animations();
                    assert!(surface.present(bounds, screen.scale, false));
                }
                let expected = surface
                    .bitmap
                    .as_ref()
                    .unwrap()
                    .opaque_color_at(bounds.w / 2, bounds.h / 2)
                    .unwrap();
                let actual = capture_screen_pixel(center_screen);
                for (expected, actual) in
                    expected.to_le_bytes()[..3].iter().zip(actual.to_le_bytes())
                {
                    assert!(
                        expected.abs_diff(actual) <= 4,
                        "desktop pixel differs from card: {expected} vs {actual}"
                    );
                }
                composed += 1;
                skin.opacity = 0.88;
                widget.ui.set_skin(skin);
            }
            widget.ui.set_hovered(false);
            for delay in [1, 200] {
                i_slint_backend_testing::mock_elapsed_time(std::time::Duration::from_millis(delay));
                slint::platform::update_timers_and_animations();
                assert!(surface.present(bounds, screen.scale, false));
            }
            assert_eq!(
                surface.bitmap.as_ref().unwrap().alpha_samples().1,
                middle,
                "hover must reverse"
            );
            assert!(surface.present(bounds, screen.scale, false));
            assert!(!surface.painted, "idle cards must not submit another frame");
            println!("opacity frames {opacity:?}");
            let xy = (screen.physical(22) << 16 | (bounds.w - screen.physical(53))) as isize;
            SendMessageW(hwnd, WM_MOUSEMOVE, 0, xy);
            SendMessageW(hwnd, WM_LBUTTONDOWN, 1, xy);
            SendMessageW(hwnd, WM_LBUTTONUP, 0, xy);
            let events: Vec<_> = rx.try_iter().collect();
            let point = Point {
                x: bounds.x + bounds.w - screen.physical(53),
                y: bounds.y + screen.physical(22),
            };
            assert!(events.iter().any(|event| {
                matches!(event, Event::Card(_, key, _, Some(p)) if key == "fold" && *p == point)
            }));
            assert!(events
                .iter()
                .any(|event| { matches!(event, Event::DragReleased(_, p) if *p == point) }));
            println!("desktop popup {bounds:?} scale={} click=fold exposed={exposed} alpha=({corner}, {middle})", screen.scale);
            DestroyWindow(hwnd);
            assert_eq!(IsWindow(hwnd), 0);
        }
        widget.tick(c, &scene).unwrap();
        let restored = widget.surface.as_ref().unwrap().hwnd();
        assert!(!restored.is_null());
        widget.hide().unwrap();
        assert_eq!(unsafe { IsWindow(restored) }, 0);
        if exposed {
            // Read only. No icon selection or visibility command is issued.
            let blank = [0, -57, 80, -220, -420].into_iter().any(|offset| {
                is_desktop_blank(Point {
                    x: center_screen.x + offset,
                    y: center_screen.y,
                })
            });
            println!("desktop background hit after release: {blank}");
        }
    }
    assert!(composed > 0, "requires at least one screen for composition");
}
#[test]
#[ignore = "checks a temporary selection overlay over a visible test window only"]
fn real_selection_pixels_and_click_through() {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let screens = platform::screens();
    let (tx, _) = mpsc::channel();
    let (ui, mut surface) = DesktopSurface::new(0, tx).unwrap();
    ui.set_desktop_layer(true);
    ui.show().unwrap();
    let (tx, _) = mpsc::channel();
    let (base_ui, mut base) = DesktopSurface::new(1, tx).unwrap();
    let mut backdrop = base_ui.get_skin();
    backdrop.background = slint::Color::from_rgb_u8(246, 241, 218);
    backdrop.opacity = 1.;
    backdrop.acrylic = false;
    base_ui.set_skin(backdrop);
    base_ui.global::<crate::UiTheme>().set_reduced_motion(true);
    base_ui.show().unwrap();
    if let Some(screen) = screens.last() {
        let rect = Rect {
            x: screen.work.x + screen.work.w - 305,
            y: screen.work.y + 70,
            w: 260,
            h: 190,
        };
        let point = POINT {
            x: rect.x + 54,
            y: rect.y + 60,
        };
        let outside = POINT {
            x: rect.x + 15,
            y: rect.y + 12,
        };
        assert!(base.present(rect, 1., false));
        assert!(surface.present(rect, 1., false));
        unsafe {
            raise_fixture(base.hwnd());
            raise_fixture(surface.hwnd());
        }
        let before = capture_screen_pixel(point);
        let untouched = capture_screen_pixel(outside);
        let hit = unsafe { WindowFromPoint(point) };
        let mut band = SelectionBand::test_scene(surface.hwnd(), rect).unwrap();
        let area = Rect {
            x: rect.x + 34,
            y: rect.y + 40,
            w: 100,
            h: 80,
        };
        for software in [false, true] {
            if software {
                band.use_software();
            }
            band.update(&[area], Some(area));
            // Flush DWM and process WM_PAINT on the GDI fallback.
            unsafe {
                let mut msg = MSG::default();
                while PeekMessageW(&mut msg, null_mut(), WM_PAINT, WM_PAINT, PM_REMOVE) != 0 {
                    DispatchMessageW(&msg);
                }
                DwmFlush();
                DwmFlush();
            }
            let selected = capture_screen_pixel(point);
            println!(
                "accelerated={} before={before:x} selected={selected:x}",
                band.accelerated()
            );
            assert_eq!(
                unsafe { WindowFromPoint(point) },
                hit,
                "selection intercepts pointer"
            );
            let difference = |a: u32, b: u32| {
                a.to_le_bytes()
                    .iter()
                    .zip(b.to_le_bytes())
                    .take(3)
                    .map(|(x, y)| x.abs_diff(y))
                    .max()
                    .unwrap()
            };
            assert!(difference(before, selected) > 8, "selection not composited");
            assert!(
                difference(untouched, capture_screen_pixel(outside)) < 12,
                "non-selected pixels obscured"
            );
            band.update(&[area], None);
            unsafe {
                DwmFlush();
                DwmFlush();
            }
            let single = capture_screen_pixel(point);
            let delta = difference(before, single);
            println!("released selection rgb={single:x}, largest change={delta}");
            assert!(
                (10..=32).contains(&delta),
                "selection must be subtle but visible: {delta}"
            );
            band.update(&[], None);
            unsafe {
                DwmFlush();
                DwmFlush();
            }
            assert!(
                difference(before, capture_screen_pixel(point)) < 12,
                "selection left stale pixels"
            );
        }
    } else {
        panic!("no interactive monitor");
    }
    surface.hide();
    base.hide();
}

#[test]
#[ignore = "measures a moving acrylic card in isolated windows"]
fn moving_card_composition_cost() {
    measure_card_motion(crate::model::Kind::Note);
}

#[test]
#[ignore = "measures a populated file box without taking over desktop icons"]
fn moving_file_box_composition_cost() {
    measure_card_motion(crate::model::Kind::Desktop);
}

fn measure_card_motion(kind: crate::model::Kind) {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let mut layout = Layout::desktop_mode_default();
    layout.look.material = crate::model::Material::Acrylic;
    let id = layout.add(kind).unwrap();
    let fixture = tempfile::tempdir().unwrap();
    let mut groups = BTreeMap::new();
    if kind == crate::model::Kind::Desktop {
        for index in 0..16 {
            let file = format!("文件-{index:02}.txt");
            std::fs::write(fixture.path().join(&file), "fixture").unwrap();
            layout.pins.insert(file, id);
        }
        let sample = crate::organizer::Snapshot {
            desktop: crate::organizer::desktop(fixture.path(), None),
            ..Default::default()
        };
        groups = sample.groups(&layout);
        assert_eq!(groups[&id].items.len(), 16);
    }
    let (tx, _) = mpsc::channel();
    let (send, _) = mpsc::channel();
    let mut images = Images::new(send, true);
    let card = layout.card(id).unwrap();
    let mut widget = Widget::new(card, tx, true).unwrap();
    widget.sync(card, &layout, &groups, &mut images, false);
    let surface = widget.surface.as_mut().unwrap();
    widget.ui.show().unwrap();
    let mut r = Rect {
        x: -8000,
        y: -4000,
        w: 440,
        h: 348,
    };
    assert!(surface.present(r, 1.25, false));
    let hwnd = surface.hwnd();
    std::thread::sleep(std::time::Duration::from_millis(150));
    let settle = Instant::now();
    assert!(surface.present(r, 1.25, false));
    let elapsed = settle.elapsed().as_micros();
    let mut samples = Vec::new();
    let mut paints = 0;
    for frame in 1..=600 {
        r.x = -8000 + frame % 250;
        r.y = -4000 + frame % 183;
        let start = Instant::now();
        assert!(surface.present(r, 1.25, false));
        samples.push(start.elapsed().as_nanos());
        paints += usize::from(surface.painted);
        assert_eq!(surface.hwnd(), hwnd);
    }
    samples.sort_unstable();
    std::thread::sleep(std::time::Duration::from_millis(150));
    let release = Instant::now();
    assert!(surface.present(r, 1.25, false));
    println!("drag_600 median_ns={} p95_ns={} worst_ns={} redraws={paints} init_us={elapsed} settled_us={}",samples[300],samples[570],samples[599],release.elapsed().as_micros());
    assert_eq!(paints, 0);
    surface.hide();
}

#[test]
#[ignore = "uses only temporary test windows above the desktop"]
fn moving_translucent_card_follows_live_pixels_without_cpu_paints() {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let mut layout = Layout::desktop_mode_default();
    layout.look.material = crate::model::Material::Acrylic;
    layout.look.opacity = 60;
    let id = layout.add(crate::model::Kind::Note).unwrap();
    let card = layout.card(id).unwrap();
    let (tx, _rx) = mpsc::channel();
    let (send, _) = mpsc::channel();
    let mut images = Images::new(send, true);
    let make = |images: &mut Images| {
        let mut widget = Widget::new(card, tx.clone(), true).unwrap();
        widget.sync(card, &layout, &BTreeMap::new(), images, false);
        widget.ui.set_reveal(1.);
        widget
            .ui
            .global::<crate::UiTheme>()
            .set_reduced_motion(true);
        widget.ui.show().unwrap();
        widget
    };
    let mut front = make(&mut images);
    let mut left = make(&mut images);
    let mut right = make(&mut images);
    let screen = platform::screens().into_iter().next_back().unwrap();
    let a = Rect {
        x: screen.work.x + screen.work.w - 780,
        y: screen.work.y + 92,
        w: 330,
        h: 235,
    };
    let b = Rect { x: a.x + 365, ..a };
    let paint = |w: &mut Widget, r: Rect, red: bool| {
        let mut skin = w.ui.get_skin();
        skin.acrylic = false;
        skin.opacity = 1.;
        skin.background = if red {
            slint::Color::from_rgb_u8(240, 28, 25)
        } else {
            slint::Color::from_rgb_u8(18, 40, 242)
        };
        w.ui.set_skin(skin);
        assert!(w.surface.as_mut().unwrap().present(r, 1., false));
    };
    paint(&mut left, a, true);
    paint(&mut right, b, false);
    let top = front.surface.as_mut().unwrap();
    assert!(top.present(a, 1., false));
    let hwnd = top.hwnd();
    // Raise the three non-activating fixture windows within this test only.
    unsafe {
        for w in [
            left.surface.as_ref().unwrap().hwnd(),
            right.surface.as_ref().unwrap().hwnd(),
            hwnd,
        ] {
            assert_ne!(
                SetWindowPos(
                    w,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER
                ),
                0
            );
        }
    }
    let read = |r: Rect| {
        unsafe {
            DwmFlush();
            DwmFlush();
        }
        let p = POINT {
            x: r.x + r.w / 2,
            y: r.y + r.h / 2,
        };
        let actual = unsafe { WindowFromPoint(p) };
        eprintln!(
            "hit={} actual={actual:?} expected={hwnd:?} rect={r:?}",
            platform::class_name(actual)
        );
        assert_eq!(actual, hwnd);
        capture_screen_pixel(p).to_le_bytes()
    };
    std::thread::sleep(std::time::Duration::from_millis(155));
    assert!(top.present(a, 1., false));
    println!(
        "top alpha={:?} left={:?} right={:?}",
        top.bitmap.as_ref().unwrap().alpha_samples(),
        left.surface.as_ref().unwrap().hwnd(),
        right.surface.as_ref().unwrap().hwnd()
    );
    let before = read(a);
    assert!(top.present(b, 1., false));
    assert!(!top.painted);
    let moved = read(b);
    paint(&mut right, b, true);
    let live = read(b);
    println!("acrylic red={before:?} blue={moved:?} live={live:?}");
    assert!(before[0] > moved[0].saturating_add(30) && moved[2] > before[2].saturating_add(30));
    assert!(live[0] > moved[0].saturating_add(30));
    assert_eq!(top.hwnd(), hwnd);
    assert_eq!(top.bitmap.as_ref().unwrap().alpha_samples().0, 0);
}
