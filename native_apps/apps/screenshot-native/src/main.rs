slint::include_modules!();

mod annotation_renderer;
mod capture;
mod color_picker;
mod fixed_directories;
#[cfg(all(test, windows))]
mod headless;
mod ocr;
#[cfg(windows)]
mod ocr_image;
#[cfg(windows)]
mod ocr_layout;
#[cfg(windows)]
mod ocr_onnx;
mod ocr_text;
#[cfg(windows)]
mod ocr_windows;
mod output;
mod pin;
mod pin_menu;
mod pixels;
#[cfg(windows)]
mod recording;
mod runtime;
mod save;

use annotation_renderer::render_annotations_on_rgba;
use color_picker::{ColorPicker, CLIPBOARD_WRITE};
use guyantools_native_screenshot_contract::{
    Annotation, AnnotationHistory, AnnotationTool, AssetRef, OcrResult, Point, Rect,
    CHANNEL_CANCEL, CHANNEL_CAPTURE, CHANNEL_COMPLETE, CHANNEL_OCR_STATE, CHANNEL_OUTPUT,
    CHANNEL_RECORD, CHANNEL_STATE,
};
use guyantools_native_ui_kit_slint::apply_ui_theme;
use pin::PinManager;
use pixels::{Background, Crop, ImageUpdate, Job};
use runtime::{Command, Commands, Control, Event, Events};
use save::{wire_save_window, SaveState, FIXED_DIRECTORIES_GET, FIXED_DIRECTORIES_SET};
use serde_json::{json, Value};
use std::cell::RefCell;
use std::rc::Rc;
use std::time::Instant;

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

#[derive(Debug, Clone, Copy, PartialEq)]
struct EditorControlLayout {
    toolbar_x: f32,
    toolbar_y: f32,
    annotation_input_x: f32,
    annotation_input_y: f32,
}

const ANNOTATION_INPUT_WIDTH: f64 = 280.0;
const ANNOTATION_INPUT_HEIGHT: f64 = 36.0;
const EDITOR_CONTROL_GAP: f64 = 8.0;
const EDITOR_CONTROL_MARGIN: f64 = 8.0;

fn editor_control_layout(
    selection: SelectionRect,
    display_width: f64,
    display_height: f64,
    toolbar_width: f64,
    toolbar_height: f64,
) -> EditorControlLayout {
    let toolbar_max_x =
        (display_width - toolbar_width - EDITOR_CONTROL_MARGIN).max(EDITOR_CONTROL_MARGIN);
    let toolbar_x = (selection.x + selection.width / 2.0 - toolbar_width / 2.0)
        .clamp(EDITOR_CONTROL_MARGIN, toolbar_max_x);
    let toolbar_below = selection.y + selection.height + EDITOR_CONTROL_GAP;
    let toolbar_above = selection.y - toolbar_height - EDITOR_CONTROL_GAP;
    let toolbar_y = if toolbar_below + toolbar_height <= display_height - EDITOR_CONTROL_MARGIN {
        toolbar_below
    } else if toolbar_above >= EDITOR_CONTROL_MARGIN {
        toolbar_above
    } else {
        (display_height - toolbar_height - EDITOR_CONTROL_MARGIN).max(EDITOR_CONTROL_MARGIN)
    };

    let input_max_x =
        (display_width - ANNOTATION_INPUT_WIDTH - EDITOR_CONTROL_MARGIN).max(EDITOR_CONTROL_MARGIN);
    let annotation_input_x = toolbar_x.clamp(EDITOR_CONTROL_MARGIN, input_max_x);
    let input_below = toolbar_y + toolbar_height + EDITOR_CONTROL_GAP;
    let input_above = toolbar_y - ANNOTATION_INPUT_HEIGHT - EDITOR_CONTROL_GAP;
    let annotation_input_y = if input_above >= EDITOR_CONTROL_MARGIN {
        input_above
    } else {
        input_below.min(
            (display_height - ANNOTATION_INPUT_HEIGHT - EDITOR_CONTROL_MARGIN)
                .max(EDITOR_CONTROL_MARGIN),
        )
    };

    EditorControlLayout {
        toolbar_x: toolbar_x as f32,
        toolbar_y: toolbar_y as f32,
        annotation_input_x: annotation_input_x as f32,
        annotation_input_y: annotation_input_y as f32,
    }
}

fn position_editor_controls(
    window: &ScreenshotOverlay,
    selection: SelectionRect,
    display_width: f64,
    display_height: f64,
) {
    let layout = editor_control_layout(
        selection,
        display_width,
        display_height,
        window.get_toolbar_width() as f64,
        window.get_toolbar_height() as f64,
    );
    window.set_toolbar_x(layout.toolbar_x);
    window.set_toolbar_y(layout.toolbar_y);
    window.set_annotation_input_x(layout.annotation_input_x);
    window.set_annotation_input_y(layout.annotation_input_y);
    position_tool_stroke_control(window, display_width, display_height);
}

fn position_tool_stroke_control(
    window: &ScreenshotOverlay,
    display_width: f64,
    display_height: f64,
) {
    let Some(index) = stroke_tool_index(window.get_active_tool().as_str()) else {
        window.set_tool_stroke_control_x(16.0);
        window.set_tool_stroke_control_y(16.0);
        return;
    };
    let panel_width = 190.0;
    let panel_height = 34.0;
    let margin = 8.0;
    let button_x = window.get_toolbar_x() as f64 + window.invoke_tool_button_center(index) as f64;
    let x = (button_x - panel_width / 2.)
        .clamp(margin, (display_width - panel_width - margin).max(margin));
    let below = (window.get_toolbar_y() + window.get_toolbar_height()) as f64 + 4.0;
    let above = window.get_toolbar_y() as f64 - panel_height - 4.0;
    let y = if below + panel_height <= display_height - margin {
        below
    } else {
        above.max(margin)
    };
    window.set_tool_stroke_control_x(x as f32);
    window.set_tool_stroke_control_y(y as f32);
}

