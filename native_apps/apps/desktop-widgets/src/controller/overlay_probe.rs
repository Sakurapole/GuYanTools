//! Read-only Shell probe. No FWF_NOICONS, synthetic global input, or desktop file writes.
use super::*;
use std::time::Instant;

#[test]
#[ignore = "reads Explorer layout and icons; uses an off-screen layered window"]
fn desktop_render_probe() {
    unsafe {
        windows_sys::Win32::UI::HiDpi::SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let dir = tempfile::tempdir().unwrap();
    let cache = dir.path().join("test-icons");
    for pass in ["cold", "warm"] {
        let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
        c.io = Workers::with_cache(GuyanApp::preview(), false, Some(cache.clone()));
        c.preview = false;
        c.host_connected = true;
        c.images = Images::new(c.io.images.clone(), false);
        let start = Instant::now();
        c.shell.device = Some(crate::surface::SelectionDevice::start());
        let data = crate::shell_icons::layout().unwrap();
        let count = data.icons.len();
        println!(
            "pass={pass} layout_ms={} items={} size={} screens={:?}",
            start.elapsed().as_millis(),
            count,
            data.size,
            c.screens
        );
        assert!(count > 0);
        c.desktop_layout_received(Ok(data)).unwrap();
        let layer = c.shell.layer.as_mut().unwrap();
        layer.ui.show().unwrap();
        let rect = Rect {
            x: -20000,
            y: -20000,
            ..layer.bounds
        };
        let mut next = Instant::now();
        let mut first = None;
        let mut half = None;
        let mut ready = 0;
        let mut placeholders = 0;
        let mut completed = 0;
        let mut labels = 0;
        let mut frames = 0;
        let mut paints = Vec::new();
        while start.elapsed() < Duration::from_secs(25) {
            if let Ok(Event::Miniature(path, asset, ticket, pixels, placeholder)) =
                c.io.rx.recv_timeout(Duration::from_millis(3))
            {
                if matches!(asset, crate::worker::Asset::DesktopIcon(_)) {
                    completed += 1;
                }
                if matches!(asset, crate::worker::Asset::DesktopLabel { .. }) {
                    labels += 1;
                }
                if matches!(asset, crate::worker::Asset::DesktopIcon(_)) && pixels.is_some() {
                    ready += 1;
                    placeholders += usize::from(placeholder);

                    first.get_or_insert(start.elapsed().as_millis());
                    if completed >= count / 2 {
                        half.get_or_insert(start.elapsed().as_millis());
                    }
                }
                c.shell.dirty_images.insert(path.clone());
                c.images
                    .complete((path, asset), &ticket, pixels, placeholder);
            }
            if Instant::now() >= next || (completed == count && labels == count) {
                let t = Instant::now();
                c.apply_desktop_images();
                let layer = c.shell.layer.as_mut().unwrap();
                if (completed == count && labels == count) || start.elapsed().as_secs() >= 2 {
                    assert!(layer.surface.present(rect, 1., false));
                }
                paints.push(t.elapsed().as_micros());
                frames += 1;
                next = Instant::now() + Duration::from_millis(24);
            }
            if completed >= count && labels >= count {
                break;
            }
        }
        println!("icons={ready}/{count} placeholders={placeholders} first_ms={first:?} half_ms={half:?} all_ms={} frames={frames} max_submit_us={:?}",start.elapsed().as_millis(),paints.iter().max());
        let layer = c.shell.layer.as_mut().unwrap();
        let mut samples = Vec::new();
        for row in &mut layer.row_bounds {
            row.x += rect.x - layer.bounds.x;
            row.y += rect.y - layer.bounds.y;
        }
        layer.canvas = rect;
        let setup = Instant::now();
        layer.present_selection();
        println!("selection_setup_us={}", setup.elapsed().as_micros());
        layer.begin_selection(
            Point {
                x: rect.x,
                y: rect.y,
            },
            false,
        );
        for i in 1..=120 {
            let t = Instant::now();
            layer.update_selection(
                Point {
                    x: rect.x + rect.w * i / 120,
                    y: rect.y + rect.h * i / 120,
                },
                true,
            );
            samples.push(t.elapsed().as_micros());
        }
        layer.update_selection(
            Point {
                x: rect.x + rect.w,
                y: rect.y + rect.h,
            },
            false,
        );
        println!(
            "accelerated={}",
            layer.selection_band.as_ref().unwrap().accelerated()
        );
        assert_eq!(layer.selected.len(), layer.row_bounds.len());
        samples.sort_unstable();
        println!(
            "selection_120_steps_us median={} p95={} worst={}",
            samples[60], samples[114], samples[119]
        );
        layer.hide();
        assert_eq!(ready, count);
        if pass == "cold" {
            let until = Instant::now() + Duration::from_secs(3);
            while !cache.exists() && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(50));
            }
            assert!(cache.exists());
        }
    }
}

