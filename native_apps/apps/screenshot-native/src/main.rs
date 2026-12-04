slint::include_modules!();

use guyantools_native_screenshot_contract::{
    Annotation, AnnotationTool, CaptureMode, Rect, CHANNEL_CANCEL, CHANNEL_CAPTURE, CHANNEL_OUTPUT,
    CHANNEL_TAKE_SESSION, PLUGIN_ID,
};
use guyantools_runtime_sdk::NativeRuntimeClient;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    session_id: String,
    request: SessionRequest,
    displays: Vec<Display>,
    windows: Vec<WindowTarget>,
    selected_display_id: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionRequest {
    mode: CaptureMode,
    #[serde(default)]
    recognize: bool,
    #[serde(default)]
    save_to_knowledge: bool,
    #[serde(default)]
    send_to_ai: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Display {
    id: i64,
    scale_factor: f64,
    logical_bounds: Rect,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WindowTarget {
    id: String,
    title: String,
    bounds: Rect,
}

#[derive(Debug, Clone)]
enum UiCommand {
    Capture { display_id: i64, region: Rect },
    Output { kind: String },
    Complete,
    Cancel,
}

#[derive(Debug, Clone)]
enum UiEvent {
    Bootstrap(Bootstrap),
    Captured {
        asset_id: String,
        file_path: String,
        width: u32,
        height: u32,
        logical_width: f64,
        logical_height: f64,
    },
    OutputDone {
        kind: String,
    },
    Completed,
    Error(String),
}

#[derive(Debug, Clone, Copy, Default)]
struct SelectionState {
    start: Option<(f32, f32)>,
    current: Option<(f32, f32)>,
}

impl SelectionState {
    fn rect(self) -> Option<Rect> {
        let (sx, sy) = self.start?;
        let (cx, cy) = self.current?;
        let x = sx.min(cx) as f64;
        let y = sy.min(cy) as f64;
        let width = (sx - cx).abs() as f64;
        let height = (sy - cy).abs() as f64;
        (width >= 8.0 && height >= 8.0).then_some(Rect {
            x,
            y,
            width,
            height,
        })
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let (command_tx, command_rx) = mpsc::channel::<UiCommand>();
    let (event_tx, event_rx) = mpsc::channel::<UiEvent>();
    thread::spawn(move || network_loop(command_rx, event_tx));

    let window = ScreenshotOverlay::new()?;
    let state = std::rc::Rc::new(std::cell::RefCell::new(SelectionState::default()));
    let session = std::rc::Rc::new(std::cell::RefCell::new(None::<Bootstrap>));
    let asset_id = std::rc::Rc::new(std::cell::RefCell::new(None::<String>));
    let editing = std::rc::Rc::new(std::cell::Cell::new(false));
    let active_tool = std::rc::Rc::new(std::cell::RefCell::new(String::from("rect")));
    let annotation_count = std::rc::Rc::new(std::cell::Cell::new(0i32));

    {
        let state = state.clone();
        window.on_pointer_pressed(move |x, y| {
            let mut state = state.borrow_mut();
            state.start = Some((x, y));
            state.current = Some((x, y));
        });
    }
    {
        let state = state.clone();
        let window_weak = window.as_weak();
        window.on_pointer_moved(move |x, y| {
            let mut state = state.borrow_mut();
            if state.start.is_some() {
                state.current = Some((x, y));
                if let Some(rect) = state.rect() {
                    if let Some(window) = window_weak.upgrade() {
                        window.set_has_selection(true);
                        window.set_selection_x(rect.x as f32);
                        window.set_selection_y(rect.y as f32);
                        window.set_selection_width(rect.width as f32);
                        window.set_selection_height(rect.height as f32);
                    }
                }
            }
        });
    }
    {
        let state = state.clone();
        let window_weak = window.as_weak();
        window.on_pointer_released(move |x, y| {
            let mut state = state.borrow_mut();
            if state.start.is_some() {
                state.current = Some((x, y));
                if let Some(rect) = state.rect() {
                    if let Some(window) = window_weak.upgrade() {
                        window.set_has_selection(true);
                        window.set_selection_x(rect.x as f32);
                        window.set_selection_y(rect.y as f32);
                        window.set_selection_width(rect.width as f32);
                        window.set_selection_height(rect.height as f32);
                        window.set_status("已选择区域，点击确定".into());
                    }
                }
            }
        });
    }
    {
        let state = state.clone();
        let session = session.clone();
        let command_tx = command_tx.clone();
        window.on_confirm(move || {
            let session_ref = session.borrow();
            let Some(bootstrap) = session_ref.as_ref() else {
                return;
            };
            let display_id = bootstrap.selected_display_id;
            let Some(display) = bootstrap
                .displays
                .iter()
                .find(|display| display.id == display_id)
            else {
                return;
            };
            let region = state.borrow().rect().or_else(|| {
                (bootstrap.request.mode == CaptureMode::Fullscreen).then_some(Rect {
                    x: 0.0,
                    y: 0.0,
                    width: display.logical_bounds.width,
                    height: display.logical_bounds.height,
                })
            });
            let Some(region) = region else { return };
            let _ = command_tx.send(UiCommand::Capture {
                display_id,
                region: Rect {
                    x: region.x + display.logical_bounds.x,
                    y: region.y + display.logical_bounds.y,
                    width: region.width,
                    height: region.height,
                },
            });
            let _ = display_id;
        });
    }
    {
        let command_tx = command_tx.clone();
        let window_weak = window.as_weak();
        window.on_cancel(move || {
            let _ = command_tx.send(UiCommand::Cancel);
            if let Some(window) = window_weak.upgrade() {
                let _ = window.hide();
            }
        });
    }
    {
        let command_tx = command_tx.clone();
        window.on_output(move |kind| {
            let _ = command_tx.send(UiCommand::Output {
                kind: kind.to_string(),
            });
        });
    }
    {
        let command_tx = command_tx.clone();
        window.on_finish(move || {
            let _ = command_tx.send(UiCommand::Complete);
        });
    }
    {
        let active_tool = active_tool.clone();
        let window_weak = window.as_weak();
        window.on_select_tool(move |tool| {
            active_tool.replace(tool.to_string());
            if let Some(window) = window_weak.upgrade() {
                window.set_status(format!("当前工具: {}", tool).into());
            }
        });
    }
    {
        let annotation_count = annotation_count.clone();
        let window_weak = window.as_weak();
        window.on_undo(move || {
            annotation_count.set(annotation_count.get().saturating_sub(1));
            if let Some(window) = window_weak.upgrade() {
                window.set_annotation_count(annotation_count.get());
                window.set_status("已撤销标注".into());
            }
        });
    }
    {
        let annotation_count = annotation_count.clone();
        let window_weak = window.as_weak();
        window.on_redo(move || {
            annotation_count.set(annotation_count.get().saturating_add(1));
            if let Some(window) = window_weak.upgrade() {
                window.set_annotation_count(annotation_count.get());
                window.set_status("已重做标注".into());
            }
        });
    }
    {
        let annotation_count = annotation_count.clone();
        let window_weak = window.as_weak();
        window.on_reset(move || {
            annotation_count.set(0);
            if let Some(window) = window_weak.upgrade() {
                window.set_annotation_count(0);
                window.set_status("已清空标注".into());
            }
        });
    }

    let timer = slint::Timer::default();
    let window_weak = window.as_weak();
    let session_for_timer = session.clone();
    let asset_for_timer = asset_id.clone();
    let editing_for_timer = editing.clone();
    timer.start(
        slint::TimerMode::Repeated,
        std::time::Duration::from_millis(16),
        move || {
            while let Ok(event) = event_rx.try_recv() {
                let Some(window) = window_weak.upgrade() else {
                    return;
                };
                match event {
                    UiEvent::Bootstrap(bootstrap) => {
                        if let Some(display) = bootstrap
                            .displays
                            .iter()
                            .find(|display| display.id == bootstrap.selected_display_id)
                        {
                            window.set_display_width(display.logical_bounds.width as f32);
                            window.set_display_height(display.logical_bounds.height as f32);
                            window.window().set_position(slint::PhysicalPosition::new(
                                (display.logical_bounds.x * display.scale_factor) as i32,
                                (display.logical_bounds.y * display.scale_factor) as i32,
                            ));
                            window.window().set_size(slint::PhysicalSize::new(
                                (display.logical_bounds.width * display.scale_factor) as u32,
                                (display.logical_bounds.height * display.scale_factor) as u32,
                            ));
                            if bootstrap.request.mode == CaptureMode::Fullscreen {
                                window.set_has_selection(true);
                                window.set_selection_x(0.0);
                                window.set_selection_y(0.0);
                                window.set_selection_width(display.logical_bounds.width as f32);
                                window.set_selection_height(display.logical_bounds.height as f32);
                                window.set_status("全屏捕获，点击确定".into());
                            }
                            if bootstrap.request.mode == CaptureMode::Window {
                                if let Some(target) = bootstrap.windows.first() {
                                    window.set_has_selection(true);
                                    window.set_selection_x(
                                        (target.bounds.x - display.logical_bounds.x) as f32,
                                    );
                                    window.set_selection_y(
                                        (target.bounds.y - display.logical_bounds.y) as f32,
                                    );
                                    window.set_selection_width(target.bounds.width as f32);
                                    window.set_selection_height(target.bounds.height as f32);
                                    window.set_status(
                                        format!("窗口: {}，点击确定", target.title).into(),
                                    );
                                }
                            }
                        }
                        session_for_timer.replace(Some(bootstrap));
                    }
                    UiEvent::Captured {
                        asset_id: next_asset,
                        file_path,
                        width,
                        height,
                        logical_width,
                        logical_height,
                    } => {
                        asset_for_timer.replace(Some(next_asset.clone()));
                        match load_slint_image(&file_path) {
                            Ok(image) => {
                                window.set_captured_image(image);
                                window.set_selection_width(logical_width as f32);
                                window.set_selection_height(logical_height as f32);
                                window.set_editing(true);
                                editing_for_timer.set(true);
                                window.set_status(
                                    format!("截图已捕获 {width} x {height}，可输出或完成").into(),
                                );
                            }
                            Err(error) => {
                                window.set_status(format!("无法加载截图: {error}").into())
                            }
                        }
                    }
                    UiEvent::OutputDone { kind } => {
                        window.set_status(format!("已执行输出: {kind}").into())
                    }
                    UiEvent::Completed => {
                        let _ = window.hide();
                        let _ = slint::quit_event_loop();
                    }
                    UiEvent::Error(error) => window.set_status(error.into()),
                }
            }
        },
    );

    let _ = asset_id;
    window.run()?;
    timer.stop();
    let _ = command_tx.send(UiCommand::Cancel);
    let _ = PLUGIN_ID;
    Ok(())
}

fn load_slint_image(file_path: &str) -> Result<slint::Image, String> {
    let bytes = std::fs::read(file_path).map_err(|error| error.to_string())?;
    let decoded = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
        .map_err(|error| error.to_string())?
        .to_rgba8();
    let buffer = slint::SharedPixelBuffer::<slint::Rgba8Pixel>::clone_from_slice(
        decoded.as_raw(),
        decoded.width(),
        decoded.height(),
    );
    Ok(slint::Image::from_rgba8(buffer))
}

fn network_loop(command_rx: Receiver<UiCommand>, event_tx: Sender<UiEvent>) {
    let runtime = match tokio::runtime::Runtime::new() {
        Ok(runtime) => runtime,
        Err(error) => {
            let _ = event_tx.send(UiEvent::Error(error.to_string()));
            return;
        }
    };
    let event_tx_for_runtime = event_tx.clone();
    let result = runtime.block_on(async move {
        let mut client = NativeRuntimeClient::connect_from_stdin().await.map_err(|error| error.to_string())?;
        let response = client.request(CHANNEL_TAKE_SESSION, json!({})).await.map_err(|error| error.to_string())?;
        let bootstrap: Bootstrap = serde_json::from_value(response.payload.unwrap_or(Value::Null)).map_err(|error| error.to_string())?;
        event_tx_for_runtime.send(UiEvent::Bootstrap(bootstrap.clone())).map_err(|error| error.to_string())?;
        let mut current_asset: Option<String> = None;
        while let Ok(command) = command_rx.recv() {
            match command {
                UiCommand::Capture { display_id, region } => {
                    let payload = json!({ "sessionId": bootstrap.session_id, "displayId": display_id, "region": region });
                    match client.request(CHANNEL_CAPTURE, payload).await {
                        Ok(response) => {
                            let payload = response.payload.unwrap_or(Value::Null);
                            let asset_id = payload.get("assetId").and_then(Value::as_str).map(str::to_owned);
                            let file_path = payload.get("filePath").and_then(Value::as_str).map(str::to_owned);
                            let width = payload.get("width").and_then(Value::as_u64).unwrap_or(0) as u32;
                            let height = payload.get("height").and_then(Value::as_u64).unwrap_or(0) as u32;
                            let logical_width = payload.pointer("/logicalRegion/width").and_then(Value::as_f64).unwrap_or(0.0);
                            let logical_height = payload.pointer("/logicalRegion/height").and_then(Value::as_f64).unwrap_or(0.0);
                            match (asset_id, file_path) {
                                (Some(asset_id), Some(file_path)) if width > 0 && height > 0 => {
                                    current_asset = Some(asset_id.clone());
                                    let _ = event_tx_for_runtime.send(UiEvent::Captured { asset_id, file_path, width, height, logical_width, logical_height });
                                }
                                _ => { let _ = event_tx_for_runtime.send(UiEvent::Error("截图 asset 无效".into())); }
                            }
                        }
                        Err(error) => { let _ = event_tx_for_runtime.send(UiEvent::Error(error.to_string())); }
                    }
                }
                UiCommand::Output { kind } => {
                    let Some(asset_id) = current_asset.as_ref() else {
                        let _ = event_tx_for_runtime.send(UiEvent::Error("尚未捕获截图".into()));
                        continue;
                    };
                    let response = client.request(CHANNEL_OUTPUT, json!({ "sessionId": bootstrap.session_id, "assetId": asset_id, "kind": kind })).await;
                    let _ = event_tx_for_runtime.send(match response {
                        Ok(_) => UiEvent::OutputDone { kind },
                        Err(error) => UiEvent::Error(error.to_string()),
                    });
                }
                UiCommand::Complete => {
                    let Some(asset_id) = current_asset.as_ref() else {
                        let _ = event_tx_for_runtime.send(UiEvent::Error("尚未捕获截图".into()));
                        continue;
                    };
                    let _ = client.emit("runtime.screenshot.session.completed", json!({ "sessionId": bootstrap.session_id, "assetId": asset_id, "annotations": [] }), Some(1)).await;
                    let _ = event_tx_for_runtime.send(UiEvent::Completed);
                }
                UiCommand::Cancel => {
                    let _ = client.emit("runtime.screenshot.session.cancelled", json!({ "sessionId": bootstrap.session_id }), Some(2)).await;
                    let _ = client.request(CHANNEL_CANCEL, json!({ "sessionId": bootstrap.session_id })).await;
                    let _ = event_tx_for_runtime.send(UiEvent::Completed);
                }
            }
        }
        Ok::<(), String>(())
    });
    if let Err(error) = result {
        let _ = event_tx.send(UiEvent::Error(error));
    }
}

#[allow(dead_code)]
fn annotation_example() -> Annotation {
    Annotation {
        id: "ann-1".into(),
        tool: AnnotationTool::Rect,
        points: vec![],
        color: "#66ccff".into(),
        stroke_width: 2.0,
        text: None,
        font_size: None,
        opacity: Some(1.0),
    }
}