#[derive(Debug, Clone, Copy, Default)]
enum SelectionDrag {
    #[default]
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

#[derive(Debug, Clone)]
enum AnnotationDrag {
    Move {
        index: usize,
        start: Point,
    },
    Resize {
        index: usize,
        initial: SelectionRect,
        initial_points: Vec<Point>,
        left: bool,
        right: bool,
        top: bool,
        bottom: bool,
    },
}

#[derive(Debug, Clone, Copy, Default)]
struct SelectionState {
    rect: Option<SelectionRect>,
    drag: SelectionDrag,
}

fn annotation_bounds(points: &[Point]) -> Option<SelectionRect> {
    if points.is_empty() {
        return None;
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
    Some(SelectionRect {
        x: left,
        y: top,
        width: (right - left).max(1.0),
        height: (bottom - top).max(1.0),
    })
}

fn annotation_drag_mode(
    index: usize,
    point: Point,
    annotation: &Annotation,
    tolerance: f64,
) -> Option<AnnotationDrag> {
    let initial = annotation_bounds(&annotation.points)?;
    let near_left = (point.x - initial.x).abs() <= tolerance;
    let near_right = (point.x - (initial.x + initial.width)).abs() <= tolerance;
    let near_top = (point.y - initial.y).abs() <= tolerance;
    let near_bottom = (point.y - (initial.y + initial.height)).abs() <= tolerance;
    let inside = point.x >= initial.x
        && point.x <= initial.x + initial.width
        && point.y >= initial.y
        && point.y <= initial.y + initial.height;
    if !inside {
        return None;
    }
    // A point-like annotation has no meaningful resize axis; it remains movable.
    let can_resize = initial.width > 2.0 || initial.height > 2.0;
    if can_resize && (near_left || near_right || near_top || near_bottom) {
        return Some(AnnotationDrag::Resize {
            index,
            initial,
            initial_points: annotation.points.clone(),
            left: near_left,
            right: near_right,
            top: near_top,
            bottom: near_bottom,
        });
    }
    Some(AnnotationDrag::Move {
        index,
        start: point,
    })
}

#[allow(clippy::too_many_arguments)]
fn resized_annotation_points(
    points: &[Point],
    initial: SelectionRect,
    current: Point,
    left: bool,
    right: bool,
    top: bool,
    bottom: bool,
    crop: Crop,
) -> Vec<Point> {
    let min_size = 2.0;
    let mut left_edge = initial.x;
    let mut right_edge = initial.x + initial.width;
    let mut top_edge = initial.y;
    let mut bottom_edge = initial.y + initial.height;
    if left {
        left_edge = current.x.min(right_edge - min_size);
    }
    if right {
        right_edge = current.x.max(left_edge + min_size);
    }
    if top {
        top_edge = current.y.min(bottom_edge - min_size);
    }
    if bottom {
        bottom_edge = current.y.max(top_edge + min_size);
    }
    let new_width = (right_edge - left_edge).max(min_size);
    let new_height = (bottom_edge - top_edge).max(min_size);
    let scale_x = new_width / initial.width.max(1.0);
    let scale_y = new_height / initial.height.max(1.0);
    points
        .iter()
        .map(|point| Point {
            x: (left_edge + (point.x - initial.x) * scale_x).clamp(0.0, crop.width as f64),
            y: (top_edge + (point.y - initial.y) * scale_y).clamp(0.0, crop.height as f64),
        })
        .collect()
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

fn stroke_tool_index(tool: &str) -> Option<i32> {
    // Positions in CaptureToolbar, including the select and text actions.
    match tool {
        "rect" => Some(1),
        "ellipse" => Some(2),
        "arrow" => Some(3),
        "line" => Some(4),
        "pen" => Some(6),
        "mosaic" => Some(7),
        "highlight" => Some(8),
        _ => None,
    }
}

fn is_stroke_tool(tool: &str) -> bool {
    stroke_tool_index(tool).is_some()
}

fn default_save_name() -> String {
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    format!("GuYanTools_{seconds}")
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

// Only the window, its callbacks and the authenticated transport outlive a capture.
struct Session {
    id: String,
    started: Instant,
    background: Background,
    _capture_owner: capture::FrameOwner,
    save_options: runtime::SaveOptions,
    commands: Commands,
    pins: Rc<PinManager>,
    worker: std::sync::mpsc::Sender<Job>,
    selection: SelectionState,
    color_picker: ColorPicker,
    crop: Option<Crop>,
    crop_revision: u64,
    crop_dirty: bool,
    selection_drag_initial_crop: Option<Crop>,
    asset: Option<String>,
    cropped: Option<pixels::Pixels>,
    outputting: bool,
    last_output: Option<String>,
    preview_epoch: u64,
    deferred: Option<Vec<ImageUpdate>>,
    history: AnnotationHistory,
    tool: String,
    stroke_width: f32,
    drawing: Vec<Point>,
    drag: Option<AnnotationDrag>,
    selected_annotation: Option<usize>,
    text_editing: bool,
    text_anchor: Option<Point>,
    ocr_generation: u64,
    ocr_task: Option<ocr::Pending>,
    ocr_result: Option<OcrResult>,
    ocr_tabs: ocr_text::TabStops,
    ocr_copy_pending: Option<u64>,
    ocr_provider: guyantools_native_screenshot_contract::OcrProvider,
}

impl Session {
    fn send(&self, channel: &'static str, payload: Value) {
        let _ = self.commands.send(Command {
            session_id: self.id.clone(),
            channel,
            payload,
        });
    }
    fn stage(&self, stage: &str, details: Value) {
        self.send(CHANNEL_STATE,json!({"stage":stage,"elapsedMs":self.started.elapsed().as_secs_f64()*1000.,"details":details}));
    }
    fn state(&self, state: &str) {
        self.send(CHANNEL_STATE, json!({"state":state}));
    }
    fn close_ocr(&mut self, w: &ScreenshotOverlay) {
        self.ocr_generation = self.ocr_generation.wrapping_add(1).max(1);
        self.ocr_task = None;
        w.set_ocr_running(false);
        w.set_ocr_visible(false);
        w.set_ocr_status("".into());
    }
    fn invalidate_ocr(&mut self, w: &ScreenshotOverlay) {
        self.close_ocr(w);
        self.ocr_result = None;
        self.ocr_tabs = Default::default();
        w.set_ocr_text("".into());
        w.set_ocr_lines(slint::ModelRc::new(slint::VecModel::default()));
    }
    fn show_ocr_result(w: &ScreenshotOverlay, result: &OcrResult) {
        w.set_ocr_status(if result.text.is_empty() {
            "未识别到文本".into()
        } else {
            format!("识别到 {} 行文字", result.lines.len()).into()
        });
        w.set_ocr_visible(true);
    }
    fn start_ocr(&mut self, w: &ScreenshotOverlay, events: &Events) {
        let (Some(pixels), Some(asset)) = (&self.cropped, &self.asset) else {
            return;
        };
        if self.outputting || self.ocr_task.is_some() {
            return;
        }
        if let Some(result) = self.ocr_result.as_ref().filter(|r| {
            r.asset_id == *asset && r.crop_revision == self.crop_revision && !r.text.is_empty()
        }) {
            Self::show_ocr_result(w, result);
            return;
        }
        self.ocr_generation = self.ocr_generation.wrapping_add(1).max(1);
        let generation = self.ocr_generation;
        let revision = self.crop_revision;
        let task = ocr::Pending::default();
        let started = Instant::now();
        // SharedPixelBuffer clones share the unannotated crop that T8 already
        // prepared. Never map or copy the entire display on an OCR click.
        let request = ocr::OcrRequest {
            session_id: self.id.clone(),
            asset_id: asset.clone(),
            crop_revision: revision,
            pixels: pixels.clone(),
            language: guyantools_native_screenshot_contract::OcrLanguage::Auto,
            quality: guyantools_native_screenshot_contract::OcrQuality::Balanced,
            provider: self.ocr_provider,
            cancelled: task.0.clone(),
        };
        let crop_ms = started.elapsed().as_secs_f64() * 1000.;
        let event_session_id = self.id.clone();
        let events = events.clone();
        self.ocr_task = Some(task);
        self.ocr_result = None;
        w.set_ocr_running(true);
        w.set_ocr_visible(true);
        w.set_ocr_status("正在识别文字".into());
        self.send(
            CHANNEL_OCR_STATE,
            json!({"state":"running","cropRevision":revision}),
        );
        self.stage("O0-ocr-request", json!({"cropRevision": revision}));
        self.stage(
            "O1-crop-ready",
            json!({"cropRevision": revision,"cropMs":crop_ms}),
        );
        let worker = std::thread::Builder::new()
            .name("screenshot-ocr".into())
            .spawn(move || {
                let mut result = ocr::recognize(request);
                if let Ok((_, metrics)) = &mut result {
                    metrics["cropMs"] = json!(crop_ms);
                    metrics["totalMs"] = json!(started.elapsed().as_secs_f64() * 1000.);
                }
                let _ = events.send(Event::OcrResult(event_session_id, generation, result));
            });
        if let Err(error) = worker {
            self.apply_ocr_result(
                w,
                generation,
                Err(format!("SCREENSHOT_OCR_UNAVAILABLE: {error}")),
            );
        }
    }
    fn apply_ocr_result(
        &mut self,
        w: &ScreenshotOverlay,
        generation: u64,
        result: Result<(OcrResult, Value), String>,
    ) {
        if generation != self.ocr_generation {
            return;
        }
        self.ocr_task = None;
        w.set_ocr_running(false);
        match result {
            Ok((result, metrics)) => {
                let lines = result
                    .lines
                    .iter()
                    .map(|line| OcrLineView {
                        x: line.rect.x as f32,
                        y: line.rect.y as f32,
                        width: line.rect.width as f32,
                        height: line.rect.height as f32,
                        text: line.text.clone().into(),
                        confidence: line.confidence,
                    })
                    .collect::<Vec<_>>();
                w.set_ocr_lines(slint::ModelRc::new(slint::VecModel::from(lines)));
                w.set_ocr_symbols(result.text.contains(['☐', '☑', '☒', '□', '■']));
                let (text, tabs) =
                    ocr_text::preview(&result.text, |cell| w.invoke_measure_ocr_text(cell.into()));
                self.ocr_tabs = tabs;
                w.set_ocr_text(text);
                Self::show_ocr_result(w, &result);
                self.ocr_result = Some(result);
                self.send(
                    CHANNEL_OCR_STATE,
                    json!({"state":"completed","metrics":metrics}),
                );
                self.stage("O8-ui-result-ready", metrics.clone());
                self.stage("O9-ocr-complete", json!({"success":true,"metrics":metrics}));
            }
            Err(error) => {
                w.set_ocr_text("".into());
                w.set_ocr_status(format!("OCR 失败: {error}").into());
                self.send(CHANNEL_OCR_STATE, json!({"state":"failed","error":error}));
                self.stage("O9-ocr-complete", json!({"success":false,"error":error}));
            }
        }
    }
    fn copy_ocr(&mut self, w: &ScreenshotOverlay, selection: Option<(i32, i32)>) {
        if !w.get_ocr_visible() || self.ocr_copy_pending.is_some() {
            return;
        }
        let Some(result) = self.ocr_result.as_ref() else {
            return;
        };
        let text = match selection {
            Some((anchor, cursor)) => self.ocr_tabs.selection(&result.text, anchor, cursor),
            None => Some(result.text.as_str()).filter(|s| !s.is_empty()),
        };
        let Some(text) = text else { return };
        self.ocr_copy_pending = Some(self.ocr_generation);
        self.send(CLIPBOARD_WRITE, json!({"text":text}));
        w.set_ocr_status("正在复制识别文本".into());
    }
    fn picking_color(&self) -> bool {
        self.crop.is_none()
            && self.selection.rect.is_none()
            && matches!(self.selection.drag, SelectionDrag::None)
    }
    fn toggle_picker_format(&mut self, w: &ScreenshotOverlay) {
        if self.picking_color() && w.get_picker_visible() {
            self.color_picker.change_format(w);
        }
    }
    fn copy_picker_value(&mut self, w: &ScreenshotOverlay) {
        if self.picking_color() && w.get_picker_visible() {
            if let Some(text) = self.color_picker.begin_copy() {
                // The native host's existing clipboard route enforces system.clipboard.
                self.send(CLIPBOARD_WRITE, json!({"text":text}));
            }
        }
    }
    fn picker_pointer_left(&mut self, w: &ScreenshotOverlay) {
        self.color_picker.pointer_left(w);
    }
    fn scale(&self) -> (f64, f64) {
        let rect = self.selection.rect.unwrap();
        let crop = self.crop.unwrap();
        (
            crop.width as f64 / rect.width,
            crop.height as f64 / rect.height,
        )
    }
    fn image_point(&self, point: Point) -> Option<Point> {
        let rect = self.selection.rect?;
        if point.x < rect.x
            || point.y < rect.y
            || point.x > rect.x + rect.width
            || point.y > rect.y + rect.height
        {
            return None;
        }
        Some(self.image_point_clamped(point))
    }
    fn image_point_clamped(&self, point: Point) -> Point {
        let rect = self.selection.rect.unwrap();
        let (sx, sy) = self.scale();
        let crop = self.crop.unwrap();
        Point {
            x: ((point.x - rect.x) * sx).clamp(0., crop.width as f64),
            y: ((point.y - rect.y) * sy).clamp(0., crop.height as f64),
        }
    }
    fn set_inline_text_position(&self, w: &ScreenshotOverlay, point: Point) {
        let width = 320.0;
        let height = 32.0;
        let margin = 4.0;
        w.set_annotation_input_x(point.x.clamp(
            margin,
            (self.background.logical_bounds.width - width - margin).max(margin),
        ) as f32);
        w.set_annotation_input_y(point.y.clamp(
            margin,
            (self.background.logical_bounds.height - height - margin).max(margin),
        ) as f32);
    }
    fn queue_crop(&mut self, w: &ScreenshotOverlay, rect: SelectionRect) -> Option<Crop> {
        let crop = Crop::from_local(rect.to_contract(), &self.background)?;
        if self.crop == Some(crop) {
            return Some(crop);
        }
        self.crop_revision = self.crop_revision.wrapping_add(1).max(1);
        self.crop = Some(crop);
        self.invalidate_ocr(w);
        self.cropped = None;
        self.asset = None;
        w.set_crop_ready(false);
        w.set_asset_ready(false);
        w.set_status("正在更新截图区域...".into());
        let _ = self.worker.send(Job::Crop(self.crop_revision, crop));
        self.send_preview(self.history.annotations().to_vec());
        Some(crop)
    }
    fn send_capture(&self, crop: Crop) {
        self.send(
            CHANNEL_CAPTURE,
            json!({
                "displayId": self.background.display_id,
                "pixelRegion": crop,
                "cropRevision": self.crop_revision,
            }),
        );
    }
    fn remap_annotations_to_crop(&mut self, previous: Crop, next: Crop) {
        if previous == next || self.history.annotations().is_empty() {
            return;
        }
        let scale_x = next.width as f64 / previous.width.max(1) as f64;
        let scale_y = next.height as f64 / previous.height.max(1) as f64;
        let annotations = self
            .history
            .annotations()
            .iter()
            .cloned()
            .map(|mut annotation| {
                annotation.points = annotation
                    .points
                    .into_iter()
                    .map(|point| Point {
                        x: (point.x * scale_x).clamp(0., next.width as f64),
                        y: (point.y * scale_y).clamp(0., next.height as f64),
                    })
                    .collect();
                annotation.stroke_width *= scale_x as f32;
                if let Some(font_size) = annotation.font_size.as_mut() {
                    *font_size *= scale_x as f32;
                }
                annotation
            })
            .collect();
        self.history.replace(annotations);
    }
    fn update_selection_drag(&mut self, w: &ScreenshotOverlay, point: Point) {
        let bounds = self.background.logical_bounds;
        let width = bounds.width;
        let height = bounds.height;
        let point = Point {
            x: point.x.clamp(0., width),
            y: point.y.clamp(0., height),
        };
        let drag = self.selection.drag;
        let Some(previous) = self.selection.rect else {
            return;
        };
        let next = match drag {
            SelectionDrag::Move { offset_x, offset_y } => clamp_selection(
                SelectionRect {
                    x: point.x - offset_x,
                    y: point.y - offset_y,
                    ..previous
                },
                width,
                height,
            ),
            SelectionDrag::Resize { .. } => {
                update_resize(drag, point, width, height).unwrap_or(previous)
            }
            SelectionDrag::None | SelectionDrag::New { .. } => return,
        };
        if next == previous {
            return;
        }
        self.selection.rect = Some(next);
        set_selection(w, next);
        position_editor_controls(w, next, width, height);
        if let Some(crop) = self.queue_crop(w, next) {
            self.crop_dirty = true;
            // The crop worker owns the raw frame, so moving the selection only
            // queues a bounded view and never copies the full display again.
            let _ = crop;
        }
    }
    fn press(&mut self, w: &ScreenshotOverlay, point: Point) {
        if self.crop.is_some() {
            if self.tool == "select" {
                // Prefer a drawn annotation when the click is inside one. Empty
                // image space and the selection border are reserved for moving
                // or resizing the screenshot region itself.
                if let Some(local) = self.image_point(point) {
                    let annotations = self.history.annotations();
                    self.drag = hit_test_annotation(annotations, local, 8.).and_then(|index| {
                        annotation_drag_mode(index, local, &annotations[index], 10.)
                    });
                    if let Some(drag) = &self.drag {
                        self.selection.drag = SelectionDrag::None;
                        let index = match drag {
                            AnnotationDrag::Move { index, .. }
                            | AnnotationDrag::Resize { index, .. } => *index,
                        };
                        self.selected_annotation = Some(index);
                        let (sx, sy) = self.scale();
                        set_selected_bounds(w, &annotations[index].points, sx, sy);
                        w.set_selected_stroke_width(annotations[index].stroke_width / sx as f32);
                        return;
                    }
                }
                let Some(rect) = self.selection.rect else {
                    return;
                };
                let selection_drag = selection_drag_mode(point, rect);
                if !matches!(selection_drag, SelectionDrag::New { .. }) {
                    self.selection.drag = selection_drag;
                    self.selection_drag_initial_crop = self.crop;
                    self.crop_dirty = false;
                    self.drag = None;
                    self.drawing.clear();
                    self.selected_annotation = None;
                    w.set_has_selected_annotation(false);
                    w.set_status("拖动选区，边缘可调整大小".into());
                }
            } else {
                // Only an existing drag may clamp to the edge. Starting outside
                // the crop must not turn a toolbar click into a one-point annotation.
                let Some(local) = self.image_point(point) else {
                    return;
                };
                self.selected_annotation = None;
                self.drag = None;
                self.selection.drag = SelectionDrag::None;
                if self.tool == "text" {
                    self.text_editing = true;
                    self.text_anchor = Some(local);
                    w.set_annotation_text("".into());
                    self.set_inline_text_position(w, point);
                    w.set_text_input_visible(true);
                    w.set_status("输入文本，按 Enter 确认".into());
                    w.invoke_focus_text_input();
                    return;
                }
                self.drawing = vec![local];
                self.preview_drawing(w);
            }
            return;
        }
        self.color_picker.pointer_left(w);
        self.selection.drag = self
            .selection
            .rect
            .map(|r| selection_drag_mode(point, r))
            .unwrap_or(SelectionDrag::New { start: point });
        if matches!(self.selection.drag, SelectionDrag::New { .. }) {
            self.selection.rect = None;
            w.set_has_selection(false);
        }
        w.set_status("拖动选择区域，边缘可调整大小".into());
    }
    fn moved_annotation(&self, index: usize, start: Point, current: Point) -> Vec<Point> {
        let crop = self.crop.unwrap();
        self.history.annotations()[index]
            .points
            .iter()
            .map(|p| Point {
                x: (p.x + current.x - start.x).clamp(0., crop.width as f64),
                y: (p.y + current.y - start.y).clamp(0., crop.height as f64),
            })
            .collect()
    }
    fn build_annotation(
        &self,
        w: &ScreenshotOverlay,
        tool: AnnotationTool,
        points: Vec<Point>,
        id: String,
    ) -> Annotation {
        let number = self
            .history
            .annotations()
            .iter()
            .filter(|item| item.tool == AnnotationTool::Number)
            .count()
            + 1;
        let sx = self.scale().0 as f32;
        Annotation {
            id,
            tool,
            points,
            color: if tool == AnnotationTool::Highlight {
                "#ffff00"
            } else {
                "#ff3b30"
            }
            .into(),
            stroke_width: self.stroke_width * sx,
            text: match tool {
                AnnotationTool::Text => Some(w.get_annotation_text().to_string()),
                AnnotationTool::Number => Some(number.to_string()),
                _ => None,
            },
            font_size: Some(18. * sx),
            opacity: Some(if tool == AnnotationTool::Highlight {
                0.35
            } else {
                1.
            }),
        }
    }
    fn send_preview(&self, annotations: Vec<Annotation>) {
        let _ = self
            .worker
            .send(Job::Preview(self.preview_epoch, annotations));
    }
    fn drawing_points(&self, tool: AnnotationTool) -> Vec<Point> {
        match tool {
            AnnotationTool::Pen => self.drawing.clone(),
            AnnotationTool::Text | AnnotationTool::Number => {
                self.drawing.first().copied().into_iter().collect()
            }
            AnnotationTool::Rect
            | AnnotationTool::Ellipse
            | AnnotationTool::Arrow
            | AnnotationTool::Line
            | AnnotationTool::Mosaic
            | AnnotationTool::Highlight => {
                let Some(first) = self.drawing.first().copied() else {
                    return Vec::new();
                };
                let last = self.drawing.last().copied().unwrap_or(first);
                vec![first, last]
            }
        }
    }
    fn preview_drawing(&mut self, w: &ScreenshotOverlay) {
        let Some(tool) = parse_annotation_tool(&self.tool) else {
            return;
        };
        if self.drawing.is_empty() {
            return;
        }
        self.selected_annotation = None;
        let mut annotations = self.history.annotations().to_vec();
        annotations.push(self.build_annotation(
            w,
            tool,
            self.drawing_points(tool),
            "annotation-preview".into(),
        ));
        w.set_has_selected_annotation(false);
        w.set_annotation_count(annotations.len() as i32);
        self.send_preview(annotations);
    }
    fn preview_text(&self, w: &ScreenshotOverlay) {
        let Some(anchor) = self.text_anchor else {
            return;
        };
        let text = w.get_annotation_text().to_string();
        if text.is_empty() {
            self.send_preview(self.history.annotations().to_vec());
            return;
        }
        let Some(tool) = parse_annotation_tool("text") else {
            return;
        };
        let mut annotations = self.history.annotations().to_vec();
        let mut preview = self.build_annotation(w, tool, vec![anchor], "annotation-preview".into());
        preview.text = Some(text);
        annotations.push(preview);
        self.send_preview(annotations);
    }
    fn commit_text(&mut self, w: &ScreenshotOverlay) {
        if !self.text_editing {
            return;
        }
        let anchor = self.text_anchor.take();
        let text = w.get_annotation_text().to_string();
        self.text_editing = false;
        w.set_text_input_visible(false);
        if let Some(anchor) = anchor.filter(|_| !text.is_empty()) {
            let mut annotations = self.history.annotations().to_vec();
            let mut annotation = self.build_annotation(
                w,
                AnnotationTool::Text,
                vec![anchor],
                format!("annotation-{}", uuid_v4()),
            );
            annotation.text = Some(text);
            annotations.push(annotation);
            self.history.replace(annotations);
        }
        self.preview(w);
    }
    fn cancel_text(&mut self, w: &ScreenshotOverlay) {
        if !self.text_editing {
            return;
        }
        self.text_editing = false;
        self.text_anchor = None;
        w.set_text_input_visible(false);
        w.set_annotation_text("".into());
        self.preview(w);
    }
    fn preview_moved_annotation(&mut self, index: usize, points: Vec<Point>) {
        let mut annotations = self.history.annotations().to_vec();
        if let Some(annotation) = annotations.get_mut(index) {
            annotation.points = points;
        }
        self.send_preview(annotations);
    }
    fn moved(&mut self, w: &ScreenshotOverlay, point: Point) {
        if self.picking_color() {
            self.color_picker.moved(w, &self.background, point);
            return;
        }
        if self.crop.is_some() {
            if self.tool == "select" && !matches!(self.selection.drag, SelectionDrag::None) {
                self.update_selection_drag(w, point);
                return;
            }
            if self.text_editing {
                return;
            }
            let local = if self.drag.is_some() || !self.drawing.is_empty() {
                Some(self.image_point_clamped(point))
            } else {
                self.image_point(point)
            };
            let Some(local) = local else {
                return;
            };
            if let Some(drag) = self.drag.clone() {
                let (index, points) = match drag {
                    AnnotationDrag::Move { index, start } => {
                        (index, self.moved_annotation(index, start, local))
                    }
                    AnnotationDrag::Resize {
                        index,
                        initial,
                        initial_points,
                        left,
                        right,
                        top,
                        bottom,
                        ..
                    } => (
                        index,
                        resized_annotation_points(
                            &initial_points,
                            initial,
                            local,
                            left,
                            right,
                            top,
                            bottom,
                            self.crop.unwrap(),
                        ),
                    ),
                };
                let (sx, sy) = self.scale();
                set_selected_bounds(w, &points, sx, sy);
                self.preview_moved_annotation(index, points);
            } else if !self.drawing.is_empty() && self.drawing.len() < 9999 {
                self.drawing.push(local);
                self.preview_drawing(w);
            }
            return;
        }
        let bounds = self.background.logical_bounds;
        let (width, height) = (bounds.width, bounds.height);
        let point = Point {
            x: point.x.clamp(0., width),
            y: point.y.clamp(0., height),
        };
        let drag = self.selection.drag;
        self.selection.rect = match drag {
            SelectionDrag::New { start } => normalize_rect(start, point),
            SelectionDrag::Move { offset_x, offset_y } => self.selection.rect.map(|r| {
                clamp_selection(
                    SelectionRect {
                        x: point.x - offset_x,
                        y: point.y - offset_y,
                        ..r
                    },
                    width,
                    height,
                )
            }),
            SelectionDrag::Resize { .. } => update_resize(drag, point, width, height),
            SelectionDrag::None => return,
        };
        if let Some(rect) = self.selection.rect {
            set_selection(w, rect);
        } else {
            w.set_has_selection(false);
        }
    }
    fn release(&mut self, w: &ScreenshotOverlay, point: Point) {
        if self.crop.is_some() {
            if self.tool == "select" && !matches!(self.selection.drag, SelectionDrag::None) {
                self.moved(w, point);
                self.selection.drag = SelectionDrag::None;
                if self.crop_dirty {
                    if let (Some(previous), Some(next)) =
                        (self.selection_drag_initial_crop.take(), self.crop)
                    {
                        self.remap_annotations_to_crop(previous, next);
                    }
                    self.crop_dirty = false;
                    self.preview(w);
                    if let Some(crop) = self.crop {
                        self.send_capture(crop);
                    }
                    w.set_status("正在准备截图资产...".into());
                } else {
                    self.selection_drag_initial_crop = None;
                }
                return;
            }
            if self.text_editing {
                return;
            }
            if self.drag.is_none() && self.drawing.is_empty() {
                return;
            }
            let local = self.image_point_clamped(point);
            if let Some(drag) = self.drag.take() {
                let (index, points) = match drag {
                    AnnotationDrag::Move { index, start } => {
                        if (local.x - start.x).abs() <= 0.5 && (local.y - start.y).abs() <= 0.5 {
                            return;
                        }
                        (index, self.moved_annotation(index, start, local))
                    }
                    AnnotationDrag::Resize {
                        index,
                        initial,
                        initial_points,
                        left,
                        right,
                        top,
                        bottom,
                        ..
                    } => (
                        index,
                        resized_annotation_points(
                            &initial_points,
                            initial,
                            local,
                            left,
                            right,
                            top,
                            bottom,
                            self.crop.unwrap(),
                        ),
                    ),
                };
                let mut annotations = self.history.annotations().to_vec();
                annotations[index].points = points.clone();
                self.history.replace(annotations);
                self.preview(w);
                let (sx, sy) = self.scale();
                set_selected_bounds(w, &points, sx, sy);
            } else if !self.drawing.is_empty() {
                self.drawing.push(local);
                let Some(tool) = parse_annotation_tool(&self.tool) else {
                    self.drawing.clear();
                    return;
                };
                let mut annotations = self.history.annotations().to_vec();
                let points = self.drawing_points(tool);
                self.drawing.clear();
                annotations.push(self.build_annotation(
                    w,
                    tool,
                    points,
                    format!("annotation-{}", uuid_v4()),
                ));
                self.history.replace(annotations);
                self.preview(w);
            }
            return;
        }
        if matches!(self.selection.drag, SelectionDrag::None) {
            return;
        }
        self.moved(w, point);
        self.selection.drag = SelectionDrag::None;
        let Some((rect, crop)) = self.selection.rect.and_then(|rect| {
            Crop::from_local(rect.to_contract(), &self.background).map(|crop| (rect, crop))
        }) else {
            self.selection.rect = None;
            w.set_has_selection(false);
            self.color_picker.moved(w, &self.background, point);
            return;
        };
        self.color_picker.clear(w);
        self.stage(
            "T7-selection-released",
            json!({"width":crop.width,"height":crop.height}),
        );
        self.crop_revision = self.crop_revision.wrapping_add(1).max(1);
        self.crop = Some(crop);
        self.crop_dirty = false;
        position_editor_controls(
            w,
            rect,
            self.background.logical_bounds.width,
            self.background.logical_bounds.height,
        );
        w.set_editing(true);
        w.set_status("正在准备截图资产...".into());
        self.state("editing");
        // The crop is queued even if the worker hasn't finished converting the display.
        let _ = self.worker.send(Job::Crop(self.crop_revision, crop));
        self.send_capture(crop);
    }
    fn cancel_pointer(&mut self, w: &ScreenshotOverlay) {
        if self.crop.is_none() && !matches!(self.selection.drag, SelectionDrag::None) {
            self.selection.rect = None;
            w.set_has_selection(false);
        }
        self.selection.drag = SelectionDrag::None;
        self.selection_drag_initial_crop = None;
        self.crop_dirty = false;
        self.drag = None;
        self.drawing.clear();
        if self.text_editing {
            self.cancel_text(w);
            return;
        }
        if self.crop.is_some() {
            self.preview(w);
        }
    }
    fn preview(&mut self, w: &ScreenshotOverlay) {
        // One FIFO worker delivers ordered frames. Invalidate its outstanding
        // previews on commit/cancel/tool changes, not on every move: a fast mouse
        // would otherwise discard every completed frame until button-up.
        self.preview_epoch += 1;
        self.drag = None;
        self.drawing.clear();
        w.set_has_selected_annotation(false);
        w.set_annotation_count(self.history.annotations().len() as i32);
        w.set_can_undo(self.history.can_undo());
        w.set_can_redo(self.history.can_redo());
        self.send_preview(self.history.annotations().to_vec());
    }
    fn sync_ready(&self, w: &ScreenshotOverlay) {
        let ready = self.asset.is_some() && self.cropped.is_some() && !self.outputting;
        w.set_asset_ready(ready);
        if ready {
            w.set_status("可编辑或输出".into());
        }
    }
    fn output(&mut self, w: &ScreenshotOverlay, kind: Option<String>) {
        let Some(asset) = self.asset.clone() else {
            return;
        };
        if self.cropped.is_none() || self.outputting {
            return;
        }
        if kind.as_deref() == Some("file") {
            return;
        }
        let pin_id = if kind.as_deref() == Some("pin") {
            let Some(crop) = self.crop else {
                return;
            };
            match self.pins.create_next_region(
                &self.background,
                crop,
                self.history.annotations().to_vec(),
            ) {
                Ok(id) => Some(id),
                Err(error) => {
                    w.set_output_failed(true);
                    w.set_status(format!("输出失败: {error}").into());
                    return;
                }
            }
        } else {
            None
        };
        self.outputting = true;
        w.set_output_failed(false);
        self.invalidate_ocr(w);
        w.set_asset_ready(false);
        self.last_output = kind.clone();
        self.state("outputting");
        if kind.as_deref() == Some("record") {
            self.send(CHANNEL_RECORD, json!({ "assetId": asset }));
            return;
        }
        self.send(
            if kind.is_some() {
                CHANNEL_OUTPUT
            } else {
                CHANNEL_COMPLETE
            },
            json!({
                "assetId": asset,
                "kind": kind,
                "pinId": pin_id,
                "annotations": self.history.annotations(),
            }),
        );
    }
    fn image(&mut self, w: &ScreenshotOverlay, update: ImageUpdate) {
        match update {
            ImageUpdate::Background(pixels, conversion_ms) => {
                if self.picking_color() {
                    self.color_picker.frame_ready(w, &self.background, &pixels);
                }
                w.set_background_image(slint::Image::from_rgba8(pixels));
                w.set_background_ready(true);
                self.stage("background-ready", json!({"conversionMs":conversion_ms}));
            }
            ImageUpdate::Cropped(revision, crop, pixels)
                if revision == self.crop_revision && self.crop == Some(crop) =>
            {
                self.cropped = Some(pixels.clone());
                w.set_ocr_image_width(crop.width as f32);
                w.set_ocr_image_height(crop.height as f32);
                w.set_captured_image(slint::Image::from_rgba8(pixels));
                w.set_crop_ready(true);
                self.sync_ready(w);
                self.stage("T8-local-editor-ready", json!({}));
            }
            ImageUpdate::Cropped(..) => {}
            ImageUpdate::Preview(epoch, pixels) if self.preview_epoch == epoch => {
                w.set_captured_image(slint::Image::from_rgba8(pixels))
            }
            ImageUpdate::Preview(..) => {}
            ImageUpdate::FrostedBackdrop(..) => {}
            ImageUpdate::SavePreview(..) => {}
        }
    }
    fn reply(
        &mut self,
        w: &ScreenshotOverlay,
        channel: &str,
        result: Result<Value, String>,
    ) -> Result<(), String> {
        match channel {
            CLIPBOARD_WRITE => {
                if let Some(generation) = self.ocr_copy_pending.take() {
                    if generation != self.ocr_generation {
                        return Ok(());
                    }
                    w.set_ocr_status(
                        if result.is_ok() {
                            "已复制识别文本"
                        } else {
                            "复制识别文本失败"
                        }
                        .into(),
                    );
                } else {
                    self.color_picker.finish_copy(w, result.is_ok());
                }
            }
            CHANNEL_CAPTURE => {
                let asset: AssetRef = serde_json::from_value(result?).map_err(|e| e.to_string())?;
                asset.validate().map_err(|e| e.to_string())?;
                if asset.display_id != self.background.display_id
                    || self.crop.map(|c| (c.width, c.height)) != Some((asset.width, asset.height))
                    || asset
                        .crop_revision
                        .is_some_and(|revision| revision != self.crop_revision)
                {
                    return Err("SCREENSHOT_ASSET_INVALID".into());
                }
                self.asset = Some(asset.asset_id);
                self.sync_ready(w);
                self.stage("T9-asset-ready", json!({}));
            }
            CHANNEL_OUTPUT | CHANNEL_COMPLETE | CHANNEL_RECORD => {
                self.outputting = false;
                self.state("editing");
                self.sync_ready(w);
                w.set_output_failed(result.is_err());
                let status = match result {
                    Err(_) if channel == CHANNEL_RECORD => "无法打开录屏窗口，请重试".to_string(),
                    Ok(v) if v["accepted"] == false => "已取消输出".to_string(),
                    Ok(_) => "已执行输出".to_string(),
                    Err(error) => format!("输出失败: {error}"),
                };
                w.set_status(status.into());
            }
            _ => {}
        }
        Ok(())
    }
}

struct Overlay {
    current: RefCell<Option<Session>>,
    #[cfg(windows)]
    recorder: RefCell<Option<Rc<recording::Controller>>>,
    save_state: RefCell<Option<SaveState>>,
    save_ui: Option<ScreenshotSaveWindow>,
    commands: Commands,
    events: Events,
    first_frame: Rc<RefCell<Option<String>>>,
    has_notifier: bool,
    pins: Rc<PinManager>,
}
impl Overlay {
    fn close(&self, w: &ScreenshotOverlay, notify: bool, error: Option<String>) {
        if let Some(save) = self.save_ui.as_ref() {
            let _ = save.hide();
            save.set_animate_appearance(false);
            save.set_path_dialog_open(false);
            save.set_preview_image(slint::Image::default());
            save.set_blurred_backdrop(slint::Image::default());
            save.set_saving(false);
            save.set_choosing_directory(false);
        }
        self.save_state.take();
        let Some(session) = self.current.take() else {
            return;
        };
        self.first_frame.take();
        let hidden = w.hide().is_ok();
        w.set_animate_appearance(false);
        w.set_active(false);
        w.set_picker_visible(false);
        w.set_picker_image(slint::Image::default());
        w.invoke_set_picker_feedback("".into());
        w.set_has_selection(false);
        w.set_selection_x(0.);
        w.set_selection_y(0.);
        w.set_selection_width(0.);
        w.set_selection_height(0.);
        w.set_editing(false);
        w.set_asset_ready(false);
        w.set_has_selected_annotation(false);
        w.set_annotation_count(0);
        w.set_can_undo(false);
        w.set_can_redo(false);
        w.set_output_failed(false);
        w.set_ocr_running(false);
        w.set_ocr_visible(false);
        w.set_ocr_status("".into());
        w.set_ocr_text("".into());
        w.set_ocr_lines(slint::ModelRc::new(slint::VecModel::default()));
        w.set_selected_stroke_width(3.0);
        w.set_stroke_control_x(16.0);
        w.set_stroke_control_y(16.0);
        w.set_toolbar_x(16.0);
        w.set_toolbar_y(16.0);
        w.set_annotation_input_x(16.0);
        w.set_annotation_input_y(16.0);
        w.set_text_input_visible(false);
        w.set_tool_stroke_control_x(16.0);
        w.set_tool_stroke_control_y(16.0);
        w.set_background_ready(false);
        w.set_crop_ready(false);
        w.set_background_image(slint::Image::default());
        w.set_blurred_screen(slint::Image::default());
        w.set_captured_image(slint::Image::default());
        w.set_annotation_text("".into());
        w.set_tool_stroke_width(3.0);
        w.set_active_tool("select".into());
        w.set_status("".into());
        if notify {
            session.send(CHANNEL_CANCEL, json!({"error":error}));
        }
        if !hidden {
            let _ = slint::quit_event_loop();
        }
    }
    fn control(&self, w: &ScreenshotOverlay, action: Control) -> Result<Value, String> {
        match action {
            #[cfg(windows)]
            Control::RecordStop(stop) => {
                let matches = self
                    .recorder
                    .borrow()
                    .as_ref()
                    .is_some_and(|c| c.id() == stop.recording_id);
                if matches {
                    if let Some(reason) = stop.reason {
                        if let Some(c) = self.recorder.borrow().as_ref() {
                            c.interrupt(reason);
                        }
                    } else {
                        self.recorder.take();
                    }
                }
                Ok(json!({ "accepted": matches }))
            }
            Control::Prepare => {
                if w.window().is_visible() || self.current.borrow().is_some() {
                    return Err("SCREENSHOT_SESSION_BUSY".into());
                }
                return Ok(json!({"accepted": true}));
            }
            Control::Dismiss(id) => {
                if self.is_current(&id) {
                    self.close(w, false, None);
                }
                return Ok(json!({"accepted": true}));
            }
            Control::Pin(payload) => {
                let action = payload.get("action").and_then(Value::as_str).unwrap_or("");
                match action {
                    "restore-last" => {
                        return Ok(json!({"accepted": true, "pinId": self.pins.restore_last()}));
                    }
                    "materialize" => {
                        let pin_id = payload
                            .get("pinId")
                            .and_then(Value::as_u64)
                            .ok_or("SCREENSHOT_PIN_ID_INVALID")?;
                        let format = payload
                            .get("format")
                            .and_then(Value::as_str)
                            .unwrap_or("png");
                        let image_base64 = self.pins.materialize(pin_id, format)?;
                        return Ok(json!({ "accepted": true, "imageBase64": image_base64 }));
                    }
                    "restore" | "close" | "destroy" => {
                        let pin_id = payload
                            .get("pinId")
                            .and_then(Value::as_u64)
                            .ok_or("SCREENSHOT_PIN_ID_INVALID")?;
                        let accepted = match action {
                            "restore" => self.pins.restore(pin_id),
                            "close" => self.pins.close(pin_id),
                            _ => self.pins.destroy(pin_id),
                        };
                        return Ok(json!({"accepted": accepted, "pinId": pin_id}));
                    }
                    _ => return Err("SCREENSHOT_PIN_ACTION_INVALID".into()),
                }
            }
            Control::Materialize(payload) => self.materialize(&payload),
            Control::Ocr(payload) => {
                let session_id = payload
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .ok_or("SCREENSHOT_SESSION_INVALID")?;
                if !self.is_current(session_id) {
                    return Err("SCREENSHOT_SESSION_INVALID".into());
                }
                let mut current = self.current.borrow_mut();
                let session = current.as_mut().ok_or("SCREENSHOT_SESSION_INVALID")?;
                session.start_ocr(w, &self.events);
                Ok(json!({"accepted": true, "cropRevision": session.crop_revision}))
            }
            Control::Open(bootstrap) => {
                let started = Instant::now();
                if self.current.borrow().is_some() {
                    return Err("SCREENSHOT_SESSION_BUSY".into());
                }
                let id = bootstrap.session_id;
                #[cfg(test)]
                let captured = match bootstrap.test_background {
                    Some(background) => capture::CapturedFrame::synthetic(background),
                    None => capture::capture(&bootstrap.display, &id)?,
                };
                #[cfg(not(test))]
                let captured = capture::capture(&bootstrap.display, &id)?;
                let bg = captured.background.clone();
                let events = self.events.clone();
                let worker_id = id.clone();
                let worker = pixels::start(bg.clone(), move |result| {
                    let _ = events.send(Event::Image(worker_id.clone(), result));
                })?;
                if w.get_acrylic() {
                    let _ = worker.send(Job::FrostedBackdrop);
                }
                // The physical capture bounds are the sole authority for the
                // client rect; a fixed Slint size can apply DPI/frame constraints twice.
                w.window()
                    .set_position(slint::PhysicalPosition::new(bg.origin_x, bg.origin_y));
                w.window()
                    .set_size(slint::PhysicalSize::new(bg.width, bg.height));
                w.set_status("拖动选择截图区域".into());
                let configured_ocr_provider = bootstrap
                    .ocr_provider
                    .unwrap_or_else(ocr::configured_provider);
                self.current.replace(Some(Session {
                    id: id.clone(),
                    started,
                    background: bg,
                    _capture_owner: captured.owner,
                    save_options: bootstrap.save_options,
                    commands: self.commands.clone(),
                    pins: Rc::clone(&self.pins),
                    worker,
                    selection: SelectionState::default(),
                    color_picker: ColorPicker::default(),
                    crop: None,
                    crop_revision: 0,
                    crop_dirty: false,
                    selection_drag_initial_crop: None,
                    asset: None,
                    cropped: None,
                    outputting: false,
                    last_output: None,
                    history: AnnotationHistory::default(),
                    preview_epoch: 0,
                    tool: "select".into(),
                    stroke_width: 3.0,
                    drawing: Vec::new(),
                    drag: None,
                    selected_annotation: None,
                    text_editing: false,
                    text_anchor: None,
                    ocr_generation: 0,
                    ocr_task: None,
                    ocr_result: None,
                    ocr_tabs: Default::default(),
                    ocr_copy_pending: None,
                    ocr_provider: configured_ocr_provider,
                    deferred: Some(Vec::new()),
                }));
                self.first_frame.replace(Some(id.clone()));
                w.set_active(true);
                w.set_tool_stroke_width(3.0);
                if let Err(err) = w.show() {
                    self.close(w, false, None);
                    return Err(err.to_string());
                }
                w.invoke_focus_overlay();
                if let Some(session) = self.current.borrow().as_ref() {
                    session.stage("T5-native-overlay-ready", json!({}));
                    session.stage(
                        "T6-selection-ready",
                        json!({"renderNotifier":self.has_notifier}),
                    );
                }
                // Some software backends do not implement rendering notifications. The fallback
                // is session-bound, one-shot, and never gates input or runs while idle.
                let events = self.events.clone();
                let first = self.first_frame.clone();
                let timeout = if self.has_notifier { 64 } else { 16 };
                slint::Timer::single_shot(std::time::Duration::from_millis(timeout), move || {
                    if first.borrow().as_deref() == Some(&id) {
                        first.take();
                        let _ = events.send(Event::MaskDrawn(id, false));
                    }
                });
                return Ok(json!({"accepted": true}));
            }
        }
    }
    fn materialize(&self, payload: &Value) -> Result<Value, String> {
        let session_id = payload
            .get("sessionId")
            .and_then(Value::as_str)
            .ok_or("SCREENSHOT_SESSION_INVALID")?;
        let asset_id = payload
            .get("assetId")
            .and_then(Value::as_str)
            .ok_or("SCREENSHOT_ASSET_INVALID")?;
        let current = self.current.borrow();
        let session = current
            .as_ref()
            .filter(|session| session.id == session_id)
            .ok_or("SCREENSHOT_SESSION_INVALID")?;
        if session.asset.as_deref() != Some(asset_id) || session.cropped.is_none() {
            return Err("SCREENSHOT_ASSET_INVALID".into());
        }
        let crop = session.crop.ok_or("SCREENSHOT_ASSET_INVALID")?;
        let annotations: Vec<Annotation> = serde_json::from_value(
            payload
                .get("annotations")
                .cloned()
                .unwrap_or_else(|| json!([])),
        )
        .map_err(|error| error.to_string())?;
        if annotations.len() > 500 {
            return Err("SCREENSHOT_BOUNDS_INVALID".into());
        }
        let mut pixels = session.background.crop_pixels(crop)?;
        if !annotations.is_empty() {
            let width = pixels.width();
            let height = pixels.height();
            render_annotations_on_rgba(pixels.make_mut_bytes(), width, height, &annotations)?;
        }
        let format = payload
            .get("fileFormat")
            .and_then(Value::as_str)
            .unwrap_or("png");
        let width = payload
            .get("outputWidth")
            .and_then(Value::as_u64)
            .map(|value| value as u32);
        let height = payload
            .get("outputHeight")
            .and_then(Value::as_u64)
            .map(|value| value as u32);
        let image_base64 = output::encode_base64(&pixels, format, width, height)?;
        Ok(json!({
            "imageBase64": image_base64,
            "width": width.unwrap_or(pixels.width()),
            "height": height.unwrap_or(pixels.height()),
            "format": format,
        }))
    }
    fn is_current(&self, id: &str) -> bool {
        self.current.borrow().as_ref().is_some_and(|s| s.id == id)
    }
    #[cfg(windows)]
    async fn open_recording(
        &self,
        w: &ScreenshotOverlay,
        grant: guyantools_native_screenshot_contract::RecordingOpen,
    ) -> Result<Value, String> {
        if self.recorder.borrow().is_some() {
            return Err("SCREEN_RECORDING_BUSY".into());
        }
        let recorder = {
            let current = self.current.borrow();
            let session = current.as_ref().ok_or("SCREENSHOT_SESSION_INVALID")?;
            recording::Controller::open(grant, session, w)?
        };
        // A Slint show request can complete before Winit creates the HWND.
        // Preserve the editor until the native toolbar can be positioned.
        recorder.ready().await?;
        if !self
            .current
            .borrow()
            .as_ref()
            .is_some_and(|s| recorder.matches(s))
        {
            return Err("SCREENSHOT_SESSION_INVALID".into());
        }
        self.recorder.replace(Some(recorder));
        self.close(w, false, None);
        Ok(json!({ "accepted": true }))
    }

    fn event(&self, w: &ScreenshotOverlay, event: Event) {
        let result = match event {
            Event::Theme(appearance) => {
                let reduced = appearance.motion_preference.reduced();
                let dark = appearance.mode == "dark";
                let liquid_glass = appearance.surface_mode == "liquid-glass";
                let acrylic = liquid_glass || appearance.surface_mode == "acrylic";
                #[cfg(windows)]
                if let Some(c) = self.recorder.borrow().as_ref() {
                    c.appearance(dark, liquid_glass, reduced);
                }
                self.pins.set_appearance(pin_menu::PinAppearance {
                    dark,
                    acrylic,
                    liquid_glass,
                    reduced_motion: reduced,
                });
                w.set_animate_appearance(w.window().is_visible() && !reduced);
                let theme = w.global::<UiTheme>();
                theme.set_liquid_glass(liquid_glass);
                theme.set_reduced_motion(reduced);
                theme.set_dark(dark);
                let changed = w.get_acrylic() != acrylic;
                w.set_acrylic(acrylic);
                if changed && acrylic && w.get_blurred_screen().size().width == 0 {
                    if let Some(session) = self.current.borrow().as_ref() {
                        let _ = session.worker.send(Job::FrostedBackdrop);
                    }
                }
                if let Some(save) = self.save_ui.as_ref() {
                    let visible = save.window().is_visible();
                    save.set_animate_appearance(visible && !reduced);
                    let theme = save.global::<UiTheme>();
                    theme.set_liquid_glass(liquid_glass);
                    let material_changed =
                        theme.get_dark() != dark || save.get_acrylic() != acrylic;
                    theme.set_reduced_motion(reduced);
                    theme.set_dark(dark);
                    save.set_acrylic(acrylic);
                    // Fade the client to an opaque tint before removing DWM's
                    // backdrop; otherwise switching to solid flashes the old desktop.
                    if visible
                        && material_changed
                        && (acrylic || !save.get_native_acrylic() || !save.get_material_visible())
                    {
                        save::apply_window_material(save);
                    }
                }
                return;
            }
            Event::Control(action, reply) => {
                let _ = reply.send(self.control(w, action));
                return;
            }
            Event::MaskDrawn(id, rendered) if self.is_current(&id) => {
                let mut current = self.current.borrow_mut();
                let session = current.as_mut().unwrap();
                session.stage(
                    if rendered {
                        "mask-rendered"
                    } else {
                        "mask-notifier-fallback"
                    },
                    json!({}),
                );
                for update in session.deferred.take().unwrap_or_default() {
                    session.image(w, update);
                }
                return;
            }
            Event::Image(id, result) if self.is_current(&id) => result.map(|update| {
                if let ImageUpdate::SavePreview(revision, pixels) = update {
                    self.update_save_preview(revision, pixels);
                } else if let ImageUpdate::FrostedBackdrop(pixels) = update {
                    let backdrop = slint::Image::from_rgba8(pixels);
                    w.set_blurred_screen(backdrop.clone());
                    if let Some(save) = self
                        .save_ui
                        .as_ref()
                        .filter(|_| self.save_state.borrow().is_some())
                    {
                        save.set_blurred_backdrop(backdrop);
                    }
                } else if self.save_state.borrow().is_none() {
                    let mut current = self.current.borrow_mut();
                    let session = current.as_mut().unwrap();
                    if let Some(pending) = &mut session.deferred {
                        pending.push(update);
                    } else {
                        session.image(w, update);
                    }
                }
            }),
            Event::FolderPicked(id, intent, result) if self.is_current(&id) => {
                self.folder_picked(intent, result);
                return;
            }
            Event::DirectoryVerified(id, tag, exists) if self.is_current(&id) => {
                self.directory_verified(tag, exists);
                return;
            }
            Event::OcrResult(id, generation, result) if self.is_current(&id) => {
                let mut current = self.current.borrow_mut();
                if let Some(session) = current.as_mut() {
                    session.apply_ocr_result(w, generation, result);
                }
                return;
            }
            #[cfg(windows)]
            Event::Reply(id, guyantools_native_screenshot_contract::CHANNEL_RECORD_EVENT, result) => {
                let closed = self
                    .recorder
                    .borrow()
                    .as_ref()
                    .is_some_and(|c| c.reply(&id, result));
                if closed {
                    self.recorder.take();
                }
                return;
            }
            Event::Reply(id, channel, result) if self.is_current(&id) => {
                if matches!(channel, FIXED_DIRECTORIES_GET | FIXED_DIRECTORIES_SET) {
                    self.fixed_directories_reply(channel, result);
                    return;
                }
                if matches!(channel, CHANNEL_COMPLETE | CHANNEL_OUTPUT | CHANNEL_RECORD)
                    && result.as_ref().is_ok_and(|v| v["accepted"] == true)
                {
                    self.close(w, false, None);
                    return;
                }
                if channel == CHANNEL_OUTPUT && self.save_state.borrow().is_some() {
                    self.current.borrow_mut().as_mut().unwrap().outputting = false;
                    self.save_reply(&result);
                    return;
                }
                self.current
                    .borrow_mut()
                    .as_mut()
                    .unwrap()
                    .reply(w, channel, result)
            }
            Event::Disconnected => {
                #[cfg(windows)]
                self.recorder.take();
                self.close(w, false, None);
                let _ = slint::quit_event_loop();
                return;
            }
            _ => return, // late image, output or dismiss from a previous session
        };
        if let Err(error) = result {
            self.close(w, true, Some(error));
        }
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    configure_screenshot_backend()?;
    let window = ScreenshotOverlay::new()?;
    let save_window = ScreenshotSaveWindow::new()?;
    apply_ui_theme!(window.global::<UiTheme>(), animated UiPalette);
    apply_ui_theme!(save_window.global::<UiTheme>(), animated UiPalette);
    let (events, mut incoming) = tokio::sync::mpsc::unbounded_channel();
    let first_frame = Rc::new(RefCell::new(None::<String>));
    let first = first_frame.clone();
    let notify = events.clone();
    let has_notifier = window
        .window()
        .set_rendering_notifier(move |state, _| {
            if matches!(state, slint::RenderingState::AfterRendering) {
                if let Some(id) = first.take() {
                    let _ = notify.send(Event::MaskDrawn(id, true));
                }
            }
        })
        .is_ok();
    let commands = runtime::connect(events.clone())?;
    let pins = PinManager::new(commands.clone());
    let overlay = Rc::new(Overlay {
        current: RefCell::new(None),
        #[cfg(windows)]
        recorder: RefCell::new(None),
        save_state: RefCell::new(None),
        save_ui: Some(save_window),
        commands,
        events,
        first_frame,
        has_notifier,
        pins,
    });
    wire_input(&window, &overlay);
    if let Some(save) = overlay.save_ui.as_ref() {
        wire_save_window(save, &overlay, &window);
    }
    let weak = window.as_weak();
    let _dispatch = slint::spawn_local(async move {
        while let Some(event) = incoming.recv().await {
            let Some(w) = weak.upgrade() else {
                break;
            };
            #[cfg(windows)]
            if let Event::RecordOpen(grant, reply) = event {
                let _ = reply.send(overlay.open_recording(&w, grant).await);
                continue;
            }
            overlay.event(&w, event);
        }
    })?;
    // The only window starts hidden; hiding it at the end of a session must not end the process.
    slint::run_event_loop_until_quit()?;
    Ok(())
}

fn wire_input(window: &ScreenshotOverlay, overlay: &Rc<Overlay>) {
    let weak = window.as_weak();
    let cancel = overlay.clone();
    window.on_cancel(move || {
        if let Some(w) = weak.upgrade() {
            cancel.close(&w, true, None);
        }
    });
    let weak = window.as_weak();
    window.window().on_close_requested(move || {
        if let Some(w) = weak.upgrade() {
            w.invoke_cancel();
        }
        slint::CloseRequestResponse::HideWindow
    });
    let bind = |action: fn(&mut Session, &ScreenshotOverlay, Point)| {
        let weak = window.as_weak();
        let state = overlay.clone();
        move |x: f32, y: f32| {
            if let (Some(w), Some(session)) = (weak.upgrade(), state.current.borrow_mut().as_mut())
            {
                action(
                    session,
                    &w,
                    Point {
                        x: x as f64,
                        y: y as f64,
                    },
                );
            }
        }
    };
    window.on_pointer_pressed(bind(Session::press));
    window.on_pointer_moved(bind(Session::moved));
    window.on_pointer_released(bind(Session::release));
    let cancel_pointer = overlay.clone();
    let weak = window.as_weak();
    window.on_pointer_cancel(move || {
        if let (Some(w), Some(s)) = (weak.upgrade(), cancel_pointer.current.borrow_mut().as_mut()) {
            s.cancel_pointer(&w);
        }
    });
    let tool = overlay.clone();
    let weak = window.as_weak();
    window.on_select_tool(move |value| {
        if let (Some(w), Some(s)) = (weak.upgrade(), tool.current.borrow_mut().as_mut()) {
            if s.text_editing {
                s.cancel_text(&w);
            }
            s.tool = value.to_string();
            s.selected_annotation = None;
            s.preview(&w);
            w.set_status(format!("当前工具: {value}").into());
            w.set_active_tool(value);
            w.set_tool_stroke_width(s.stroke_width);
            position_tool_stroke_control(
                &w,
                w.get_display_width() as f64,
                w.get_display_height() as f64,
            );
        }
    });
    let ocr = overlay.clone();
    let weak = window.as_weak();
    let events = overlay.events.clone();
    window.on_ocr(move || {
        if let (Some(w), Some(s)) = (weak.upgrade(), ocr.current.borrow_mut().as_mut()) {
            s.start_ocr(&w, &events);
        }
    });
    let copy_ocr = overlay.clone();
    let weak = window.as_weak();
    window.on_copy_ocr(move || {
        if let (Some(w), Some(s)) = (weak.upgrade(), copy_ocr.current.borrow_mut().as_mut()) {
            s.copy_ocr(&w, None);
        }
    });
    let copy_selection = overlay.clone();
    let weak = window.as_weak();
    window.on_copy_ocr_selection(move |anchor, cursor| {
        if let (Some(w), Some(s)) = (weak.upgrade(), copy_selection.current.borrow_mut().as_mut()) {
            s.copy_ocr(&w, Some((anchor, cursor)));
        }
    });
    let close_ocr = overlay.clone();
    let weak = window.as_weak();
    window.on_close_ocr(move || {
        if let (Some(w), Some(s)) = (weak.upgrade(), close_ocr.current.borrow_mut().as_mut()) {
            s.close_ocr(&w);
            w.invoke_focus_overlay();
        }
    });
    let text = overlay.clone();
    let weak = window.as_weak();
    window.on_text_edited(move || {
        if let (Some(w), Some(s)) = (weak.upgrade(), text.current.borrow_mut().as_mut()) {
            s.preview_text(&w);
        }
    });
    let commit = overlay.clone();
    let weak = window.as_weak();
    window.on_commit_text(move || {
        if let (Some(w), Some(s)) = (weak.upgrade(), commit.current.borrow_mut().as_mut()) {
            s.commit_text(&w);
        }
    });
    let cancel_text = overlay.clone();
    let weak = window.as_weak();
    window.on_cancel_text(move || {
        if let (Some(w), Some(s)) = (weak.upgrade(), cancel_text.current.borrow_mut().as_mut()) {
            s.cancel_text(&w);
        }
    });
    let tool_stroke = overlay.clone();
    let weak = window.as_weak();
    window.on_tool_stroke_width_changed(move |value| {
        if let (Some(w), Some(s)) = (weak.upgrade(), tool_stroke.current.borrow_mut().as_mut()) {
            if !is_stroke_tool(&s.tool) {
                return;
            }
            s.stroke_width = value.clamp(1.0, 12.0);
            w.set_tool_stroke_width(s.stroke_width);
            if !s.drawing.is_empty() {
                s.preview_drawing(&w);
            }
        }
    });
    let stroke = overlay.clone();
    let weak = window.as_weak();
    window.on_stroke_width_changed(move |value| {
        if let (Some(w), Some(s)) = (weak.upgrade(), stroke.current.borrow_mut().as_mut()) {
            let Some(index) = s.selected_annotation else {
                return;
            };
            let width = value.clamp(1.0, 12.0);
            let scale_x = s.scale().0 as f32;
            let mut annotations = s.history.annotations().to_vec();
            let Some(annotation) = annotations.get_mut(index) else {
                return;
            };
            annotation.stroke_width = width * scale_x;
            let points = annotation.points.clone();
            s.history.replace(annotations);
            s.preview(&w);
            set_selected_bounds(&w, &points, s.scale().0, s.scale().1);
            w.set_selected_stroke_width(width);
        }
    });
    let action = |update: fn(&mut Session, &ScreenshotOverlay)| {
        let state = overlay.clone();
        let weak = window.as_weak();
        move || {
            if let (Some(w), Some(s)) = (weak.upgrade(), state.current.borrow_mut().as_mut()) {
                update(s, &w);
            }
        }
    };
    window.on_picker_pointer_left(action(Session::picker_pointer_left));
    window.on_toggle_picker_format(action(Session::toggle_picker_format));
    window.on_copy_picker_value(action(Session::copy_picker_value));
    window.on_undo(action(|s, w| {
        if s.history.undo() {
            s.preview(w);
        }
    }));
    window.on_redo(action(|s, w| {
        if s.history.redo() {
            s.preview(w);
        }
    }));
    window.on_reset(action(|s, w| {
        s.history.reset();
        s.preview(w);
    }));
    window.on_finish(action(|s, w| s.output(w, None)));
    window.on_retry_output(action(|s, w| {
        if let Some(kind) = s.last_output.clone() {
            s.output(w, Some(kind));
        }
    }));
    let state = overlay.clone();
    let weak = window.as_weak();
    window.on_output(move |kind| {
        if let Some(w) = weak.upgrade() {
            if kind == "file" {
                state.open_save_window(&w);
            } else if let Some(s) = state.current.borrow_mut().as_mut() {
                s.output(&w, Some(kind.to_string()));
            }
        }
    });
}

fn set_selection(window: &ScreenshotOverlay, rect: SelectionRect) {
    window.set_has_selection(true);
    window.set_selection_x(rect.x as f32);
    window.set_selection_y(rect.y as f32);
    window.set_selection_width(rect.width as f32);
    window.set_selection_height(rect.height as f32);
}

#[cfg(windows)]
fn configure_screenshot_backend() -> Result<(), slint::PlatformError> {
    use slint::winit_030::winit::platform::windows::WindowAttributesExtWindows;
    // On Windows the transparent fullscreen FemtoVG surface can keep presenting
    // the old mask after hide/show even though input and redraws still run.
    slint::BackendSelector::new()
        .renderer_name("software".into())
        .with_winit_window_attributes_hook(|attributes| {
            // All screenshot surfaces supply their own chrome. Apply this
            // before Windows computes the initial client rectangle.
            attributes
                .with_decorations(false)
                .with_skip_taskbar(true)
                .with_visible(false)
        })
        .select()
}
#[cfg(not(windows))]
fn configure_screenshot_backend() -> Result<(), slint::PlatformError> {
    Ok(())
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
    let width = 230.0_f32;
    let height = 36.0_f32;
    let margin = 8.0_f32;
    let left = window.get_selection_x() + window.get_selected_x();
    let top = window.get_selection_y() + window.get_selected_y();
    let below = top + window.get_selected_height() + margin;
    let above = top - height - margin;
    let control_y = if above >= margin {
        above
    } else {
        below.min((window.get_display_height() - height - margin).max(margin))
    };
    let control_x = left
        .min((window.get_display_width() - width - margin).max(margin))
        .max(margin);
    window.set_stroke_control_x(control_x);
    window.set_stroke_control_y(control_y);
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
    #[test]
    fn positions_editor_toolbar_near_selection_and_flips_at_bottom() {
        let layout = editor_control_layout(
            SelectionRect {
                x: 800.0,
                y: 100.0,
                width: 400.0,
                height: 160.0,
            },
            1920.0,
            1080.0,
            606.0,
            44.0,
        );
        assert_eq!(layout.toolbar_x, 697.0);
        assert_eq!(layout.toolbar_y, 268.0);
        assert!(layout.annotation_input_y < layout.toolbar_y);

        let bottom = editor_control_layout(
            SelectionRect {
                x: 800.0,
                y: 950.0,
                width: 400.0,
                height: 100.0,
            },
            1920.0,
            1080.0,
            606.0,
            44.0,
        );
        assert_eq!(bottom.toolbar_y, 898.0);
        assert!(bottom.toolbar_y + 44.0 <= 1080.0);
    }
}