fn first_frame() -> (Controller, std::sync::mpsc::Receiver<Job>) {
    unsafe {
        windows_sys::Win32::UI::HiDpi::SetThreadDpiAwarenessContext(-4isize as _);
    }
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let (jobs, requests) = std::sync::mpsc::channel();
    c.io.jobs = jobs;
    c.preview = false;
    c.host_connected = true;
    c.desktop_scanned = true;
    c.shell.competing = Some(false);
    let now = Instant::now();
    c.shell.next_layout = Some(now + Duration::from_secs(10));
    c.screens = vec![Screen {
        work: Rect {
            x: -20000,
            y: -20000,
            w: 1000,
            h: 800,
        },
        ..Default::default()
    }];
    c.desktop_layout_received(Ok(DesktopLayout {
        icons: vec![DesktopIcon {
            name: "test".into(),
            file: None,
            parsing_name: "::{test}".into(),
            pidl: None,
            position: Point {
                x: -19998,
                y: -19998,
            },
            cell: Rect {
                x: -19998,
                y: -19998,
                w: 92,
                h: 94,
            },
        }],
        size: 48,
        spacing: Point { x: 95, y: 128 },
        origin: Point::default(),
        font: "Segoe UI".into(),
        font_size: 14,
        native_visible: true,
    }))
    .unwrap();
    c.tick_desktop_layer(now, false).unwrap();
    assert!(
        requests.try_recv().is_err(),
        "must not hide original during loading"
    );
    c.tick_desktop_layer(now + Duration::from_secs(3), false)
        .unwrap();
    let hwnd = c.shell.layer.as_ref().unwrap().surface.hwnd();
    assert!(!hwnd.is_null());
    assert!(matches!(
        requests.try_recv(),
        Ok(Job::DesktopVisibility(false))
    ));
    (c, requests)
}

#[test]
#[ignore = "off-screen native windows, visibility commands intercepted"]
fn visibility_follows_first_frame_and_late_close_never_reclaims_the_shell() {
    let _ole = platform::Ole::start();
    let (mut c, requests) = first_frame();
    let hwnd = c.shell.layer.as_ref().unwrap().surface.hwnd();
    c.set_showing(false, false);
    assert_eq!(
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::IsWindow(hwnd) },
        0
    );
    c.desktop_visibility_received(false, Ok(()));
    assert!(matches!(
        requests.try_recv(),
        Ok(Job::DesktopVisibility(true))
    ));
    c.desktop_visibility_received(true, Ok(()));
    assert!(!c.shell.hiding_native && !c.shell.switching_native);
    assert!(c.shell.layer.is_none() && c.shell.events.is_none());
    assert!(requests.try_recv().is_err());
}

#[test]
#[ignore = "off-screen native windows, visibility commands intercepted"]
fn double_click_rebuilds_the_icon_layer_without_flashing_explorer() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{IsWindow, IsWindowVisible};
    let _ole = platform::Ole::start();
    let (mut c, requests) = first_frame();
    let mut layout = c.shell.layout.clone().unwrap();
    layout.native_visible = false;
    c.layout.options.double_click = true;
    c.desktop_visibility_received(false, Ok(()));
    for _ in 0..3 {
        let hwnd = c.shell.layer.as_ref().unwrap().surface.hwnd();
        assert_ne!(unsafe { IsWindowVisible(hwnd) }, 0);
        c.set_showing(false, true);
        c.tick_desktop_layer(Instant::now(), false).unwrap();
        assert_eq!(unsafe { IsWindow(hwnd) }, 0);
        assert!(c.shell.layer.is_none() && c.shell.events.is_none());
        c.set_showing(true, true);
        c.shell.competing = Some(false);
        c.shell.next_layout = Some(Instant::now() + Duration::from_secs(10));
        c.tick_desktop_layer(Instant::now(), false).unwrap();
        c.desktop_layout_received(Ok(layout.clone())).unwrap();
        c.tick_desktop_layer(Instant::now(), false).unwrap();
        let rebuilt = c.shell.layer.as_ref().unwrap().surface.hwnd();
        assert_ne!(unsafe { IsWindowVisible(rebuilt) }, 0);
        assert!(c.shell.hiding_native && !c.shell.switching_native);
        assert!(
            requests.try_recv().is_err(),
            "unexpected Explorer visibility change"
        );
    }
    c.set_showing(false, true);
    c.close(Instant::now()).unwrap();
    assert!(matches!(
        requests.try_recv(),
        Ok(Job::DesktopVisibility(true))
    ));
    assert!(matches!(requests.try_recv(), Ok(Job::Stop)));
}
