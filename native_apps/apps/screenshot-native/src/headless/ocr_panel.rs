use super::*;
use guyantools_native_screenshot_contract::OcrLine;
use slint::platform::Key;

fn drag(w: &ScreenshotOverlay, from: (f32, f32), to: (f32, f32)) {
    let start = slint::LogicalPosition::new(from.0, from.1);
    let position = slint::LogicalPosition::new(to.0, to.1);
    let button = PointerEventButton::Left;
    w.window()
        .dispatch_event(WindowEvent::PointerMoved { position: start });
    w.window().dispatch_event(WindowEvent::PointerPressed {
        position: start,
        button,
    });
    w.window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    w.window()
        .dispatch_event(WindowEvent::PointerReleased { position, button });
}

fn shortcut(w: &ScreenshotOverlay, key: &str) {
    for text in [Key::Control.into(), key.into()] {
        w.window().dispatch_event(WindowEvent::KeyPressed { text });
    }
    for text in [key.into(), Key::Control.into()] {
        w.window().dispatch_event(WindowEvent::KeyReleased { text });
    }
}

#[test]
fn ocr_hints_flip_at_top_and_clear_the_panel_and_window_edges() {
    let clock = TestClock::install();
    let w = ScreenshotOverlay::new().unwrap();
    apply_ui_theme!(w.global::<UiTheme>(), animated UiPalette);
    w.window().set_size(slint::PhysicalSize::new(1000, 680));
    w.set_active(true);
    w.set_editing(true);
    w.set_ocr_visible(true);
    w.set_ocr_status("识别到 1 行文字".into());
    w.set_ocr_text("text".into());
    w.set_selection_x(64.);
    w.set_selection_width(500.);
    w.set_toolbar_y(320.);
    w.show().unwrap();
    // Panel right edge is 992. At the top the hints overlap the text view.
    // At the bottom they extend outside the rounded panel.
    for (y, hint_top, direction) in [(8., 55, "below"), (554., 533, "above")] {
        w.set_selection_y(y);
        for (x, action) in [(934., "copy"), (966., "close")] {
            w.window().dispatch_event(WindowEvent::PointerExited);
            clock.frame(w.window(), 1);
            let idle = clock.frame(w.window(), 400);
            w.window().dispatch_event(WindowEvent::PointerMoved {
                position: slint::LogicalPosition::new(x, y + 26.),
            });
            clock.frame(w.window(), 1);
            clock.frame(w.window(), 320);
            let hint = clock.frame(w.window(), 300);
            evidence(&format!("ocr-{action}-{direction}.ppm"), &hint);
            let changed = |x: usize, y: usize| {
                let i = y * 1000 + x;
                hint.as_slice()[i] != idle.as_slice()[i]
            };
            let row = hint_top + 13;
            assert!(
                (860..994).filter(|&x| changed(x, row)).count() > 80,
                "{action} {direction}"
            );
            assert!((995..1000).all(|x| !changed(x, row)));
        }
    }
}

