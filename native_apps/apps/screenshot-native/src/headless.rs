//! Synthetic shared memory + Slint software surface. No OS window, hotkey or screen capture.
mod ocr_panel;

use super::*;
use guyantools_native_screenshot_contract::{CaptureMode, Display, Rect, SessionRequest};
use runtime::Bootstrap;
use slint::platform::{
    software_renderer::{MinimalSoftwareWindow, RepaintBufferType},
    Platform, PointerEventButton, WindowAdapter, WindowEvent,
};
use std::os::windows::io::{FromRawHandle, OwnedHandle};
use std::{cell::Cell, time::Duration};
use windows_sys::Win32::{
    Foundation::INVALID_HANDLE_VALUE,
    System::Memory::{
        CreateFileMappingW, MapViewOfFile, UnmapViewOfFile, FILE_MAP_WRITE, PAGE_READWRITE,
    },
};

struct Software(Rc<MinimalSoftwareWindow>);
impl Platform for Software {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, slint::PlatformError> {
        Ok(self.0.clone())
    }
}

#[derive(Default)]
pub(super) struct TestClock(Rc<Cell<u64>>);

impl Platform for TestClock {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, slint::PlatformError> {
        Ok(MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer))
    }

    fn duration_since_start(&self) -> Duration {
        Duration::from_millis(self.0.get())
    }
}

impl TestClock {
    pub(super) fn install() -> Self {
        let clock = Self::default();
        slint::platform::set_platform(Box::new(Self(clock.0.clone()))).unwrap();
        clock
    }

    pub(super) fn frame(
        &self,
        window: &slint::Window,
        elapsed: u64,
    ) -> slint::SharedPixelBuffer<slint::Rgba8Pixel> {
        self.0.set(self.0.get() + elapsed);
        slint::platform::update_timers_and_animations();
        window.take_snapshot().unwrap()
    }
}

fn evidence(name: &str, frame: &slint::SharedPixelBuffer<slint::Rgba8Pixel>) {
    let Some(folder) = std::env::var_os("GUYANTOOLS_SCREENSHOT_TEST_FRAMES") else {
        return;
    };
    let mut bytes = format!("P6\n{} {}\n255\n", frame.width(), frame.height()).into_bytes();
    bytes.reserve(frame.as_slice().len() * 3);
    for pixel in frame.as_slice() {
        bytes.extend_from_slice(&[pixel.r, pixel.g, pixel.b]);
    }
    std::fs::write(std::path::Path::new(&folder).join(name), bytes).unwrap();
}

pub(super) fn display_for(background: &Background) -> Display {
    let physical_bounds = Rect {
        x: background.origin_x as f64,
        y: background.origin_y as f64,
        width: background.width as f64,
        height: background.height as f64,
    };
    Display {
        id: background.display_id,
        scale_factor: 1.0,
        rotation: None,
        logical_bounds: background.logical_bounds,
        physical_bounds,
        work_area: physical_bounds,
    }
}

#[test]
fn save_palette_interpolates_without_repainting_preview_pixels_and_respects_reduced_motion() {
    let clock = TestClock::install();
    let save = ScreenshotSaveWindow::new().unwrap();
    save.window().set_size(slint::PhysicalSize::new(1280, 720));
    let theme = save.global::<UiTheme>();
    apply_ui_theme!(&theme, animated UiPalette);
    let preview = slint::Rgba8Pixel::new(0x20, 0x96, 0x70, 0xff);
    let mut pixels = slint::SharedPixelBuffer::new(64, 64);
    pixels.make_mut_slice().fill(preview);
    save.set_preview_image(slint::Image::from_rgba8(pixels));
    save.set_original_width(64);
    save.set_original_height(64);
    save.set_output_pixel_width(64);
    save.set_output_pixel_height(64);
    save.show().unwrap();
    let render = |ms| clock.frame(save.window(), ms);
    let light = render(1);
    let color =
        |frame: &slint::SharedPixelBuffer<slint::Rgba8Pixel>| frame.as_slice()[10 * 1280 + 500];
    let offset = light
        .as_slice()
        .iter()
        .position(|px| *px == preview)
        .unwrap();
    save.set_animate_appearance(true);
    theme.set_dark(true);
    render(1);
    let middle = render(240);
    let dark = render(300);
    assert!(
        color(&light).r > color(&middle).r && color(&middle).r > color(&dark).r,
        "light={:?} mid={:?} dark={:?}",
        color(&light),
        color(&middle),
        color(&dark)
    );
    assert_eq!(middle.as_slice()[offset], preview);
    assert_eq!(dark.as_slice()[offset], preview);
    evidence("native-save-light.ppm", &light);
    evidence("native-save-theme-mid.ppm", &middle);
    evidence("native-save-dark.ppm", &dark);
    theme.set_reduced_motion(true);
    theme.set_dark(false);
    assert_eq!(color(&render(1)), color(&light));
}

