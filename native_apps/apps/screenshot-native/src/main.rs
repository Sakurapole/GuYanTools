slint::include_modules!();

use guyantools_native_screenshot_contract::{
    Annotation, AnnotationHistory, AnnotationTool, CaptureMode, Point, Rect, CHANNEL_CANCEL,
    CHANNEL_CAPTURE, CHANNEL_OUTPUT, CHANNEL_PREVIEW, CHANNEL_TAKE_SESSION, PLUGIN_ID,
};
use guyantools_runtime_sdk::NativeRuntimeClient;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use std::time::Duration;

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
    display_id: Option<i64>,
}

#[derive(Debug, Clone)]
enum UiCommand {
    Capture {
        display_id: i64,
        region: Rect,
        source_window_id: Option<String>,
    },
    Preview {
        annotations: Vec<Annotation>,
    },
    Output {
        kind: String,
        annotations: Vec<Annotation>,
    },
    Complete {
        annotations: Vec<Annotation>,
    },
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
    Previewed {
        file_path: String,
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
    configure_screenshot_backend()?;
    let (command_tx, command_rx) = mpsc::channel::<UiCommand>();
    let (event_tx, event_rx) = mpsc::channel::<UiEvent>();
    thread::spawn(move || network_loop(command_rx, event_tx));

    let bootstrap = match event_rx.recv_timeout(Duration::from_secs(10)) {
        Ok(UiEvent::Bootstrap(bootstrap)) => bootstrap,
        Ok(UiEvent::Error(error)) => return Err(error.into()),
        Ok(_) => return Err("native screenshot bootstrap event invalid".into()),
        Err(error) => {
            return Err(format!("native screenshot bootstrap unavailable: {error}").into())
        }
    };
    let window = ScreenshotOverlay::new()?;
    let state = std::rc::Rc::new(std::cell::RefCell::new(SelectionState::default()));
    let session = std::rc::Rc::new(std::cell::RefCell::new(None::<Bootstrap>));
    let asset_id = std::rc::Rc::new(std::cell::RefCell::new(None::<String>));
    let editing = std::rc::Rc::new(std::cell::Cell::new(false));
    let active_tool = std::rc::Rc::new(std::cell::RefCell::new(String::from("rect")));
    let history = std::rc::Rc::new(std::cell::RefCell::new(AnnotationHistory::default()));
    let drawing = std::rc::Rc::new(std::cell::RefCell::new(Vec::<Point>::new()));
    let annotation_text = std::rc::Rc::new(std::cell::RefCell::new(String::from("Text")));
    let last_output = std::rc::Rc::new(std::cell::RefCell::new(None::<String>));
    let selected_annotation = std::rc::Rc::new(std::cell::Cell::new(None::<usize>));
    let drag_start = std::rc::Rc::new(std::cell::Cell::new(None::<Point>));
    let drag_original = std::rc::Rc::new(std::cell::RefCell::new(None::<Vec<Point>>));
    let image_scale = std::rc::Rc::new(std::cell::Cell::new((1.0f64, 1.0f64)));

    configure_window_for_bootstrap(&window, &state, &bootstrap);
    session.replace(Some(bootstrap));

    {
        let state = state.clone();
        let editing = editing.clone();
        let drawing = drawing.clone();
        let scale = image_scale.clone();
        let active_tool = active_tool.clone();
        let history = history.clone();
        let selected_annotation = selected_annotation.clone();
        let drag_start = drag_start.clone();
        let drag_original = drag_original.clone();
        let window_weak = window.as_weak();
        window.on_pointer_pressed(move |x, y| {
            if editing.get() {
                let (sx, sy) = scale.get();
                let point = image_point(x as f64, y as f64, sx, sy);
                if active_tool.borrow().as_str() == "select" {
                    let selected = hit_test_annotation(history.borrow().annotations(), point, 8.0);
                    selected_annotation.set(selected);
                    drag_start.set(Some(point));
                    let points =
                        selected.map(|index| history.borrow().annotations()[index].points.clone());
                    drag_original.replace(points.clone());
                    if let (Some(window), Some(points)) = (window_weak.upgrade(), points) {
                        set_selected_bounds(&window, &points, sx, sy);
                        window.set_status("已选中标注，可拖动移动".into());
                    } else if let Some(window) = window_weak.upgrade() {
                        window.set_has_selected_annotation(false);
                        window.set_status("未选中标注".into());
                    }
                    return;
                }
                drawing.borrow_mut().clear();
                drawing.borrow_mut().push(point);
                return;
            }
            let mut state = state.borrow_mut();
            state.start = Some((x, y));
            state.current = Some((x, y));
        });
    }
    {
        let state = state.clone();
        let editing = editing.clone();
        let drawing = drawing.clone();
        let scale = image_scale.clone();
        let active_tool = active_tool.clone();
        let selected_annotation = selected_annotation.clone();
        let drag_start = drag_start.clone();
        let drag_original = drag_original.clone();
        let window_weak = window.as_weak();
        window.on_pointer_moved(move |x, y| {
            if editing.get() {
                if active_tool.borrow().as_str() == "select" {
                    let (Some(start), Some(original)) =
                        (drag_start.get(), drag_original.borrow().clone())
                    else {
                        return;
                    };
                    let (sx, sy) = scale.get();
                    let current = image_point(x as f64, y as f64, sx, sy);
                    let delta = Point {
                        x: current.x - start.x,
                        y: current.y - start.y,
                    };
                    let moved = original
                        .iter()
                        .map(|point| Point {
                            x: point.x + delta.x,
                            y: point.y + delta.y,
                        })
                        .collect::<Vec<_>>();
                    if selected_annotation.get().is_some() {
                        if let Some(window) = window_weak.upgrade() {
                            set_selected_bounds(&window, &moved, sx, sy);
                        }
                    }
                    return;
                }
                if !drawing.borrow().is_empty() {
                    let (sx, sy) = scale.get();
                    drawing
                        .borrow_mut()
                        .push(image_point(x as f64, y as f64, sx, sy));
                }
                return;
            }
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
        let session = session.clone();
        let editing = editing.clone();
        let drawing = drawing.clone();
        let scale = image_scale.clone();
        let active_tool = active_tool.clone();
        let annotation_text = annotation_text.clone();
        let history = history.clone();
        let selected_annotation = selected_annotation.clone();
        let drag_start = drag_start.clone();
        let drag_original = drag_original.clone();
        let command_tx = command_tx.clone();
        let window_weak = window.as_weak();
        window.on_pointer_released(move |x, y| {
            if editing.get() {
                let (sx, sy) = scale.get();
                if active_tool.borrow().as_str() == "select" {
                    if let (Some(index), Some(start), Some(original)) = (
                        selected_annotation.get(),
                        drag_start.take(),
                        drag_original.borrow_mut().take(),
                    ) {
                        let current = image_point(x as f64, y as f64, sx, sy);
                        let delta = Point {
                            x: current.x - start.x,
                            y: current.y - start.y,
                        };
                        if delta.x.abs() > 0.5 || delta.y.abs() > 0.5 {
                            let mut annotations = history.borrow().annotations().to_vec();
                            if let Some(annotation) = annotations.get_mut(index) {
                                annotation.points = original
                                    .iter()
                                    .map(|point| Point {
                                        x: point.x + delta.x,
                                        y: point.y + delta.y,
                                    })
                                    .collect();
                                if let Some(window) = window_weak.upgrade() {
                                    set_selected_bounds(&window, &annotation.points, sx, sy);
                                }
                            }
                            history.borrow_mut().replace(annotations);
                            let _ = command_tx.send(UiCommand::Preview {
                                annotations: history.borrow().annotations().to_vec(),
                            });
                        }
                        if let Some(window) = window_weak.upgrade() {
                            window.set_status("标注位置已更新".into());
                        }
                    }
                    return;
                }
                let mut points = drawing.borrow_mut();
                if points.is_empty() {
                    return;
                }
                points.push(image_point(x as f64, y as f64, sx, sy));
                let tool_name = active_tool.borrow().clone();
                if let Some(tool) = parse_annotation_tool(&tool_name) {
                    let number = history
                        .borrow()
                        .annotations()
                        .iter()
                        .filter(|item| item.tool == AnnotationTool::Number)
                        .count()
                        + 1;
                    let annotation = Annotation {
                        id: format!("annotation-{}", uuid_v4()),
                        tool,
                        points: std::mem::take(&mut *points),
                        color: if tool == AnnotationTool::Highlight {
                            "#ffff00"
                        } else {
                            "#ff3b30"
                        }
                        .into(),
                        stroke_width: 3.0 * sx as f32,
                        text: match tool {
                            AnnotationTool::Text => Some(annotation_text.borrow().clone()),
                            AnnotationTool::Number => Some(number.to_string()),
                            _ => None,
                        },
                        font_size: Some(18.0 * sx as f32),
                        opacity: Some(if tool == AnnotationTool::Highlight {
                            0.35
                        } else {
                            1.0
                        }),
                    };
                    let mut annotations = history.borrow().annotations().to_vec();
                    annotations.push(annotation);
                    history.borrow_mut().replace(annotations);
                    let _ = command_tx.send(UiCommand::Preview {
                        annotations: history.borrow().annotations().to_vec(),
                    });
                    if let Some(window) = window_weak.upgrade() {
                        window.set_annotation_count(history.borrow().annotations().len() as i32);
                        window.set_status(
                            format!("已添加标注，共 {} 项", history.borrow().annotations().len())
                                .into(),
                        );
                    }
                }
                points.clear();
                return;
            }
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
                        let bootstrap = session.borrow();
                        if let Some(bootstrap) = bootstrap.as_ref() {
                            if should_capture_on_region_release(bootstrap.request.mode, Some(rect))
                            {
                                window.set_status("正在捕获所选区域".into());
                                let _ = submit_capture(bootstrap, rect, &command_tx);
                            } else {
                                window.set_status("已选择区域，点击确定".into());
                            }
                        }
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
            let Some(display) = bootstrap
                .displays
                .iter()
                .find(|display| display.id == bootstrap.selected_display_id)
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
            let _ = submit_capture(bootstrap, region, &command_tx);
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
        let history = history.clone();
        let command_tx = command_tx.clone();
        let last_output = last_output.clone();
        window.on_output(move |kind| {
            last_output.replace(Some(kind.to_string()));
            let _ = command_tx.send(UiCommand::Output {
                kind: kind.to_string(),
                annotations: history.borrow().annotations().to_vec(),
            });
        });
    }
    {
        let history = history.clone();
        let command_tx = command_tx.clone();
        let last_output = last_output.clone();
        window.on_retry_output(move || {
            if let Some(kind) = last_output.borrow().clone() {
                let _ = command_tx.send(UiCommand::Output {
                    kind,
                    annotations: history.borrow().annotations().to_vec(),
                });
            }
        });
    }
    {
        let command_tx = command_tx.clone();
        let history = history.clone();
        window.on_finish(move || {
            let _ = command_tx.send(UiCommand::Complete {
                annotations: history.borrow().annotations().to_vec(),
            });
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
        let annotation_text = annotation_text.clone();
        window.on_text_edited(move |text| {
            annotation_text.replace(text.to_string());
        });
    }
    {
        let history = history.clone();
        let command_tx = command_tx.clone();
        let window_weak = window.as_weak();
        window.on_undo(move || {
            history.borrow_mut().undo();
            let _ = command_tx.send(UiCommand::Preview {
                annotations: history.borrow().annotations().to_vec(),
            });
            if let Some(window) = window_weak.upgrade() {
                window.set_annotation_count(history.borrow().annotations().len() as i32);
                window.set_status("已撤销标注".into());
            }
        });
    }
    {
        let history = history.clone();
        let command_tx = command_tx.clone();
        let window_weak = window.as_weak();
        window.on_redo(move || {
            history.borrow_mut().redo();
            let _ = command_tx.send(UiCommand::Preview {
                annotations: history.borrow().annotations().to_vec(),
            });
            if let Some(window) = window_weak.upgrade() {
                window.set_annotation_count(history.borrow().annotations().len() as i32);
                window.set_status("已重做标注".into());
            }
        });
    }
    {
        let history = history.clone();
        let command_tx = command_tx.clone();
        let window_weak = window.as_weak();
        window.on_reset(move || {
            history.borrow_mut().reset();
            let _ = command_tx.send(UiCommand::Preview {
                annotations: Vec::new(),
            });
            if let Some(window) = window_weak.upgrade() {
                window.set_annotation_count(0);
                window.set_status("已清空标注".into());
            }
        });
    }

    let timer = slint::Timer::default();
    let window_weak = window.as_weak();
    let session_for_timer = session.clone();
    let selection_for_timer = state.clone();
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
                        configure_window_for_bootstrap(&window, &selection_for_timer, &bootstrap);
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
                        image_scale.set((
                            width as f64 / logical_width.max(1.0),
                            height as f64 / logical_height.max(1.0),
                        ));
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
                    UiEvent::Previewed { file_path } => match load_slint_image(&file_path) {
                        Ok(image) => window.set_captured_image(image),
                        Err(error) => window.set_status(format!("标注预览失败: {error}").into()),
                    },
                    UiEvent::Completed => {
                        let _ = window.hide();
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

fn configure_window_for_bootstrap(
    window: &ScreenshotOverlay,
    state: &std::cell::RefCell<SelectionState>,
    bootstrap: &Bootstrap,
) {
    let window_display_id = bootstrap
        .windows
        .first()
        .and_then(|target| target.display_id);
    let display_id = window_display_id.unwrap_or(bootstrap.selected_display_id);
    let Some(display) = bootstrap
        .displays
        .iter()
        .find(|display| display.id == display_id)
    else {
        return;
    };

    window.set_display_width(display.logical_bounds.width as f32);
    window.set_display_height(display.logical_bounds.height as f32);
    window.set_capture_mode(
        match bootstrap.request.mode {
            CaptureMode::Region => "region",
            CaptureMode::Window => "window",
            CaptureMode::Fullscreen => "fullscreen",
        }
        .into(),
    );
    window.window().set_position(slint::PhysicalPosition::new(
        (display.logical_bounds.x * display.scale_factor).round() as i32,
        (display.logical_bounds.y * display.scale_factor).round() as i32,
    ));
    window.window().set_size(slint::PhysicalSize::new(
        (display.logical_bounds.width * display.scale_factor)
            .round()
            .max(1.0) as u32,
        (display.logical_bounds.height * display.scale_factor)
            .round()
            .max(1.0) as u32,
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
            let x = target.bounds.x - display.logical_bounds.x;
            let y = target.bounds.y - display.logical_bounds.y;
            state.borrow_mut().start = Some((x as f32, y as f32));
            state.borrow_mut().current = Some((
                (x + target.bounds.width) as f32,
                (y + target.bounds.height) as f32,
            ));
            window.set_has_selection(true);
            window.set_selection_x(x as f32);
            window.set_selection_y(y as f32);
            window.set_selection_width(target.bounds.width as f32);
            window.set_selection_height(target.bounds.height as f32);
            window.set_status(format!("窗口: {}，点击确定", target.title).into());
        }
    }
}

fn should_capture_on_region_release(mode: CaptureMode, region: Option<Rect>) -> bool {
    mode == CaptureMode::Region && region.is_some()
}

fn submit_capture(bootstrap: &Bootstrap, region: Rect, command_tx: &Sender<UiCommand>) -> bool {
    let Some(display) = bootstrap
        .displays
        .iter()
        .find(|display| display.id == bootstrap.selected_display_id)
    else {
        return false;
    };
    command_tx
        .send(UiCommand::Capture {
            display_id: display.id,
            region: Rect {
                x: region.x + display.logical_bounds.x,
                y: region.y + display.logical_bounds.y,
                width: region.width,
                height: region.height,
            },
            source_window_id: (bootstrap.request.mode == CaptureMode::Window)
                .then(|| bootstrap.windows.first().map(|window| window.id.clone()))
                .flatten(),
        })
        .is_ok()
}

#[cfg(windows)]
fn configure_screenshot_backend() -> Result<(), slint::PlatformError> {
    use slint::winit_030::winit::platform::windows::WindowAttributesExtWindows;
    slint::BackendSelector::new()
        .with_winit_window_attributes_hook(|attributes| attributes.with_skip_taskbar(true))
        .select()
}

#[cfg(not(windows))]
fn configure_screenshot_backend() -> Result<(), slint::PlatformError> {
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

fn parse_annotation_tool(value: &str) -> Option<AnnotationTool> {
    match value {
        "rect" => Some(AnnotationTool::Rect),
        "ellipse" => Some(AnnotationTool::Ellipse),
        "arrow" => Some(AnnotationTool::Arrow),
        "line" => Some(AnnotationTool::Line),
        "text" => Some(AnnotationTool::Text),
        "pen" => Some(AnnotationTool::Pen),
        "mosaic" => Some(AnnotationTool::Mosaic),
        "highlight" => Some(AnnotationTool::Highlight),
        "number" => Some(AnnotationTool::Number),
        _ => None,
    }
}

fn image_point(x: f64, y: f64, scale_x: f64, scale_y: f64) -> Point {
    Point {
        x: (x * scale_x).max(0.0),
        y: (y * scale_y).max(0.0),
    }
}

fn hit_test_annotation(annotations: &[Annotation], point: Point, tolerance: f64) -> Option<usize> {
    annotations
        .iter()
        .enumerate()
        .rev()
        .find_map(|(index, annotation)| {
            let left = annotation
                .points
                .iter()
                .map(|item| item.x)
                .fold(f64::INFINITY, f64::min)
                - tolerance;
            let top = annotation
                .points
                .iter()
                .map(|item| item.y)
                .fold(f64::INFINITY, f64::min)
                - tolerance;
            let right = annotation
                .points
                .iter()
                .map(|item| item.x)
                .fold(f64::NEG_INFINITY, f64::max)
                + tolerance;
            let bottom = annotation
                .points
                .iter()
                .map(|item| item.y)
                .fold(f64::NEG_INFINITY, f64::max)
                + tolerance;
            (point.x >= left && point.x <= right && point.y >= top && point.y <= bottom)
                .then_some(index)
        })
}

fn annotation_bounds(annotation: &Annotation) -> Option<(f64, f64, f64, f64)> {
    if annotation.points.is_empty() {
        return None;
    }
    Some((
        annotation
            .points
            .iter()
            .map(|point| point.x)
            .fold(f64::INFINITY, f64::min),
        annotation
            .points
            .iter()
            .map(|point| point.y)
            .fold(f64::INFINITY, f64::min),
        annotation
            .points
            .iter()
            .map(|point| point.x)
            .fold(f64::NEG_INFINITY, f64::max),
        annotation
            .points
            .iter()
            .map(|point| point.y)
            .fold(f64::NEG_INFINITY, f64::max),
    ))
}

fn set_selected_bounds(window: &ScreenshotOverlay, points: &[Point], scale_x: f64, scale_y: f64) {
    if points.is_empty() {
        return;
    }
    let annotation = Annotation {
        id: String::new(),
        tool: AnnotationTool::Pen,
        points: points.to_vec(),
        color: String::new(),
        stroke_width: 1.0,
        text: None,
        font_size: None,
        opacity: None,
    };
    if let Some((left, top, right, bottom)) = annotation_bounds(&annotation) {
        window.set_has_selected_annotation(true);
        window.set_selected_x(left as f32 / scale_x as f32);
        window.set_selected_y(top as f32 / scale_y as f32);
        window.set_selected_width((right - left).max(1.0) as f32 / scale_x as f32);
        window.set_selected_height((bottom - top).max(1.0) as f32 / scale_y as f32);
    }
}

fn uuid_v4() -> String {
    format!(
        "{:x}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    )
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
                UiCommand::Capture {
                    display_id,
                    region,
                    source_window_id,
                } => {
                    let payload = json!({ "sessionId": bootstrap.session_id, "displayId": display_id, "region": region, "sourceWindowId": source_window_id });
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
                UiCommand::Output { kind, annotations } => {
                    let Some(asset_id) = current_asset.as_ref() else {
                        let _ = event_tx_for_runtime.send(UiEvent::Error("尚未捕获截图".into()));
                        continue;
                    };
                    let response = client.request(CHANNEL_OUTPUT, json!({ "sessionId": bootstrap.session_id, "assetId": asset_id, "kind": kind, "annotations": annotations })).await;
                    let _ = event_tx_for_runtime.send(match response {
                        Ok(_) => UiEvent::OutputDone { kind },
                        Err(error) => UiEvent::Error(error.to_string()),
                    });
                }
                UiCommand::Preview { annotations } => {
                    let Some(asset_id) = current_asset.as_ref() else { continue };
                    let response = client.request(CHANNEL_PREVIEW, json!({ "sessionId": bootstrap.session_id, "assetId": asset_id, "annotations": annotations })).await;
                    match response {
                        Ok(response) => {
                            if let Some(file_path) = response.payload.as_ref().and_then(|payload| payload.get("filePath")).and_then(Value::as_str) {
                                let _ = event_tx_for_runtime.send(UiEvent::Previewed { file_path: file_path.to_owned() });
                            } else {
                                let _ = event_tx_for_runtime.send(UiEvent::Error("标注预览文件无效".into()));
                            }
                        }
                        Err(error) => { let _ = event_tx_for_runtime.send(UiEvent::Error(error.to_string())); }
                    }
                }
                UiCommand::Complete { annotations } => {
                    let Some(asset_id) = current_asset.as_ref() else {
                        let _ = event_tx_for_runtime.send(UiEvent::Error("尚未捕获截图".into()));
                        continue;
                    };
                    if let Err(error) = client.emit("runtime.screenshot.session.completed", json!({ "sessionId": bootstrap.session_id, "assetId": asset_id, "annotations": annotations }), Some(1)).await {
                        let _ = event_tx_for_runtime.send(UiEvent::Error(error.to_string()));
                        continue;
                    }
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

#[cfg(test)]
mod tests {
    use super::{parse_annotation_tool, should_capture_on_region_release};
    use guyantools_native_screenshot_contract::{AnnotationTool, CaptureMode, Point, Rect};
    use slint::{
        platform::{PointerEventButton, WindowEvent},
        ComponentHandle, LogicalPosition,
    };

    #[test]
    fn overlay_routes_toolbar_clicks_and_the_selection_drag_to_separate_handlers() {
        use std::{cell::Cell, rc::Rc};

        i_slint_backend_testing::init_no_event_loop();
        let overlay = super::ScreenshotOverlay::new().unwrap();
        overlay.show().unwrap();
        let cancellations = Rc::new(Cell::new(0));
        let cancelled = cancellations.clone();
        overlay.on_cancel(move || cancelled.set(cancelled.get() + 1));
        let confirmations = Rc::new(Cell::new(0));
        let confirmed = confirmations.clone();
        overlay.on_confirm(move || confirmed.set(confirmed.get() + 1));
        let releases = Rc::new(Cell::new(0));
        let released = releases.clone();
        overlay.on_pointer_released(move |_, _| released.set(released.get() + 1));

        let click = |x, y| {
            let position = LogicalPosition::new(x, y);
            overlay
                .window()
                .dispatch_event(WindowEvent::PointerPressed {
                    position,
                    button: PointerEventButton::Left,
                });
            overlay
                .window()
                .dispatch_event(WindowEvent::PointerReleased {
                    position,
                    button: PointerEventButton::Left,
                });
        };
        click(870.0, 40.0);
        assert_eq!(cancellations.get(), 1);
        assert_eq!(releases.get(), 0);

        overlay.set_capture_mode("fullscreen".into());
        click(790.0, 40.0);
        assert_eq!(confirmations.get(), 1);
        assert_eq!(releases.get(), 0);

        overlay.set_capture_mode("region".into());
        overlay
            .window()
            .dispatch_event(WindowEvent::PointerPressed {
                position: LogicalPosition::new(100.0, 140.0),
                button: PointerEventButton::Left,
            });
        overlay.window().dispatch_event(WindowEvent::PointerMoved {
            position: LogicalPosition::new(350.0, 300.0),
        });
        overlay
            .window()
            .dispatch_event(WindowEvent::PointerReleased {
                position: LogicalPosition::new(350.0, 300.0),
                button: PointerEventButton::Left,
            });
        assert_eq!(releases.get(), 1);
        assert_eq!(confirmations.get(), 1);
    }

    #[test]
    fn captures_region_selection_on_pointer_release_but_keeps_explicit_confirmation_for_other_modes(
    ) {
        let selection = Some(Rect {
            x: 10.0,
            y: 20.0,
            width: 120.0,
            height: 80.0,
        });
        assert!(should_capture_on_region_release(
            CaptureMode::Region,
            selection
        ));
        assert!(!should_capture_on_region_release(
            CaptureMode::Window,
            selection
        ));
        assert!(!should_capture_on_region_release(
            CaptureMode::Fullscreen,
            selection
        ));
        assert!(!should_capture_on_region_release(CaptureMode::Region, None));
    }

    #[test]
    fn maps_every_shared_annotation_tool() {
        let tools = [
            ("rect", AnnotationTool::Rect),
            ("ellipse", AnnotationTool::Ellipse),
            ("arrow", AnnotationTool::Arrow),
            ("line", AnnotationTool::Line),
            ("text", AnnotationTool::Text),
            ("pen", AnnotationTool::Pen),
            ("mosaic", AnnotationTool::Mosaic),
            ("highlight", AnnotationTool::Highlight),
            ("number", AnnotationTool::Number),
        ];
        for (name, expected) in tools {
            assert_eq!(parse_annotation_tool(name), Some(expected));
        }
        assert_eq!(parse_annotation_tool("unknown"), None);
    }

    #[test]
    fn converts_editor_local_pointer_to_capture_pixel_coordinates() {
        assert_eq!(
            super::image_point(20.0, 10.0, 1.5, 2.0),
            Point { x: 30.0, y: 20.0 }
        );
    }

    #[test]
    fn hit_testing_selects_the_topmost_annotation_within_tolerance() {
        let first = annotation_at("first", 10.0);
        let second = annotation_at("second", 20.0);
        assert_eq!(
            super::hit_test_annotation(&[first.clone(), second], Point { x: 21.0, y: 21.0 }, 4.0),
            Some(1)
        );
        assert_eq!(
            super::hit_test_annotation(&[first], Point { x: 100.0, y: 100.0 }, 4.0),
            None
        );
    }

    fn annotation_at(id: &str, offset: f64) -> guyantools_native_screenshot_contract::Annotation {
        guyantools_native_screenshot_contract::Annotation {
            id: id.into(),
            tool: AnnotationTool::Rect,
            points: vec![
                Point {
                    x: offset,
                    y: offset,
                },
                Point {
                    x: offset + 10.0,
                    y: offset + 10.0,
                },
            ],
            color: "#ff0000".into(),
            stroke_width: 2.0,
            text: None,
            font_size: None,
            opacity: Some(1.0),
        }
    }
}
