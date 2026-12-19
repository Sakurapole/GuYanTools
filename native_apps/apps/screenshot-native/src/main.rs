slint::include_modules!();

mod annotation_renderer;

use annotation_renderer::render_annotations_on_bgra;
use guyantools_native_screenshot_contract::{
    Annotation, AnnotationHistory, AnnotationTool, CaptureMode, Point, Rect, CHANNEL_CANCEL,
    CHANNEL_CAPTURE, CHANNEL_OUTPUT, CHANNEL_STATE, CHANNEL_TAKE_SESSION,
};
use guyantools_runtime_sdk::NativeRuntimeClient;
use serde::Deserialize;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::path::Path;
use std::rc::Rc;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    session_id: String,
    trace_id: String,
    request: SessionRequest,
    displays: Vec<Display>,
    windows: Vec<WindowTarget>,
    selected_display_id: i64,
    background: Background,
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
struct Background {
    file_path: String,
    width: u32,
    height: u32,
    display_id: i64,
    logical_bounds: Rect,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WindowTarget {
    id: String,
}

#[derive(Debug, Clone)]
enum UiCommand {
    Capture {
        display_id: i64,
        region: Rect,
        source_window_id: Option<String>,
    },
    Output {
        kind: String,
        annotations: Vec<Annotation>,
    },
    Complete {
        annotations: Vec<Annotation>,
    },
    Telemetry {
        stage: String,
        details: Value,
    },
    Cancel,
}

#[derive(Debug, Clone)]
enum UiEvent {
    Bootstrap(Bootstrap),
    Captured {
        asset_id: String,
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

#[derive(Debug, Clone)]
struct DecodedImage {
    bytes: Arc<Vec<u8>>,
    width: u32,
    height: u32,
}

enum ImageEvent {
    Background(Result<DecodedImage, String>),
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct SelectionRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
impl SelectionRect {
    fn to_contract(self) -> Rect {
        Rect {
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum SelectionDrag {
    None,
    New {
        start: Point,
    },
    Move {
        offset_x: f64,
        offset_y: f64,
    },
    Resize {
        initial: SelectionRect,
        left: bool,
        right: bool,
        top: bool,
        bottom: bool,
    },
}
impl Default for SelectionDrag {
    fn default() -> Self {
        Self::None
    }
}

#[derive(Debug, Clone, Copy, Default)]
struct SelectionState {
    rect: Option<SelectionRect>,
    drag: SelectionDrag,
}

fn normalize_rect(start: Point, end: Point) -> Option<SelectionRect> {
    let x = start.x.min(end.x);
    let y = start.y.min(end.y);
    let width = (start.x - end.x).abs();
    let height = (start.y - end.y).abs();
    (width >= 8.0 && height >= 8.0).then_some(SelectionRect {
        x,
        y,
        width,
        height,
    })
}

fn clamp_selection(
    mut rect: SelectionRect,
    display_width: f64,
    display_height: f64,
) -> SelectionRect {
    rect.width = rect.width.clamp(8.0, display_width.max(8.0));
    rect.height = rect.height.clamp(8.0, display_height.max(8.0));
    rect.x = rect.x.clamp(0.0, (display_width - rect.width).max(0.0));
    rect.y = rect.y.clamp(0.0, (display_height - rect.height).max(0.0));
    rect
}

fn selection_drag_mode(point: Point, rect: SelectionRect) -> SelectionDrag {
    let tolerance = 10.0;
    let near_left = (point.x - rect.x).abs() <= tolerance;
    let near_right = (point.x - (rect.x + rect.width)).abs() <= tolerance;
    let near_top = (point.y - rect.y).abs() <= tolerance;
    let near_bottom = (point.y - (rect.y + rect.height)).abs() <= tolerance;
    let inside = point.x >= rect.x
        && point.x <= rect.x + rect.width
        && point.y >= rect.y
        && point.y <= rect.y + rect.height;
    if near_left || near_right || near_top || near_bottom {
        return SelectionDrag::Resize {
            initial: rect,
            left: near_left,
            right: near_right,
            top: near_top,
            bottom: near_bottom,
        };
    }
    if inside {
        return SelectionDrag::Move {
            offset_x: point.x - rect.x,
            offset_y: point.y - rect.y,
        };
    }
    SelectionDrag::New { start: point }
}

fn update_resize(
    drag: SelectionDrag,
    point: Point,
    display_width: f64,
    display_height: f64,
) -> Option<SelectionRect> {
    let SelectionDrag::Resize {
        initial,
        left,
        right,
        top,
        bottom,
    } = drag
    else {
        return None;
    };
    let mut x = initial.x;
    let mut y = initial.y;
    let mut right_edge = initial.x + initial.width;
    let mut bottom_edge = initial.y + initial.height;
    if left {
        x = point.x;
    }
    if right {
        right_edge = point.x;
    }
    if top {
        y = point.y;
    }
    if bottom {
        bottom_edge = point.y;
    }
    Some(clamp_selection(
        SelectionRect {
            x: x.min(right_edge),
            y: y.min(bottom_edge),
            width: (right_edge - x).abs(),
            height: (bottom_edge - y).abs(),
        },
        display_width,
        display_height,
    ))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    configure_screenshot_backend()?;
    let (command_tx, command_rx) = mpsc::channel::<UiCommand>();
    let (event_tx, event_rx) = mpsc::channel::<UiEvent>();
    let (image_tx, image_rx) = mpsc::channel::<ImageEvent>();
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
    let selection = Rc::new(RefCell::new(SelectionState::default()));
    let session = Rc::new(RefCell::new(None::<Bootstrap>));
    let asset_id = Rc::new(RefCell::new(None::<String>));
    let asset_ready = Rc::new(Cell::new(false));
    let editing = Rc::new(Cell::new(false));
    let active_tool = Rc::new(RefCell::new(String::from("select")));
    let history = Rc::new(RefCell::new(AnnotationHistory::default()));
    let drawing = Rc::new(RefCell::new(Vec::<Point>::new()));
    let annotation_text = Rc::new(RefCell::new(String::from("Text")));
    let last_output = Rc::new(RefCell::new(None::<String>));
    let selected_annotation = Rc::new(Cell::new(None::<usize>));
    let drag_start = Rc::new(Cell::new(None::<Point>));
    let drag_original = Rc::new(RefCell::new(None::<Vec<Point>>));
    let image_scale = Rc::new(Cell::new((
        bootstrap.background.width as f64 / bootstrap.background.logical_bounds.width.max(1.0),
        bootstrap.background.height as f64 / bootstrap.background.logical_bounds.height.max(1.0),
    )));
    let display_size = Rc::new(Cell::new((
        bootstrap.background.logical_bounds.width,
        bootstrap.background.logical_bounds.height,
    )));
    let background_path = Rc::new(RefCell::new(bootstrap.background.file_path.clone()));
    let background_pixels = Rc::new(RefCell::new(None::<DecodedImage>));
    let base_image = Rc::new(RefCell::new(None::<DecodedImage>));
    let background_ready = Rc::new(Cell::new(false));
    let background_loading = Rc::new(Cell::new(false));

    configure_window_for_bootstrap(
        &window,
        &selection,
        &display_size,
        &background_path,
        &background_ready,
        &bootstrap,
    )?;
    session.replace(Some(bootstrap));

    {
        let selection = selection.clone();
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
                let local = image_point(x as f64, y as f64, scale.get().0, scale.get().1);
                if active_tool.borrow().as_str() == "select" {
                    let selected = hit_test_annotation(history.borrow().annotations(), local, 8.0);
                    selected_annotation.set(selected);
                    drag_start.set(Some(local));
                    let points =
                        selected.map(|index| history.borrow().annotations()[index].points.clone());
                    drag_original.replace(points.clone());
                    if let (Some(window), Some(points)) = (window_weak.upgrade(), points) {
                        set_selected_bounds(&window, &points, scale.get().0, scale.get().1);
                    } else if let Some(window) = window_weak.upgrade() {
                        window.set_has_selected_annotation(false);
                    }
                    return;
                }
                drawing.borrow_mut().clear();
                drawing.borrow_mut().push(local);
                return;
            }
            let point = Point {
                x: x as f64,
                y: y as f64,
            };
            let mut state = selection.borrow_mut();
            state.drag = state
                .rect
                .map(|rect| selection_drag_mode(point, rect))
                .unwrap_or(SelectionDrag::New { start: point });
            if matches!(state.drag, SelectionDrag::New { .. }) {
                state.rect = None;
                if let Some(window) = window_weak.upgrade() {
                    window.set_has_selection(false);
                }
            }
            if let Some(window) = window_weak.upgrade() {
                window.set_status("拖动选择区域，边缘可调整大小".into());
            }
        });
    }
    {
        let selection = selection.clone();
        let editing = editing.clone();
        let drawing = drawing.clone();
        let scale = image_scale.clone();
        let active_tool = active_tool.clone();
        let selected_annotation = selected_annotation.clone();
        let drag_start = drag_start.clone();
        let drag_original = drag_original.clone();
        let display_size = display_size.clone();
        let window_weak = window.as_weak();
        window.on_pointer_moved(move |x, y| {
            if editing.get() {
                if active_tool.borrow().as_str() == "select" {
                    let (Some(start), Some(original)) =
                        (drag_start.get(), drag_original.borrow().clone())
                    else {
                        return;
                    };
                    let current = image_point(x as f64, y as f64, scale.get().0, scale.get().1);
                    let delta = Point {
                        x: current.x - start.x,
                        y: current.y - start.y,
                    };
                    let moved = original
                        .iter()
                        .map(|item| Point {
                            x: item.x + delta.x,
                            y: item.y + delta.y,
                        })
                        .collect::<Vec<_>>();
                    if selected_annotation.get().is_some() {
                        if let Some(window) = window_weak.upgrade() {
                            set_selected_bounds(&window, &moved, scale.get().0, scale.get().1);
                        }
                    }
                    return;
                }
                if !drawing.borrow().is_empty() {
                    drawing.borrow_mut().push(image_point(
                        x as f64,
                        y as f64,
                        scale.get().0,
                        scale.get().1,
                    ));
                }
                return;
            }
            let point = Point {
                x: x as f64,
                y: y as f64,
            };
            let mut state = selection.borrow_mut();
            let drag = state.drag;
            let (display_width, display_height) = display_size.get();
            match drag {
                SelectionDrag::New { start } => state.rect = normalize_rect(start, point),
                SelectionDrag::Move { offset_x, offset_y } => {
                    if let Some(current) = state.rect {
                        state.rect = Some(clamp_selection(
                            SelectionRect {
                                x: point.x - offset_x,
                                y: point.y - offset_y,
                                width: current.width,
                                height: current.height,
                            },
                            display_width,
                            display_height,
                        ));
                    }
                }
                SelectionDrag::Resize { .. } => {
                    state.rect = update_resize(drag, point, display_width, display_height)
                }
                SelectionDrag::None => return,
            }
            if let (Some(window), Some(rect)) = (window_weak.upgrade(), state.rect) {
                set_selection(&window, rect);
            }
        });
    }
    {
        let selection = selection.clone();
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
        let background_pixels = background_pixels.clone();
        let base_image = base_image.clone();
        let asset_ready = asset_ready.clone();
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
                                    .map(|item| Point {
                                        x: item.x + delta.x,
                                        y: item.y + delta.y,
                                    })
                                    .collect();
                            }
                            history.borrow_mut().replace(annotations);
                            if let Some(window) = window_weak.upgrade() {
                                refresh_annotation_image(&window, &base_image, &history);
                            }
                        }
                    }
                    return;
                }
                let mut points = drawing.borrow_mut();
                if points.is_empty() {
                    return;
                }
                points.push(image_point(x as f64, y as f64, sx, sy));
                if let Some(tool) = parse_annotation_tool(&active_tool.borrow()) {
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
                    if let Some(window) = window_weak.upgrade() {
                        refresh_annotation_image(&window, &base_image, &history);
                        window.set_annotation_count(history.borrow().annotations().len() as i32);
                    }
                }
                return;
            }