#[test]
fn toolbar_mouse_states_animate_without_moving_the_hit_area() {
    let clock = TestClock::install();
    let overlay = ScreenshotOverlay::new().unwrap();
    let theme = overlay.global::<UiTheme>();
    apply_ui_theme!(&theme, animated UiPalette);
    overlay
        .window()
        .set_size(slint::PhysicalSize::new(800, 450));
    overlay.set_active(true);
    overlay.set_editing(true);
    overlay.set_toolbar_x(24.);
    overlay.set_toolbar_y(100.);
    overlay.show().unwrap();
    let weak = overlay.as_weak();
    overlay.on_select_tool(move |tool| weak.upgrade().unwrap().set_active_tool(tool));
    let center = overlay.get_toolbar_x() + overlay.invoke_tool_button_center(1);
    // Hover at the last rows of the fixed hit target, not on the raised visual.
    let position = slint::LogicalPosition::new(center, 137.);
    let idle = clock.frame(overlay.window(), 1);
    overlay
        .window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    clock.frame(overlay.window(), 1);
    let hover = clock.frame(overlay.window(), 181);
    assert_ne!(idle.as_slice(), hover.as_slice());
    overlay
        .window()
        .dispatch_event(WindowEvent::PointerPressed {
            position,
            button: PointerEventButton::Left,
        });
    clock.frame(overlay.window(), 1);
    let pressed = clock.frame(overlay.window(), 91);
    assert_ne!(hover.as_slice(), pressed.as_slice());
    overlay
        .window()
        .dispatch_event(WindowEvent::PointerReleased {
            position,
            button: PointerEventButton::Left,
        });
    assert_eq!(overlay.get_active_tool(), "rect");
    clock.frame(overlay.window(), 1);
    let selected = clock.frame(overlay.window(), 181);
    evidence("native-toolbar-idle.ppm", &idle);
    evidence("native-toolbar-hover.ppm", &hover);
    evidence("native-toolbar-pressed.ppm", &pressed);
    evidence("native-toolbar-selected.ppm", &selected);
}

#[test]
fn recording_button_is_reachable_in_the_compact_toolbar_only_after_crop_ready() {
    let clock = TestClock::install();
    let w = ScreenshotOverlay::new().unwrap();
    w.window().set_size(slint::PhysicalSize::new(360, 300));
    w.set_active(true);
    w.set_editing(true);
    w.set_toolbar_x(8.);
    w.set_toolbar_y(150.);
    let clicked = Rc::new(Cell::new(false));
    let result = clicked.clone();
    w.on_output(move |kind| result.set(kind == "record"));
    w.show().unwrap();
    for ready in [false, true] {
        w.set_asset_ready(ready);
        clock.frame(w.window(), 1);
        let position = slint::LogicalPosition::new(
            w.get_toolbar_x() + w.invoke_tool_button_center(18),
            w.get_toolbar_y() + w.get_toolbar_height() - 22.,
        );
        assert!(position.x < 360. && position.y < 300.);
        w.window()
            .dispatch_event(WindowEvent::PointerMoved { position });
        w.window().dispatch_event(WindowEvent::PointerPressed {
            position,
            button: PointerEventButton::Left,
        });
        w.window().dispatch_event(WindowEvent::PointerReleased {
            position,
            button: PointerEventButton::Left,
        });
        assert_eq!(clicked.get(), ready);
    }
}

