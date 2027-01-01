use super::*;
use crate::{
    headless::{display_for, frame as background},
    recording::live_tests::{self, Fixture},
    runtime::{Bootstrap, Control, Event},
    wire_input, Overlay, PinManager, Point,
};
use guyantools_native_screenshot_contract::{
    CaptureMode, Rect, SessionRequest, CHANNEL_CAPTURE, CHANNEL_RECORD,
};
use serde_json::json;
use std::time::Instant;

async fn wait(ms: u64) {
    let (tx, rx) = tokio::sync::oneshot::channel();
    Timer::single_shot(Duration::from_millis(ms), move || {
        let _ = tx.send(());
    });
    let _ = rx.await;
}

async fn phase(bar: &RecordingToolbar, expected: &str) {
    let start = Instant::now();
    while bar.get_phase() != expected {
        assert!(
            start.elapsed() < Duration::from_secs(12),
            "waiting for {expected}, got {} ({})",
            bar.get_phase(),
            bar.get_message()
        );
        wait(50).await;
    }
}

async fn handoff() {
    let w = ScreenshotOverlay::new().unwrap();
    let (commands, mut out) = tokio::sync::mpsc::unbounded_channel();
    let (events, mut input) = tokio::sync::mpsc::unbounded_channel();
    let pins = PinManager::new(commands.clone());
    let state = Rc::new(Overlay {
        current: RefCell::new(None),
        recorder: RefCell::new(None),
        commands,
        events,
        pins,
        save_state: RefCell::new(None),
        save_ui: None,
        first_frame: Rc::new(RefCell::new(None)),
        has_notifier: false,
    });
    wire_input(&w, &state);
    let screen = Screen::at(80, 100).unwrap();
    let (_owner, mut bg) = background(screen.area.width, screen.area.height);
    bg.origin_x = screen.area.x;
    bg.origin_y = screen.area.y;
    bg.logical_bounds.x = screen.area.x.into();
    bg.logical_bounds.y = screen.area.y.into();
    let mut display = display_for(&bg);
    display.scale_factor = screen.dpi as f64 / 96.;
    state
        .control(
            &w,
            Control::Open(Bootstrap {
                session_id: "fixture".into(),
                request: SessionRequest {
                    mode: CaptureMode::Region,
                },
                display: display.clone(),
                test_background: Some(bg),
                ocr_provider: None,
                save_options: Default::default(),
            }),
        )
        .unwrap();
    w.window().set_size(slint::PhysicalSize::new(800, 450));
    {
        let mut current = state.current.borrow_mut();
        let s = current.as_mut().unwrap();
        s.press(&w, Point { x: 10., y: 10. });
        s.moved(&w, Point { x: 650., y: 370. });
        s.release(&w, Point { x: 650., y: 370. });
    }
    let asset = json!({"assetId":"asset","width":640,"height":360,"displayId":9,
        "logicalRegion":{"x":90,"y":110,"width":640,"height":360},"capturedAt":"fixture"});
    state.event(
        &w,
        Event::Reply("fixture".into(), CHANNEL_CAPTURE, Ok(asset)),
    );
    let start = Instant::now();
    while !w.get_asset_ready() {
        while let Ok(event) = input.try_recv() {
            state.event(&w, event);
        }
        assert!(start.elapsed() < Duration::from_secs(5));
        wait(10).await;
    }
    w.invoke_output("record".into());
    let record = std::iter::from_fn(|| out.try_recv().ok())
        .find(|c| c.channel == CHANNEL_RECORD)
        .unwrap();
    assert_eq!(record.payload, json!({"assetId":"asset"}));
    let id = crate::uuid_v4();
    let root = std::env::var_os("GUYANTOOLS_RECORDING_TEST_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let directory = root.join(&id);
    std::fs::create_dir(&directory).unwrap();
    let path = directory.join("clip.mp4");
    let grant = RecordingOpen {
        recording_id: id.clone(),
        session_id: "fixture".into(),
        asset_id: "asset".into(),
        region: Rect {
            x: 10.,
            y: 10.,
            width: 640.,
            height: 360.,
        },
        display,
        has_recovery: false,
        output_path: path.to_string_lossy().into(),
    };
    let mut wrong = grant.clone();
    wrong.region.y += 1.;
    assert!(state.open_recording(&w, wrong).await.is_err());
    assert!(w.window().is_visible());
    state.open_recording(&w, grant).await.unwrap();
    assert!(!w.window().is_visible() && state.current.borrow().is_none());
    let recorder = state.recorder.borrow().clone().unwrap();
    let bar = &recorder.bar;
    assert!(bar.window().is_visible());
    assert!(!path.exists());
    bar.invoke_command("settings".into());
    wait(200).await;
    let size = bar.window().size();
    assert!(size.height > 200, "settings height {size:?}");
    let fixture = Fixture::show(Area {
        x: 150,
        y: 160,
        width: 640,
        height: 360,
    });
    // Bind to our own HWND. The captured stream cannot contain desktop pixels.
    recorder
        .sources
        .replace(vec![WindowTarget::fixture(fixture.0 as isize)]);
    bar.set_targets(strings(["当前选区".into(), "受控窗口".into()]));
    bar.set_source_index(1);
    bar.invoke_target_selected(1);
    bar.set_include_cursor(false);
    bar.invoke_command("toggle".into());
    phase(bar, "recording").await;
    wait(800).await;
    bar.invoke_command("toggle".into());
    phase(bar, "paused").await;
    let clock = bar.get_clock();
    wait(300).await;
    assert_eq!(bar.get_clock(), clock);
    bar.invoke_command("toggle".into());
    phase(bar, "recording").await;
    wait(800).await;
    bar.invoke_command("stop".into());
    let start = Instant::now();
    let event = loop {
        if let Ok(event) = out.try_recv() {
            if event.channel == CHANNEL_RECORD_EVENT {
                break event;
            }
        }
        assert!(
            start.elapsed() < Duration::from_secs(10),
            "{}",
            bar.get_message()
        );
        wait(25).await;
    };
    eprintln!("final event {} {path:?}", event.payload);
    assert_eq!(event.payload["action"], "completed");
    assert_eq!(event.payload["recordingId"], id);
    assert_eq!(event.payload["width"], 640);
    assert!(event.payload["durationMs"].as_u64().unwrap() > 1500);
    assert!(event.payload["notice"].is_null());
    assert!(path.metadata().unwrap().len() > 1024);
    state.event(
        &w,
        Event::Reply(
            "fixture".into(),
            CHANNEL_RECORD_EVENT,
            Ok(json!({"accepted":true})),
        ),
    );
    assert!(state.recorder.borrow().is_none());
    drop(recorder);
    drop(fixture);
}

#[test]
#[ignore = "Runs a real Slint overlay, toolbar and self-owned WGC fixture. Run separately from other Winit tests."]
fn overlay_handoff_to_mp4() {
    live_tests::backend();
    let finished = Rc::new(Cell::new(false));
    let flag = finished.clone();
    let _dispatch = slint::spawn_local(async move {
        handoff().await;
        flag.set(true);
        slint::quit_event_loop().unwrap();
    })
    .unwrap();
    Timer::single_shot(Duration::from_secs(40), || {
        let _ = slint::quit_event_loop();
    });
    slint::run_event_loop_until_quit().unwrap();
    assert!(finished.get());
}