#[test]
fn ocr_panel_selects_scrolled_text_copies_source_and_closes_without_leaving_the_editor() {
    let clock = TestClock::install();
    let w = ScreenshotOverlay::new().unwrap();
    apply_ui_theme!(w.global::<UiTheme>(), animated UiPalette);
    let (commands, mut out) = tokio::sync::mpsc::unbounded_channel();
    let (events, _input) = tokio::sync::mpsc::unbounded_channel();
    let state = Rc::new(Overlay {
        pins: PinManager::new(commands.clone()),
        commands,
        events,
        current: RefCell::new(None),
        recorder: RefCell::new(None),
        save_state: RefCell::new(None),
        save_ui: None,
        first_frame: Rc::new(RefCell::new(None)),
        has_notifier: true,
    });
    wire_input(&w, &state);
    let (_owner, bg) = frame(1280, 720);
    state
        .control(
            &w,
            Control::Open(Bootstrap {
                session_id: "fixture".into(),
                request: SessionRequest {
                    mode: CaptureMode::Region,
                },
                display: display_for(&bg),
                test_background: Some(bg),
                ocr_provider: None,
                save_options: Default::default(),
            }),
        )
        .unwrap();
    clock.frame(w.window(), 1);
    drag(&w, (24., 8.), (632., 402.));
    let mut source = String::from("abcdefghijk\n  中文\t姓名\t年龄\n  0001\t\t20\n\n");
    for i in 4..20 {
        source.push_str(&format!(
            "line{i:02}   {}   tail{i:02}\n",
            "detail".repeat(12)
        ));
    }
    source.push_str("}\telapsedMs: 5769.7");
    let result = OcrResult {
        session_id: "fixture".into(),
        asset_id: "asset".into(),
        crop_revision: 1,
        provider: "test".into(),
        backend: "test".into(),
        model: "test".into(),
        language: "zh".into(),
        text: source.clone(),
        lines: source
            .lines()
            .enumerate()
            .map(|(i, text)| OcrLine {
                text: text.into(),
                confidence: 1.,
                rect: Rect {
                    x: 10.,
                    y: 16. * i as f64,
                    width: 200.,
                    height: 15.,
                },
                words: vec![],
            })
            .collect(),
        elapsed_ms: 0.,
        warnings: vec![],
    };
    {
        let mut current = state.current.borrow_mut();
        let s = current.as_mut().unwrap();
        s.asset = Some(result.asset_id.clone());
        assert_eq!(s.crop_revision, result.crop_revision);
        s.image(
            &w,
            ImageUpdate::Cropped(1, s.crop.unwrap(), pixels::Pixels::new(608, 394)),
        );
        s.apply_ocr_result(&w, s.ocr_generation, Ok((result, json!({}))));
    }
    assert!(w.get_ocr_visible() && w.get_editing() && w.get_asset_ready());
    clock.frame(w.window(), 500);
    let mut clipboard = || {
        std::iter::from_fn(|| out.try_recv().ok())
            .find(|c| c.channel == CLIPBOARD_WRITE)
            .map(|c| c.payload["text"].as_str().unwrap().to_string())
    };
    let acknowledge = || {
        state.event(
            &w,
            Event::Reply("fixture".into(), CLIPBOARD_WRITE, Ok(Value::Null)),
        )
    };
    let px = w.invoke_measure_ocr_text("0000000000".into()) / 10.;
    let start = 640. + 16.;
    drag(&w, (start, 70.), (start, 70.));
    shortcut(&w, "c");
    assert!(
        clipboard().is_none(),
        "an empty selection cannot copy the document"
    );
    clock.frame(w.window(), 500);
    drag(&w, (start + 2. * px, 70.), (start + 6. * px, 70.));
    shortcut(&w, "c");
    assert_eq!(clipboard().as_deref(), Some("cdef"));
    acknowledge();
    clock.frame(w.window(), 500);
    // Select from inside a Chinese cell through a row with a missing cell.
    let han = w.invoke_measure_ocr_text("中".into());
    drag(&w, (start + 2. * px + han, 91.), (980., 112.));
    shortcut(&w, "c");
    assert_eq!(clipboard().as_deref(), Some("文\t姓名\t年龄\n  0001\t\t20"));
    acknowledge();
    shortcut(&w, "a");
    shortcut(&w, "c");
    assert_eq!(clipboard().as_deref(), Some(source.as_str()));
    acknowledge();

    let position = slint::LogicalPosition::new(770., 140.);
    w.window().dispatch_event(WindowEvent::PointerScrolled {
        position,
        delta_x: -1000.,
        delta_y: -1000.,
    });
    clock.frame(w.window(), 400);
    drag(&w, (1032., 206.), (1000., 132.));
    evidence("ocr-scrolled-selection.ppm", &clock.frame(w.window(), 50));
    shortcut(&w, "c");
    let selected = clipboard().expect("reverse drag after scrolling");
    assert!(
        selected.contains("tail") && selected.contains('\n') && source.contains(&selected),
        "{selected:?}"
    );
    assert!(!selected.contains("abcdefghijk"));
    acknowledge();
    let click = |x, y| drag(&w, (x, y), (x, y));
    click(1002., 34.);
    assert_eq!(clipboard().as_deref(), Some(source.as_str()));
    click(1034., 34.);
    let closed = clock.frame(w.window(), 500);
    evidence("ocr-panel-closed.ppm", &closed);
    assert!(!w.get_ocr_visible() && w.get_ocr_status().is_empty());
    assert!(w.get_editing() && w.get_asset_ready() && w.get_has_selection());
    assert_eq!(w.get_selection_width(), 608.);
    click(
        w.get_toolbar_x() + w.invoke_tool_button_center(17),
        w.get_toolbar_y() + 22.,
    );
    assert!(w.get_ocr_visible() && !w.get_ocr_running());
    let status = w.get_ocr_status();
    acknowledge();
    assert_eq!(
        w.get_ocr_status(),
        status,
        "late clipboard reply changed reopened panel"
    );
    clock.frame(w.window(), 500);

    drag(&w, (632., 402.), (615., 398.));
    assert!(!w.get_ocr_visible() && w.get_ocr_text().is_empty());
    assert!(state
        .current
        .borrow()
        .as_ref()
        .unwrap()
        .ocr_result
        .is_none());
    // Retiring a running job must also close the progress panel permanently.
    let (generation, cancelled) = {
        let mut current = state.current.borrow_mut();
        let s = current.as_mut().unwrap();
        let task = ocr::Pending::default();
        let cancelled = task.0.clone();
        s.ocr_task = Some(task);
        w.set_ocr_visible(true);
        w.set_ocr_running(true);
        w.set_ocr_status("正在识别文字".into());
        (s.ocr_generation, cancelled)
    };
    clock.frame(w.window(), 500);
    click(1017., 34.);
    assert!(cancelled.load(std::sync::atomic::Ordering::Relaxed));
    state.event(
        &w,
        Event::OcrResult("fixture".into(), generation, Err("stale".into())),
    );
    assert!(!w.get_ocr_visible() && !w.get_ocr_running() && w.get_ocr_status().is_empty());
    w.window().dispatch_event(WindowEvent::KeyPressed {
        text: Key::Escape.into(),
    });
    assert!(!w.window().is_visible());
}