#[test]
fn path_tag_dialog_blocks_click_through_and_saves_named_locations_via_plugin_storage() {
    use slint::{platform::Key, Model};
    let clock = TestClock::install();
    let w = ScreenshotOverlay::new().unwrap();
    let save = ScreenshotSaveWindow::new().unwrap();
    save.window().set_size(slint::PhysicalSize::new(1280, 720));
    apply_ui_theme!(save.global::<UiTheme>(), animated UiPalette);
    let (commands, mut out) = tokio::sync::mpsc::unbounded_channel();
    let (events, mut input) = tokio::sync::mpsc::unbounded_channel();
    let pins = PinManager::new(commands.clone());
    let state = Rc::new(Overlay {
        commands,
        events,
        current: RefCell::new(None),
        recorder: RefCell::new(None),
        save_ui: Some(save.clone_strong()),
        save_state: RefCell::new(None),
        first_frame: Rc::new(RefCell::new(None)),
        has_notifier: true,
        pins,
    });
    wire_input(&w, &state);
    wire_save_window(&save, &state, &w);
    let (_owner, background) = frame(1280, 720);
    let id = String::from("path-tags");
    let desktop = r"C:\Test\Desktop";
    state
        .control(
            &w,
            Control::Open(Bootstrap {
                session_id: id.clone(),
                request: SessionRequest {
                    mode: CaptureMode::Region,
                },
                display: display_for(&background),
                test_background: Some(background),
                ocr_provider: None,
                save_options: runtime::SaveOptions {
                    desktop_directory: Some(desktop.into()),
                    allow_fixed_directories: true,
                    ..Default::default()
                },
            }),
        )
        .unwrap();
    w.invoke_pointer_pressed(120., 100.);
    w.invoke_pointer_moved(440., 260.);
    w.invoke_pointer_released(440., 260.);
    let asset = json!({"assetId":"sample","width":320,"height":160,"displayId":9,
        "logicalRegion":{"x":-1160,"y":100,"width":320,"height":160},"capturedAt":"test"});
    let reply = |channel, value| state.event(&w, Event::Reply(id.clone(), channel, Ok(value)));
    reply(CHANNEL_CAPTURE, asset);
    state.event(&w, Event::MaskDrawn(id.clone(), true));
    let wait_for = |input: &mut tokio::sync::mpsc::UnboundedReceiver<Event>,
                    done: &dyn Fn() -> bool| {
        let deadline = Instant::now() + Duration::from_secs(3);
        while !done() {
            if let Ok(message) = input.try_recv() {
                state.event(&w, message);
            } else {
                assert!(Instant::now() < deadline, "native worker event timed out");
                std::thread::sleep(Duration::from_millis(1));
            }
        }
    };
    wait_for(&mut input, &|| w.get_asset_ready());
    w.invoke_output("file".into());
    assert!(save.window().is_visible() && !w.window().is_visible());
    reply(FIXED_DIRECTORIES_GET, json!([]));
    let render = |elapsed| clock.frame(save.window(), elapsed);
    render(1);
    render(45);
    wait_for(&mut input, &|| save.get_preview_image().size().width > 0);
    evidence("native-save-before-tag.ppm", &render(1));
    let click = |x, y| {
        let position = slint::LogicalPosition::new(x, y);
        use WindowEvent::{PointerMoved, PointerPressed, PointerReleased};
        for event in [
            PointerMoved { position },
            PointerPressed {
                position,
                button: PointerEventButton::Left,
            },
            PointerReleased {
                position,
                button: PointerEventButton::Left,
            },
        ] {
            save.window().dispatch_event(event);
        }
    };
    let key = |k: Key| {
        save.window()
            .dispatch_event(WindowEvent::KeyPressed { text: k.into() });
        save.window()
            .dispatch_event(WindowEvent::KeyReleased { text: k.into() });
    };

    click(997., 214.); // + on the fixed locations row
    assert!(save.get_path_dialog_open());
    render(1);
    let solid_dialog = render(240);
    evidence("native-add-path-dialog.ppm", &solid_dialog);
    let mut backdrop = slint::SharedPixelBuffer::new(24, 16);
    backdrop
        .make_mut_slice()
        .fill(slint::Rgba8Pixel::new(32, 96, 150, 255));
    save.set_blurred_backdrop(slint::Image::from_rgba8(backdrop));
    save.set_acrylic(true);
    let glass_dialog = render(1);
    // A clear part of the modal must blend with the window's material, while
    // the output preview remains the exact crop (the dim layer is only UI).
    let panel = 450 * 1280 + 420;
    assert!(glass_dialog.as_slice()[panel].r < solid_dialog.as_slice()[panel].r - 20);
    // A flat blurred backdrop remains flat across the sharp edge of the crop
    // beneath the dialog. This fails if only the tint alpha is lowered.
    let across_crop = 450 * 1280 + 605;
    assert_eq!(
        glass_dialog.as_slice()[panel],
        glass_dialog.as_slice()[across_crop]
    );
    evidence("native-add-path-acrylic.ppm", &glass_dialog);
    save.set_acrylic(false);
    render(1);
    click(1254., 24.); // save window close is behind the modal shield
    assert!(save.window().is_visible() && save.get_path_dialog_open());
    key(Key::Tab);
    key(Key::Backtab);
    key(Key::Return);
    assert_eq!(save.get_path_dialog_error(), "请输入标签名称。");
    key(Key::Escape);
    assert!(!save.get_path_dialog_open());
    assert_eq!(save.get_save_directory(), desktop);
    assert_eq!(save.get_fixed_directories().row_count(), 0);
    render(1);
    render(250);

    key(Key::Return); // focus returns to +
    assert!(save.get_path_dialog_open());
    let folder = std::env::temp_dir();
    let path = folder.to_str().unwrap();
    save.set_path_dialog_label("工作截图".into());
    state.event(
        &w,
        Event::FolderPicked(
            id.clone(),
            save::FolderIntent::TagDraft,
            Ok(Some(folder.clone())),
        ),
    );
    assert_eq!(save.get_path_dialog_directory(), path);
    assert_eq!(save.get_save_directory(), desktop);
    render(1);
    key(Key::Return);
    let command_for = |out: &mut tokio::sync::mpsc::UnboundedReceiver<Command>, channel| {
        std::iter::from_fn(|| out.try_recv().ok()).find(|c| c.channel == channel)
    };
    let mut write = None;
    let deadline = Instant::now() + Duration::from_secs(3);
    while write.is_none() {
        if let Ok(message) = input.try_recv() {
            state.event(&w, message);
        }
        write = command_for(&mut out, FIXED_DIRECTORIES_SET);
        assert!(Instant::now() < deadline, "path tag was not stored");
        if write.is_none() {
            std::thread::sleep(Duration::from_millis(1));
        }
    }
    let saved_tags = write.unwrap().payload["value"].clone();
    assert_eq!(saved_tags, json!([{"path":path,"label":"工作截图"}]));
    assert_eq!(save.get_fixed_directories().row_count(), 0); // wait for host acknowledgement
    reply(FIXED_DIRECTORIES_SET, json!(null));
    assert_eq!(save.get_save_directory(), path);
    assert!(!save.get_path_dialog_open());
    reply(FIXED_DIRECTORIES_GET, saved_tags);
    assert_eq!(
        save.get_fixed_directories().row_data(0).unwrap().label,
        "工作截图"
    );
    render(1);
    render(250);
    evidence("native-save-tag-row.ppm", &render(181));
    // Desktop stays on the same row, even when the selected directory changes.
    click(949., 214.);
    assert_eq!(save.get_save_directory(), desktop);
    click(1001., 214.);
    assert_eq!(save.get_save_directory(), path);

    let overflow: Vec<_> = (1..=6)
        .map(|n| {
            json!({"path":folder.join(format!("archive-{n}")),
                "label":format!("存档截图常用保存目录第{n}号")})
        })
        .collect();
    reply(FIXED_DIRECTORIES_GET, json!(overflow));
    render(1);
    save.window().dispatch_event(WindowEvent::PointerScrolled {
        position: slint::LogicalPosition::new(1100., 214.),
        delta_x: 0.,
        delta_y: -2000.,
    });
    render(1);
    click(1180., 214.);
    assert_eq!(
        save.get_save_directory().as_str(),
        folder.join("archive-6").to_str().unwrap()
    );
    click(949., 214.);
    assert_eq!(save.get_save_directory(), desktop);
    // Remove from the scrolled end of the strip without changing the chosen directory.
    click(1209., 214.);
    let remove = command_for(&mut out, FIXED_DIRECTORIES_SET).unwrap();
    assert_eq!(remove.payload["value"].as_array().unwrap().len(), 5);
    reply(FIXED_DIRECTORIES_SET, json!(null));
    assert_eq!(save.get_fixed_directories().row_count(), 5);

    save.set_save_directory(path.into());
    save.set_file_name("guyantools-ui-fixture".into());
    // Esc in the save phase never reopens the capture overlay.
    save.invoke_focus();
    key(Key::Escape);
    assert!(save.window().is_visible() && !w.window().is_visible());
    save.invoke_save_file();
    let output = command_for(&mut out, CHANNEL_OUTPUT).unwrap();
    assert_eq!(
        output.payload["filePath"],
        json!(folder.join("guyantools-ui-fixture.png"))
    );
    reply(CHANNEL_OUTPUT, json!({"accepted":true}));
    assert!(!save.window().is_visible() && !w.window().is_visible());
}