            let mut state = selection.borrow_mut();
            state.drag = SelectionDrag::None;
            let Some(rect) = state.rect else {
                if let Some(window) = window_weak.upgrade() {
                    window.set_has_selection(false);
                }
                return;
            };
            let Some(bootstrap) = session.borrow().as_ref().cloned() else {
                return;
            };
            let _ = command_tx.send(UiCommand::Telemetry {
                stage: "T7-selection-released".into(),
                details: json!({ "width": rect.width, "height": rect.height }),
            });
            if let Some(window) = window_weak.upgrade() {
                window.set_has_selection(true);
                window.set_asset_ready(false);
                window.set_status("正在准备编辑区域...".into());
            }
            let background = background_pixels.borrow().as_ref().cloned();
            let Some(background) = background else {
                if let Some(window) = window_weak.upgrade() {
                    window.set_status("底图尚未准备完成，请稍后重试".into());
                }
                return;
            };
            let Some(cropped) = crop_decoded_image(&background, rect, scale.get().0, scale.get().1)
            else {
                if let Some(window) = window_weak.upgrade() {
                    window.set_status("无法裁剪编辑区域".into());
                }
                return;
            };
            *history.borrow_mut() = AnnotationHistory::default();
            selected_annotation.set(None);
            base_image.replace(Some(cropped.clone()));
            if let Some(window) = window_weak.upgrade() {
                window.set_captured_image(to_slint_image(cropped));
                window.set_editing(true);
                window.set_status("正在准备截图资产...".into());
                window.set_annotation_count(0);
                window.set_has_selected_annotation(false);
            }
            editing.set(true);
            let _ = command_tx.send(UiCommand::Telemetry {
                stage: "T8-local-editor-ready".into(),
                details: json!({ "width": background.width, "height": background.height }),
            });
            if !submit_capture(&bootstrap, rect.to_contract(), &command_tx) {
                if let Some(window) = window_weak.upgrade() {
                    window.set_status("无法准备截图资产".into());
                }
                asset_ready.set(false);
            }
        });
    }
    {
        let selection = selection.clone();
        let session = session.clone();
        let command_tx = command_tx.clone();
        let window_weak = window.as_weak();
        window.on_confirm(move || {
            let Some(bootstrap) = session.borrow().as_ref().cloned() else {
                return;
            };
            let Some(rect) = selection.borrow().rect else {
                return;
            };
            if submit_capture(&bootstrap, rect.to_contract(), &command_tx) {
                if let Some(window) = window_weak.upgrade() {
                    window.set_status("正在捕获选区".into());
                }
            }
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
        let history = history.clone();
        let command_tx = command_tx.clone();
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
        let base_image = base_image.clone();
        let window_weak = window.as_weak();
        window.on_undo(move || {
            history.borrow_mut().undo();
            if let Some(window) = window_weak.upgrade() {
                refresh_annotation_image(&window, &base_image, &history);
                window.set_annotation_count(history.borrow().annotations().len() as i32);
            }
        });
    }
    {
        let history = history.clone();
        let base_image = base_image.clone();
        let window_weak = window.as_weak();
        window.on_redo(move || {
            history.borrow_mut().redo();
            if let Some(window) = window_weak.upgrade() {
                refresh_annotation_image(&window, &base_image, &history);
                window.set_annotation_count(history.borrow().annotations().len() as i32);
            }
        });
    }
    {
        let history = history.clone();
        let base_image = base_image.clone();
        let window_weak = window.as_weak();
        window.on_reset(move || {
            history.borrow_mut().reset();
            if let Some(window) = window_weak.upgrade() {
                refresh_annotation_image(&window, &base_image, &history);
                window.set_annotation_count(0);
            }
        });
    }

    let timer = slint::Timer::default();
    let window_weak = window.as_weak();
    let session_for_timer = session.clone();
    let selection_for_timer = selection.clone();
    let asset_for_timer = asset_id.clone();
    let asset_ready_for_timer = asset_ready.clone();
    let editing_for_timer = editing.clone();
    let history_for_timer = history.clone();
    let base_image_for_timer = base_image.clone();
    let background_path_for_timer = background_path.clone();
    let background_pixels_for_timer = background_pixels.clone();
    let background_ready_for_timer = background_ready.clone();
    let background_loading_for_timer = background_loading.clone();
    let image_tx_for_timer = image_tx.clone();
    let command_tx_for_timer = command_tx.clone();
    timer.start(
        slint::TimerMode::Repeated,
        Duration::from_millis(16),
        move || {
            if !background_ready_for_timer.get() && !background_loading_for_timer.get() {
                let path = background_path_for_timer.borrow().clone();
                let dimensions = session_for_timer
                    .borrow()
                    .as_ref()
                    .map(|current| (current.background.width, current.background.height));
                if let Some((width, height)) = dimensions {
                    if Path::new(&path).is_file() {
                        background_loading_for_timer.set(true);
                        let image_tx = image_tx_for_timer.clone();
                        thread::spawn(move || {
                            let result = decode_bgra_file(&path, width, height);
                            let _ = image_tx.send(ImageEvent::Background(result));
                        });
                    }
                }
            }
            while let Ok(image_event) = image_rx.try_recv() {
                let Some(window) = window_weak.upgrade() else {
                    return;
                };
                match image_event {
                    ImageEvent::Background(result) => {
                        background_loading_for_timer.set(false);
                        match result {
                            Ok(image) => {
                                background_pixels_for_timer.replace(Some(image.clone()));
                                window.set_background_image(to_slint_image(image));
                                window.set_background_ready(true);
                                background_ready_for_timer.set(true);
                                window.set_status("拖动选择截图区域".into());
                                let _ = command_tx_for_timer.send(UiCommand::Telemetry {
                                    stage: "T6-selection-ready".into(),
                                    details: json!({}),
                                });
                            }
                            Err(error) => {
                                window.set_status(format!("底图加载失败: {error}").into())
                            }
                        }
                    }
                }
            }
            while let Ok(event) = event_rx.try_recv() {
                let Some(window) = window_weak.upgrade() else {
                    return;
                };
                match event {
                    UiEvent::Bootstrap(next) => {
                        let _ = configure_window_for_bootstrap(
                            &window,
                            &selection_for_timer,
                            &display_size,
                            &background_path_for_timer,
                            &background_ready_for_timer,
                            &next,
                        );
                        session_for_timer.replace(Some(next));
                        asset_for_timer.replace(None);
                        asset_ready_for_timer.set(false);
                        editing_for_timer.set(false);
                        *history_for_timer.borrow_mut() = AnnotationHistory::default();
                        base_image_for_timer.replace(None);
                        background_pixels_for_timer.replace(None);
                        background_loading_for_timer.set(false);
                        window.set_asset_ready(false);
                        window.set_annotation_count(0);
                    }
                    UiEvent::Captured {
                        asset_id: next_asset,
                        width,
                        height,
                        logical_width,
                        logical_height,
                    } => {
                        asset_for_timer.replace(Some(next_asset));
                        image_scale.set((
                            width as f64 / logical_width.max(1.0),
                            height as f64 / logical_height.max(1.0),
                        ));
                        asset_ready_for_timer.set(true);
                        window.set_asset_ready(true);
                        window.set_status(
                            format!("截图已就绪 {} × {}，可编辑或输出", width, height).into(),
                        );
                    }
                    UiEvent::OutputDone { kind } => {
                        window.set_status(format!("已执行输出: {kind}").into())
                    }
                    UiEvent::Completed => {
                        let _ = window.hide();
                    }
                    UiEvent::Error(error) => {
                        asset_ready_for_timer.set(false);
                        window.set_asset_ready(false);
                        window.set_status(error.into());
                    }
                }
            }
        },
    );
    let _ = command_tx.send(UiCommand::Telemetry {
        stage: "T5-native-overlay-ready".into(),
        details: json!({}),
    });

    window.run()?;
    timer.stop();
    let _ = command_tx.send(UiCommand::Cancel);
    Ok(())
}

fn configure_window_for_bootstrap(
    window: &ScreenshotOverlay,
    selection: &Rc<RefCell<SelectionState>>,
    display_size: &Rc<Cell<(f64, f64)>>,
    background_path: &Rc<RefCell<String>>,
    background_ready: &Rc<Cell<bool>>,
    bootstrap: &Bootstrap,
) -> Result<(), String> {
    let display = bootstrap
        .displays
        .iter()
        .find(|item| item.id == bootstrap.background.display_id)
        .ok_or_else(|| "截图显示器不可用".to_string())?;
    background_path.replace(bootstrap.background.file_path.clone());
    background_ready.set(false);
    window.set_background_ready(false);
    window.set_display_width(display.logical_bounds.width as f32);
    window.set_display_height(display.logical_bounds.height as f32);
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
    selection.borrow_mut().rect = None;
    selection.borrow_mut().drag = SelectionDrag::None;
    display_size.set((display.logical_bounds.width, display.logical_bounds.height));
    window.set_has_selection(false);
    window.set_editing(false);
    window.set_status(
        if background_ready.get() {
            "拖动选择截图区域"
        } else {
            "正在准备截图底图..."
        }
        .into(),
    );
    Ok(())
}

fn set_selection(window: &ScreenshotOverlay, rect: SelectionRect) {
    window.set_has_selection(true);
    window.set_selection_x(rect.x as f32);
    window.set_selection_y(rect.y as f32);
    window.set_selection_width(rect.width as f32);
    window.set_selection_height(rect.height as f32);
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

fn decode_bgra_file(file_path: &str, width: u32, height: u32) -> Result<DecodedImage, String> {
    let bytes = std::fs::read(file_path).map_err(|error| error.to_string())?;
    let expected = width as usize * height as usize * 4;
    if bytes.len() != expected {
        return Err(format!(
            "raw screenshot size mismatch: expected {expected}, got {}",
            bytes.len()
        ));
    }
    Ok(DecodedImage {
        bytes: Arc::new(bytes),
        width,
        height,
    })
}

fn crop_decoded_image(
    source: &DecodedImage,
    rect: SelectionRect,
    scale_x: f64,
    scale_y: f64,
) -> Option<DecodedImage> {
    let left = (rect.x * scale_x).floor().max(0.0) as u32;
    let top = (rect.y * scale_y).floor().max(0.0) as u32;
    let right = ((rect.x + rect.width) * scale_x)
        .ceil()
        .min(source.width as f64) as u32;
    let bottom = ((rect.y + rect.height) * scale_y)
        .ceil()
        .min(source.height as f64) as u32;
    if right <= left || bottom <= top {
        return None;
    }
    let width = right - left;
    let height = bottom - top;
    let row_bytes = width as usize * 4;
    let mut bytes = Vec::with_capacity(row_bytes * height as usize);
    for row in top..bottom {
        let start = (row as usize * source.width as usize + left as usize) * 4;
        bytes.extend_from_slice(&source.bytes[start..start + row_bytes]);
    }
    Some(DecodedImage {
        bytes: Arc::new(bytes),
        width,
        height,
    })
}

fn refresh_annotation_image(
    window: &ScreenshotOverlay,
    base_image: &Rc<RefCell<Option<DecodedImage>>>,
    history: &Rc<RefCell<AnnotationHistory>>,
) {
    let Some(base) = base_image.borrow().as_ref().cloned() else {
        return;
    };
    let annotations = history.borrow().annotations().to_vec();
    if let Ok(bytes) =
        render_annotations_on_bgra(&base.bytes, base.width, base.height, &annotations)
    {
        window.set_captured_image(to_slint_image(DecodedImage {
            bytes: Arc::new(bytes),
            width: base.width,
            height: base.height,
        }));
    }
}

fn to_slint_image(image: DecodedImage) -> slint::Image {
    let mut rgba = Vec::with_capacity(image.bytes.len());
    for pixel in image.bytes.chunks_exact(4) {
        rgba.extend_from_slice(&[pixel[2], pixel[1], pixel[0], 255]);
    }
    let buffer = slint::SharedPixelBuffer::<slint::Rgba8Pixel>::clone_from_slice(
        &rgba,
        image.width,
        image.height,
    );
    slint::Image::from_rgba8(buffer)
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
fn set_selected_bounds(window: &ScreenshotOverlay, points: &[Point], scale_x: f64, scale_y: f64) {
    if points.is_empty() {
        return;
    }
    let left = points
        .iter()
        .map(|point| point.x)
        .fold(f64::INFINITY, f64::min);
    let top = points
        .iter()
        .map(|point| point.y)
        .fold(f64::INFINITY, f64::min);
    let right = points
        .iter()
        .map(|point| point.x)
        .fold(f64::NEG_INFINITY, f64::max);
    let bottom = points
        .iter()
        .map(|point| point.y)
        .fold(f64::NEG_INFINITY, f64::max);
    window.set_has_selected_annotation(true);
    window.set_selected_x((left / scale_x) as f32);
    window.set_selected_y((top / scale_y) as f32);
    window.set_selected_width(((right - left).max(1.0) / scale_x) as f32);
    window.set_selected_height(((bottom - top).max(1.0) / scale_y) as f32);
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
        let client = NativeRuntimeClient::connect_from_stdin()
            .await
            .map_err(|error| error.to_string())?;
        let native_started = Instant::now();
        'runtime: loop {
            let response = loop {
                match client.request(CHANNEL_TAKE_SESSION, json!({})).await {
                    Ok(response) => break response,
                    Err(guyantools_runtime_sdk::RuntimeSdkError::RequestRejected { code, .. })
                        if code == "SCREENSHOT_SESSION_INVALID" =>
                    {
                        tokio::time::sleep(Duration::from_millis(60)).await;
                    }
                    Err(error) => return Err(error.to_string()),
                }
            };
            let bootstrap: Bootstrap = serde_json::from_value(response.payload.unwrap_or(Value::Null))
                .map_err(|error| error.to_string())?;
            let trace_id = bootstrap.trace_id.clone();
            let _ = client
                .emit(
                    CHANNEL_STATE,
                    json!({
                        "sessionId": bootstrap.session_id,
                        "traceId": trace_id,
                        "state": "selecting",
                        "stage": "T5-native-bootstrap-received",
                        "elapsedMs": native_started.elapsed().as_millis(),
                    }),
                    Some(1),
                )
                .await;
            event_tx_for_runtime
                .send(UiEvent::Bootstrap(bootstrap.clone()))
                .map_err(|error| error.to_string())?;
            let mut current_asset: Option<String> = None;

            loop {
                let command = match command_rx.recv() {
                    Ok(command) => command,
                    Err(_) => break 'runtime,
                };
                match command {
                    UiCommand::Capture { display_id, region, source_window_id } => {
                        let payload = json!({
                            "sessionId": bootstrap.session_id,
                            "displayId": display_id,
                            "region": region,
                            "sourceWindowId": source_window_id,
                        });
                        match client.request(CHANNEL_CAPTURE, payload).await {
                            Ok(response) => {
                                let payload = response.payload.unwrap_or(Value::Null);
                                let asset_id = payload.get("assetId").and_then(Value::as_str).map(str::to_owned);
                                let width = payload.get("width").and_then(Value::as_u64).unwrap_or(0) as u32;
                                let height = payload.get("height").and_then(Value::as_u64).unwrap_or(0) as u32;
                                let logical_width = payload.pointer("/logicalRegion/width").and_then(Value::as_f64).unwrap_or(0.0);
                                let logical_height = payload.pointer("/logicalRegion/height").and_then(Value::as_f64).unwrap_or(0.0);
                                match (asset_id, width, height) {
                                    (Some(asset_id), width, height) if width > 0 && height > 0 => {
                                        current_asset = Some(asset_id.clone());
                                        let _ = client
                                            .emit(
                                                CHANNEL_STATE,
                                                json!({
                                                    "sessionId": bootstrap.session_id,
                                                    "traceId": trace_id,
                                                    "state": "editing",
                                                    "stage": "T9-asset-ready",
                                                    "elapsedMs": native_started.elapsed().as_millis(),
                                                }),
                                                Some(2),
                                            )
                                            .await;
                                        let _ = event_tx_for_runtime.send(UiEvent::Captured {
                                            asset_id,
                                            width,
                                            height,
                                            logical_width,
                                            logical_height,
                                        });
                                    }
                                    _ => {
                                        let _ = event_tx_for_runtime.send(UiEvent::Error("截图 asset 无效".into()));
                                    }
                                }
                            }
                            Err(error) => {
                                let _ = event_tx_for_runtime.send(UiEvent::Error(error.to_string()));
                            }
                        }
                    }
                    UiCommand::Output { kind, annotations } => {
                        let Some(asset_id) = current_asset.as_ref() else {
                            let _ = event_tx_for_runtime.send(UiEvent::Error("尚未捕获截图".into()));
                            continue;
                        };
                        let _ = client
                            .emit(
                                CHANNEL_STATE,
                                json!({ "sessionId": bootstrap.session_id, "traceId": trace_id, "state": "outputting" }),
                                Some(3),
                            )
                            .await;
                        let response = client
                            .request(
                                CHANNEL_OUTPUT,
                                json!({
                                    "sessionId": bootstrap.session_id,
                                    "assetId": asset_id,
                                    "kind": kind,
                                    "annotations": annotations,
                                }),
                            )
                            .await;
                        let _ = client
                            .emit(
                                CHANNEL_STATE,
                                json!({ "sessionId": bootstrap.session_id, "traceId": trace_id, "state": "editing" }),
                                Some(4),
                            )
                            .await;
                        let _ = event_tx_for_runtime.send(match response {
                            Ok(_) => UiEvent::OutputDone { kind },
                            Err(error) => UiEvent::Error(error.to_string()),
                        });
                    }
                    UiCommand::Complete { annotations } => {
                        let Some(asset_id) = current_asset.as_ref() else {
                            let _ = event_tx_for_runtime.send(UiEvent::Error("尚未捕获截图".into()));
                            continue;
                        };
                        if let Err(error) = client
                            .emit(
                                "runtime.screenshot.session.completed",
                                json!({
                                    "sessionId": bootstrap.session_id,
                                    "assetId": asset_id,
                                    "annotations": annotations,
                                }),
                                Some(1),
                            )
                            .await
                        {
                            let _ = event_tx_for_runtime.send(UiEvent::Error(error.to_string()));
                            continue;
                        }
                        let _ = event_tx_for_runtime.send(UiEvent::Completed);
                        break;
                    }
                    UiCommand::Telemetry { stage, details } => {
                        let _ = client
                            .emit(
                                CHANNEL_STATE,
                                json!({
                                    "sessionId": bootstrap.session_id,
                                    "traceId": trace_id,
                                    "stage": stage,
                                    "elapsedMs": native_started.elapsed().as_millis(),
                                    "details": details,
                                }),
                                Some(10),
                            )
                            .await;
                    }
                    UiCommand::Cancel => {
                        let _ = client
                            .emit(
                                "runtime.screenshot.session.cancelled",
                                json!({ "sessionId": bootstrap.session_id }),
                                Some(2),
                            )
                            .await;
                        let _ = client
                            .request(CHANNEL_CANCEL, json!({ "sessionId": bootstrap.session_id }))
                            .await;
                        let _ = event_tx_for_runtime.send(UiEvent::Completed);
                        break;
                    }
                }
            }
        }
        Ok::<(), String>(())
    });
    if let Err(error) = result {
        let _ = event_tx.send(UiEvent::Error(error));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn normalizes_selection_from_reversed_points() {
        assert_eq!(
            normalize_rect(Point { x: 300.0, y: 240.0 }, Point { x: 80.0, y: 40.0 }),
            Some(SelectionRect {
                x: 80.0,
                y: 40.0,
                width: 220.0,
                height: 200.0
            })
        );
    }
    #[test]
    fn clamps_moved_selection_inside_display() {
        assert_eq!(
            clamp_selection(
                SelectionRect {
                    x: -30.0,
                    y: 700.0,
                    width: 200.0,
                    height: 200.0
                },
                800.0,
                600.0
            ),
            SelectionRect {
                x: 0.0,
                y: 400.0,
                width: 200.0,
                height: 200.0
            }
        );
    }
    #[test]
    fn detects_resize_edges_and_move_inside_selection() {
        let rect = SelectionRect {
            x: 100.0,
            y: 100.0,
            width: 200.0,
            height: 160.0,
        };
        assert!(matches!(
            selection_drag_mode(Point { x: 100.0, y: 180.0 }, rect),
            SelectionDrag::Resize { left: true, .. }
        ));
        assert!(matches!(
            selection_drag_mode(Point { x: 180.0, y: 180.0 }, rect),
            SelectionDrag::Move { .. }
        ));
    }
    #[test]
    fn maps_every_shared_annotation_tool() {
        for tool in [
            "rect",
            "ellipse",
            "arrow",
            "line",
            "text",
            "pen",
            "mosaic",
            "highlight",
            "number",
        ] {
            assert!(parse_annotation_tool(tool).is_some(), "missing {tool}");
        }
    }
}