pub(super) fn frame(width: u32, height: u32) -> (OwnedHandle, Background) {
    let suffix = format!(
        "{:036x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let mapping_name = format!(r"Local\GuYanTools.Screenshot.{suffix}");
    let name: Vec<_> = mapping_name.encode_utf16().chain([0]).collect();
    let size = width * height * 4;
    let raw = unsafe {
        CreateFileMappingW(
            INVALID_HANDLE_VALUE,
            std::ptr::null(),
            PAGE_READWRITE,
            0,
            size,
            name.as_ptr(),
        )
    };
    assert!(!raw.is_null());
    let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
    let view = unsafe { MapViewOfFile(raw, FILE_MAP_WRITE, 0, 0, size as usize) };
    assert!(!view.Value.is_null());
    unsafe {
        let data = std::slice::from_raw_parts_mut(view.Value.cast::<u8>(), size as usize);
        for px in data.as_chunks_mut::<4>().0 {
            px.copy_from_slice(&[16, 64, 240, 0]);
        }
        UnmapViewOfFile(view);
    }
    (
        handle,
        Background {
            display_id: 9,
            origin_x: -(width as i32),
            origin_y: 0,
            width,
            height,
            logical_bounds: Rect {
                x: -(width as f64),
                y: 0.,
                width: width as f64,
                height: height as f64,
            },
            pixel_format: "bgra8".into(),
            byte_size: size as usize,
            stride: 4 * width,
            mapping_name,
        },
    )
}

#[test]
fn mask_accepts_an_early_drag_then_reuses_the_same_hidden_window() {
    let surface = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    slint::platform::set_platform(Box::new(Software(surface.clone()))).unwrap();
    let w = ScreenshotOverlay::new().unwrap();
    let (commands, mut out) = tokio::sync::mpsc::unbounded_channel();
    let (events, mut input) = tokio::sync::mpsc::unbounded_channel();
    let pins = PinManager::new(commands.clone());
    let state = Rc::new(Overlay {
        commands,
        events,
        current: RefCell::new(None),
        recorder: RefCell::new(None),
        save_state: RefCell::new(None),
        save_ui: None,
        first_frame: Rc::new(RefCell::new(None)),
        has_notifier: true,
        pins,
    });
    wire_input(&w, &state);
    let (_owner, bg) = frame(1280, 720);
    let open = |id: &str| {
        state
            .control(
                &w,
                Control::Open(Bootstrap {
                    session_id: id.into(),
                    request: SessionRequest {
                        mode: CaptureMode::Region,
                    },
                    display: display_for(&bg),
                    test_background: Some(bg.clone()),
                    ocr_provider: None,
                    save_options: Default::default(),
                }),
            )
            .unwrap()
    };
    state.control(&w, Control::Prepare).unwrap();
    assert!(!w.window().is_visible());
    open("first");
    assert!(w.get_active() && !w.get_background_ready());
    let buffer = w.window().take_snapshot().unwrap();
    assert_eq!(
        buffer.as_slice()[10].a,
        51,
        "gray mask before the first texture"
    );
    let move_to = |x, y| {
        w.window().dispatch_event(WindowEvent::PointerMoved {
            position: slint::LogicalPosition::new(x, y),
        });
    };
    let press = |x, y| {
        move_to(x, y);
        w.window().dispatch_event(WindowEvent::PointerPressed {
            position: slint::LogicalPosition::new(x, y),
            button: PointerEventButton::Left,
        });
    };
    let release = |x, y| {
        w.window().dispatch_event(WindowEvent::PointerReleased {
            position: slint::LogicalPosition::new(x, y),
            button: PointerEventButton::Left,
        });
    };
    let click = |x, y| {
        press(x, y);
        release(x, y);
    };
    // A real drag has several renders between press and release, including
    // movements too small to create a valid selection.
    press(120., 100.);
    move_to(122., 103.);
    assert!(!w.get_has_selection());
    for (x, y) in [(132., 111.), (200., 180.), (440., 260.)] {
        move_to(x, y);
        let _frame = w.window().take_snapshot().unwrap();
        assert!(w.get_has_selection() && !w.get_editing());
        assert_eq!(w.get_selection_width(), x - 120.);
        assert_eq!(w.get_selection_height(), y - 100.);
    }
    release(440., 260.);
    assert!(w.get_editing() && !w.get_asset_ready());
    assert_eq!(w.get_toolbar_x(), 8.0);
    assert_eq!(w.get_toolbar_y(), 268.0);
    let crop = std::iter::from_fn(|| out.try_recv().ok())
        .find(|v| v.channel == CHANNEL_CAPTURE)
        .unwrap();
    assert_eq!(
        crop.payload["pixelRegion"],
        json!({"x":120,"y":100,"width":320,"height":160})
    );
    let asset = json!({
        "assetId": "a", "width":320, "height":160, "displayId":9,
        "logicalRegion": {"x":-1160, "y":100, "width":320, "height":160},
        "capturedAt":"test"
    });
    state.event(&w, Event::Reply("first".into(), CHANNEL_CAPTURE, Ok(asset)));
    assert!(!w.get_asset_ready());
    let mut next = || {
        let t = Instant::now();
        loop {
            if let Ok(message) = input.try_recv() {
                break message;
            }
            assert!(t.elapsed().as_secs() < 3, "image worker timed out");
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
    };
    state.event(&w, next());
    state.event(&w, next());
    assert!(!w.get_background_ready());
    state.event(&w, Event::MaskDrawn("first".into(), true));
    assert!(w.get_asset_ready() && w.get_background_ready() && w.get_crop_ready());
    assert_eq!(
        &w.get_captured_image().to_rgba8().unwrap().as_bytes()[..4],
        &[240, 64, 16, 255]
    );
    // Toolbar clicks are outside the crop and must not create a one-point
    // annotation or change the selected image bounds.
    w.window().take_snapshot().unwrap();
    let toolbar_click = |index| {
        click(
            w.get_toolbar_x() + w.invoke_tool_button_center(index),
            w.get_toolbar_y() + w.get_toolbar_height() / 2.,
        )
    };
    toolbar_click(10);
    assert_eq!(w.get_selection_x(), 120.);
    assert_eq!(w.get_selection_width(), 320.);
    toolbar_click(1);
    assert_eq!(w.get_active_tool(), "rect");
    assert_eq!(w.get_selection_x(), 120.0);
    assert_eq!(w.get_selection_y(), 100.0);
    assert_eq!(w.get_selection_width(), 320.0);
    assert_eq!(w.get_selection_height(), 160.0);
    press(135., 120.);
    move_to(150., 130.);
    move_to(170., 145.);
    let i = (320 * 30 + 50) * 4;
    let deadline = Instant::now() + std::time::Duration::from_secs(3);
    loop {
        let pixels = w.get_captured_image().to_rgba8().unwrap();
        if pixels.as_bytes()[i..i + 4] == [255, 59, 48, 255] {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "live annotation preview timed out"
        );
        state.event(&w, next());
    }
    // The rectangle is already visible while the pointer is still down.
    assert_eq!(
        &w.get_captured_image().to_rgba8().unwrap().as_bytes()[i..i + 4],
        &[255, 59, 48, 255]
    );
    release(170., 145.);
    assert_eq!(w.get_annotation_count(), 1);
    assert!(w.get_can_undo() && !w.get_can_redo());
    toolbar_click(10);
    assert_eq!(w.get_annotation_count(), 0);
    assert!(w.get_can_redo());
    toolbar_click(11);
    assert_eq!(w.get_annotation_count(), 1);
    toolbar_click(12);
    assert_eq!(w.get_annotation_count(), 0);
    while w.get_captured_image().to_rgba8().unwrap().as_bytes()[i] != 240 {
        state.event(&w, next());
    }
    assert_eq!(
        &w.get_captured_image().to_rgba8().unwrap().as_bytes()[i..i + 4],
        &[240, 64, 16, 255]
    );
    toolbar_click(6);
    assert_eq!(w.get_active_tool(), "pen");
    press(180., 120.);
    move_to(200., 140.);
    let pen_i = (320 * 30 + 70) * 4;
    // Hold a completed frame while another move arrives, just as on a large
    // crop where the mouse is faster than the pixel worker.
    let pending = loop {
        let msg = next();
        if let Event::Image(_, Ok(ImageUpdate::Preview(_, pixels))) = &msg {
            if pixels.as_bytes()[pen_i] == 255 {
                break msg;
            }
        }
        state.event(&w, msg);
    };
    move_to(240., 160.);
    state.event(&w, pending);
    let frame = w.window().take_snapshot().unwrap();
    assert_eq!(
        frame.as_slice()[130 * 1280 + 190],
        slint::Rgba8Pixel::new(255, 59, 48, 255)
    );
    release(240., 160.);
    assert_eq!(w.get_selection_width(), 320.);
    assert_eq!(w.get_selection_height(), 160.);
    // Only the latest asset identity crosses the boundary, even with annotations.
    toolbar_click(18);
    let record = std::iter::from_fn(|| out.try_recv().ok())
        .find(|v| v.channel == CHANNEL_RECORD)
        .unwrap();
    assert_eq!(record.session_id, "first");
    assert_eq!(record.payload, json!({ "assetId": "a" }));
    assert!(!w.get_asset_ready());
    toolbar_click(18);
    assert!(!std::iter::from_fn(|| out.try_recv().ok()).any(|v| v.channel == CHANNEL_RECORD));
    state.event(
        &w,
        Event::Reply("first".into(), CHANNEL_RECORD, Err("unavailable".into())),
    );
    assert!(w.get_asset_ready() && w.get_output_failed() && w.window().is_visible());
    assert!(w.get_status().contains("录屏"));
    toolbar_click(15);
    assert!(!w.window().is_visible() && !w.get_active());
    assert_eq!(w.get_background_image().size().width, 0);
    assert_eq!(w.get_captured_image().size().width, 0);
    open("second");
    state.event(&w, Event::Image("first".into(), Err("stale".into())));
    state.control(&w, Control::Dismiss("first".into())).unwrap();
    assert!(w.window().is_visible() && state.is_current("second"));
    assert!(!w.get_editing() && !w.get_has_selection() && !w.get_asset_ready());
    assert_eq!(
        (w.get_selection_width(), w.get_selection_height()),
        (0., 0.)
    );
    assert_eq!(w.get_active_tool(), "select");
    w.window().take_snapshot().unwrap();
    click(500., 200.);
    assert!(!w.get_editing() && !w.get_has_selection());
    press(720., 420.);
    move_to(701., 400.);
    w.window().take_snapshot().unwrap();
    move_to(340., 250.);
    release(340., 250.);
    assert!(w.get_editing());
    assert_eq!(w.get_selection_x(), 340.);
    assert_eq!(w.get_selection_y(), 250.);
    assert_eq!(w.get_selection_width(), 380.);
    assert_eq!(w.get_selection_height(), 170.);
    // Editing mode keeps the same selection state machine alive: empty image
    // space moves the region, while the lower-right handle resizes it. This is
    // the path that used to be missing after the first crop was committed.
    press(500., 330.);
    move_to(550., 360.);
    release(550., 360.);
    assert_eq!((w.get_selection_x(), w.get_selection_y()), (390., 280.));
    assert_eq!(
        (w.get_selection_width(), w.get_selection_height()),
        (380., 170.)
    );
    press(770., 450.);
    move_to(820., 500.);
    release(820., 500.);
    assert_eq!((w.get_selection_x(), w.get_selection_y()), (390., 280.));
    assert_eq!(
        (w.get_selection_width(), w.get_selection_height()),
        (430., 220.)
    );
    state
        .control(&w, Control::Dismiss("second".into()))
        .unwrap();
    assert!(!w.window().is_visible() && state.current.borrow().is_none());
    open("third");
    w.window().take_snapshot().unwrap();
    press(340., 250.);
    move_to(540., 500.);
    release(540., 500.);
    assert!(w.get_editing());
    assert_eq!(w.get_selection_width(), 200.);
    assert_eq!(w.get_selection_height(), 250.);
    // Text is an inline editor, not a pre-filled floating form. The real
    // TextInput owns the caret while the session owns commit/cancel semantics.
    toolbar_click(5);
    assert_eq!(w.get_active_tool(), "text");
    click(400., 300.);
    assert!(w.get_text_input_visible());
    w.set_annotation_text("hello".into());
    w.invoke_text_edited();
    w.invoke_commit_text();
    assert!(!w.get_text_input_visible());
    assert_eq!(w.get_annotation_count(), 1);
    w.invoke_cancel();
}

#[test]
fn mixed_dpi_crop_and_mapping_metadata_are_bounded() {
    let (_owner, mut bg) = frame(10, 10);
    bg.logical_bounds.width = 8.;
    bg.logical_bounds.height = 8.;
    assert_eq!(
        Crop::from_local(
            Rect {
                x: 1.,
                y: 1.,
                width: 6.,
                height: 6.
            },
            &bg
        ),
        Some(Crop {
            x: 1,
            y: 1,
            width: 8,
            height: 8
        })
    );
    assert_eq!(
        Crop::from_local(
            Rect {
                x: 8.,
                y: 2.,
                width: 8.,
                height: 6.
            },
            &bg
        ),
        None
    );
    assert!(bg.validate().is_ok());
    bg.stride += 4;
    assert!(bg.validate().is_err());
    bg.stride -= 4;
    bg.byte_size -= 1;
    assert!(bg.validate().is_err());
    bg.byte_size += 1;
    bg.mapping_name = "unrelated".into();
    assert!(bg.validate().is_err());
}

#[test]
fn fractional_dpi_pointer_rounding_does_not_add_a_crop_column() {
    let (_owner, small) = frame(10, 10);
    let bg = Background {
        width: 2560,
        height: 1440,
        logical_bounds: Rect {
            width: 2048.,
            height: 1152.,
            ..small.logical_bounds
        },
        ..small
    };
    let logical = |px| f64::from(px / 1.25_f32);
    let (x, y) = (logical(641.), logical(444.));
    assert_eq!(
        Crop::from_local(
            Rect {
                x,
                y,
                width: logical(1271.) - x,
                height: logical(830.) - y,
            },
            &bg,
        ),
        Some(Crop {
            x: 641,
            y: 444,
            width: 630,
            height: 386,
        })
    );
}

#[test]
#[ignore = "synthetic worker benchmark; not a desktop visibility measurement"]
fn measure_shared_frame_worker() {
    let (_owner, bg) = frame(3440, 1440);
    let mut conversion = vec![];
    let mut ready = vec![];
    for n in 0..21 {
        let (tx, rx) = std::sync::mpsc::channel();
        let started = Instant::now();
        let worker = pixels::start(bg.clone(), move |update| {
            let _ = tx.send(update);
        })
        .unwrap();
        let ImageUpdate::Background(pixels, ms) = rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .unwrap()
            .unwrap()
        else {
            panic!("expected background");
        };
        let total = started.elapsed().as_secs_f64() * 1000.;
        assert_eq!(&pixels.as_bytes()[..4], &[240, 64, 16, 255]);
        if n > 0 {
            conversion.push(ms);
            ready.push(total);
        }
        drop(worker);
    }
    for (name, mut times) in [
        ("mapping + conversion", conversion),
        ("worker through delivery", ready),
    ] {
        times.sort_by(f64::total_cmp);
        println!(
            "{name}, n=20, p50={:.2} ms, p95={:.2} ms",
            times[9], times[18]
        );
    }
}

#[test]
fn native_pin_windows_support_multiple_instances_and_close_restore_destroy() {
    let _clock = TestClock::install();
    let (first_owner, first_frame) = frame(16, 8);
    let (second_owner, second_frame) = frame(16, 8);
    let (commands, _receiver) = tokio::sync::mpsc::unbounded_channel();
    let pins = PinManager::new(commands);

    pins.create(41, first_frame, Vec::new()).unwrap();
    pins.create(42, second_frame, Vec::new()).unwrap();
    assert!(pins.close(41));
    assert!(pins.restore(41));
    assert!(pins.close(42));
    assert_eq!(pins.restore_last(), Some(42));
    assert!(pins.destroy(41));
    assert!(!pins.restore(41));
    assert!(pins.destroy(42));

    drop((first_owner, second_owner));
}

#[test]
fn plugin_capture_owns_a_raw_bgra_mapping_and_can_crop_it() {
    let bounds = Rect {
        x: 0.0,
        y: 0.0,
        width: 1.0,
        height: 1.0,
    };
    let display = Display {
        id: 1,
        scale_factor: 1.0,
        rotation: None,
        logical_bounds: bounds,
        physical_bounds: bounds,
        work_area: bounds,
    };
    let captured = capture::capture(&display, "00000000-0000-4000-8000-000000000001").unwrap();
    let pixels = captured
        .background
        .crop_pixels(Crop {
            x: 0,
            y: 0,
            width: 1,
            height: 1,
        })
        .unwrap();
    assert_eq!(pixels.width(), 1);
    assert_eq!(pixels.height(), 1);
    assert_eq!(pixels.as_bytes().len(), 4);
    assert_eq!(pixels.as_bytes()[3], 255);
}

#[test]
fn recording_toolbar_in_both_layouts_and_playback_handoff() {
    let clock = TestClock::install();
    let bar = RecordingToolbar::new().unwrap();
    apply_ui_theme!(bar.global::<UiTheme>(), animated UiPalette);
    let display = |v: &[&str]| {
        slint::ModelRc::new(slint::VecModel::from(
            v.iter()
                .map(|s| slint::SharedString::from(*s))
                .collect::<Vec<_>>(),
        ))
    };
    bar.set_devices(display(&["系统默认输入", "USB 话筒"]));
    bar.set_targets(display(&["当前选区", "测试窗口"]));
    bar.set_encoders(display(&["自动选择", "仅硬件编码", "CPU 软件编码"]));
    bar.set_dimensions("1279 × 719".into());
    bar.set_has_recovery(true);
    bar.set_selection("MP4   ·   H.264   ·   边缘补齐至 1280 × 720".into());
    let clicked = Rc::new(RefCell::new(String::new()));
    let result = clicked.clone();
    bar.on_command(move |action| *result.borrow_mut() = action.to_string());
    let shot = |name: &str, width, height| {
        bar.window()
            .set_size(slint::PhysicalSize::new(width, height));
        clock.frame(bar.window(), 5);
        let pixels = clock.frame(bar.window(), 400);
        assert_eq!((pixels.width(), pixels.height()), (width, height));
        evidence(name, &pixels);
        pixels
    };
    let click = |x, y| {
        let position = slint::LogicalPosition::new(x, y);
        bar.window()
            .dispatch_event(WindowEvent::PointerMoved { position });
        bar.window().dispatch_event(WindowEvent::PointerPressed {
            position,
            button: PointerEventButton::Left,
        });
        bar.window().dispatch_event(WindowEvent::PointerReleased {
            position,
            button: PointerEventButton::Left,
        });
        clicked.take()
    };
    bar.show().unwrap();
    shot("recording-idle.ppm", 706, 78);
    assert_eq!(click(600., 39.), "toggle");
    assert_eq!(click(534., 39.), "settings");
    click(328., 38.);
    assert!(bar.get_system_audio());
    bar.set_expanded(true);
    let settings = shot("recording-settings.ppm", 706, 446);
    assert_eq!(click(600., 39.), "toggle");
    assert_eq!(click(644., 403.), "recover");
    click(615., 190.);
    assert_eq!(bar.get_quality(), "自定义");
    click(647., 109.);
    assert!(!bar.get_include_cursor());
    bar.set_expanded(false);
    bar.global::<UiTheme>().set_dark(true);
    clock.frame(bar.window(), 1);
    clock.frame(bar.window(), 500);
    shot("recording-compact.ppm", 440, 116);
    assert_eq!(click(334., 39.), "toggle");
    click(310., 94.);
    assert!(bar.get_microphone());
    bar.set_expanded(true);
    let advanced = shot("recording-advanced.ppm", 440, 524);
    bar.set_expanded(false);
    bar.set_phase("recording".into());
    bar.set_status("1280 × 720  ·  DXGI".into());
    bar.set_encoder("NVIDIA H.264".into());
    bar.set_clock("00:04:23".into());
    bar.set_meter("30 FPS  ·  117.1 MB".into());
    let active = shot("recording-active.ppm", 706, 78);
    assert_eq!(click(648., 39.), "stop");
    bar.set_phase("paused".into());
    bar.set_meter("已暂停  ·  117.1 MB".into());
    bar.set_selection("D3D11 纹理编码  ·  7890 帧  ·  跳过 0 帧".into());
    shot("recording-paused.ppm", 440, 116);
    assert_eq!(click(310., 39.), "toggle");
    bar.set_expanded(true);
    shot("recording-levels.ppm", 440, 272);
    assert_eq!(click(394., 39.), "stop");
    bar.set_expanded(false);
    bar.set_phase("idle".into());
    bar.set_message("麦克风不可用，请检查录音权限和设备".into());
    shot("recording-error.ppm", 440, 152);
    assert_eq!(click(334., 39.), "toggle");
    bar.set_message("".into());
    shot("recording-small.ppm", 360, 152);
    click(33., 128.);
    assert!(!bar.get_system_audio());
    assert_eq!(click(250., 39.), "toggle");
    if let Some(folder) = std::env::var_os("GUYANTOOLS_SCREENSHOT_TEST_FRAMES") {
        let mut sheet = image::RgbaImage::from_pixel(1202, 580, image::Rgba([227, 234, 241, 255]));
        for (frame, x, y) in [(settings, 20, 20), (active, 20, 482), (advanced, 742, 28)] {
            let rgba = image::RgbaImage::from_raw(
                frame.width(),
                frame.height(),
                frame.as_bytes().to_vec(),
            )
            .unwrap();
            image::imageops::overlay(&mut sheet, &rgba, x, y);
        }
        sheet.save(std::path::Path::new(&folder).join("toolbar.png")).unwrap();
    }
}
