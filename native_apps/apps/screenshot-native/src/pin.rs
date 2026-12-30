use crate::annotation_renderer::render_annotations_on_rgba;
use crate::pin_menu::{PinAppearance, PinMenu};
use crate::pixels::{Background, Crop, Pixels};
use crate::{ScreenshotPinWindow, UiPalette, UiTheme};
use guyantools_native_screenshot_contract::CHANNEL_PIN_EVENT;
use guyantools_native_screenshot_contract::{Annotation, AnnotationTool};
use guyantools_native_ui_kit_slint::apply_ui_theme;
use serde_json::json;
use slint::winit_030::{winit::event::WindowEvent, EventResult, WinitWindowAccessor};
use slint::{ComponentHandle, Image, PhysicalPosition, PhysicalSize, Timer, TimerMode};
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::time::{Duration, Instant};

const IMAGE_INSET: u32 = 10;
const ACTUAL_SIZE: u32 = 100;
const ZOOM_STEP: u32 = 10;
const MIN_ZOOM: u32 = 20;
const MAX_ZOOM: u32 = 500;

fn picture_size(source: PhysicalSize, percent: u32) -> PhysicalSize {
    let scaled = |px: u32| ((px * percent + ACTUAL_SIZE / 2) / ACTUAL_SIZE).max(1);
    PhysicalSize::new(scaled(source.width), scaled(source.height))
}

fn window_size(picture: PhysicalSize) -> PhysicalSize {
    PhysicalSize::new(
        picture.width + 2 * IMAGE_INSET,
        picture.height + 2 * IMAGE_INSET,
    )
}

fn zoom_by_wheel(current: u32, delta: f32, maximum: u32) -> u32 {
    if !delta.is_finite() || delta == 0. {
        return current;
    }
    // Slint/Winit reports one discrete wheel notch as 60 logical units.
    let steps = ((delta.abs() / 60.).round() as u32).clamp(1, 8) * ZOOM_STEP;
    if delta > 0. {
        (current + steps).min(maximum)
    } else {
        current.saturating_sub(steps).max(MIN_ZOOM)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Tool {
    Pen,
    Rect,
    Ellipse,
    Arrow,
    Line,
    Text,
    Highlight,
    Mosaic,
    Number,
}

impl Tool {
    fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "pen" => Self::Pen,
            "rect" => Self::Rect,
            "ellipse" => Self::Ellipse,
            "arrow" => Self::Arrow,
            "line" => Self::Line,
            "text" => Self::Text,
            "highlight" => Self::Highlight,
            "mosaic" => Self::Mosaic,
            "number" => Self::Number,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug)]
struct Point {
    x: f64,
    y: f64,
}

struct PinState {
    id: u64,
    window: ScreenshotPinWindow,
    base: Pixels,
    rendered: Pixels,
    annotations: Vec<Annotation>,
    rotation: u16,
    flip_horizontal: bool,
    flip_vertical: bool,
    zoom: u32,
    client_size: Rc<Cell<PhysicalSize>>,
    scale_badge: Timer,
    opacity: f32,
    always_on_top: bool,
    tool: Tool,
    stroke_width: f32,
    drawing: Vec<Point>,
    dragging: Option<Point>,
    last_press: Option<Instant>,
    closed: bool,
}

impl PinState {
    fn size_at_zoom(&self) -> PhysicalSize {
        picture_size(
            PhysicalSize::new(self.rendered.width(), self.rendered.height()),
            self.zoom,
        )
    }

    fn update_picture(&self, pixels: &Pixels) {
        // Slint's software backend uses point sampling. Filter downscales once from
        // the original render so thin glyph strokes survive, never from a previous zoom.
        let size = self.size_at_zoom();
        let display = if self.zoom < ACTUAL_SIZE {
            crate::pixels::resample_preview(pixels, size.width, size.height)
        } else {
            pixels.clone()
        };
        self.window.set_image(Image::from_rgba8(display));
    }

    fn resize_to_zoom(&self) {
        let target = window_size(self.size_at_zoom());
        if self.client_size.replace(target) != target {
            self.window.window().set_size(target);
        }
    }

    fn source_point(&self, x: f64, y: f64) -> Point {
        let dpi = f64::from(self.window.window().scale_factor());
        let size = self.size_at_zoom();
        let displayed_w = f64::from(self.rendered.width());
        let displayed_h = f64::from(self.rendered.height());
        let x = (x * dpi / f64::from(size.width)).clamp(0., 1.) * displayed_w;
        let y = (y * dpi / f64::from(size.height)).clamp(0., 1.) * displayed_h;
        let x = if self.flip_horizontal {
            displayed_w - x
        } else {
            x
        };
        let y = if self.flip_vertical {
            displayed_h - y
        } else {
            y
        };
        match self.rotation {
            90 => Point {
                x: y,
                y: displayed_w - x,
            },
            180 => Point {
                x: displayed_w - x,
                y: displayed_h - y,
            },
            270 => Point {
                x: displayed_h - y,
                y: x,
            },
            _ => Point { x, y },
        }
    }
}

pub struct PinManager {
    pins: RefCell<Vec<PinState>>,
    menu: RefCell<Option<(u64, Rc<PinMenu>)>>,
    appearance: Cell<PinAppearance>,
    next_id: RefCell<u64>,
    commands: crate::runtime::Commands,
}

impl PinManager {
    pub fn new(commands: crate::runtime::Commands) -> Rc<Self> {
        Rc::new(Self {
            pins: RefCell::new(Vec::new()),
            menu: RefCell::default(),
            appearance: Cell::default(),
            next_id: RefCell::new(1),
            commands,
        })
    }

    pub fn set_appearance(&self, appearance: PinAppearance) {
        self.appearance.set(appearance);
        for pin in self.pins.borrow().iter() {
            let theme = pin.window.global::<UiTheme>();
            theme.set_reduced_motion(appearance.reduced_motion);
            theme.set_dark(appearance.dark);
        }
        let popup = self.menu.borrow().as_ref().map(|(_, menu)| Rc::clone(menu));
        if let Some(menu) = popup {
            menu.set_appearance(appearance);
        }
    }

    fn close_menu_for(&self, id: u64) {
        if self
            .menu
            .borrow()
            .as_ref()
            .is_some_and(|(owner, _)| *owner == id)
        {
            if let Some((_, menu)) = self.menu.take() {
                menu.hide();
            }
        }
    }

    #[cfg(test)]
    pub fn create(
        self: &Rc<Self>,
        id: u64,
        frame: Background,
        annotations: Vec<Annotation>,
    ) -> Result<(), String> {
        let crop = Crop {
            x: 0,
            y: 0,
            width: frame.width,
            height: frame.height,
        };
        self.create_region(id, &frame, crop, annotations)
    }

    pub fn create_next_region(
        self: &Rc<Self>,
        frame: &Background,
        crop: Crop,
        annotations: Vec<Annotation>,
    ) -> Result<u64, String> {
        let id = *self.next_id.borrow();
        self.create_region(id, frame, crop, annotations)?;
        Ok(id)
    }

    fn create_region(
        self: &Rc<Self>,
        id: u64,
        frame: &Background,
        crop: Crop,
        annotations: Vec<Annotation>,
    ) -> Result<(), String> {
        let base = frame.crop_pixels(crop)?;
        let origin_x = frame.origin_x + crop.x as i32;
        let origin_y = frame.origin_y + crop.y as i32;
        self.create_pixels(id, base, origin_x, origin_y, annotations)
    }

    fn create_pixels(
        self: &Rc<Self>,
        id: u64,
        base: Pixels,
        origin_x: i32,
        origin_y: i32,
        annotations: Vec<Annotation>,
    ) -> Result<(), String> {
        let next_id = *self.next_id.borrow();
        *self.next_id.borrow_mut() = next_id.max(id + 1);
        let window = ScreenshotPinWindow::new().map_err(|e| e.to_string())?;
        apply_ui_theme!(window.global::<UiTheme>(), animated UiPalette);
        let appearance = self.appearance.get();
        let theme = window.global::<UiTheme>();
        theme.set_reduced_motion(appearance.reduced_motion);
        theme.set_dark(appearance.dark);
        let rendered = render_pixels(&base, &annotations, 0, false, false)?;
        let client_size = Rc::new(Cell::new(window_size(PhysicalSize::new(
            base.width(),
            base.height(),
        ))));
        window.window().set_position(PhysicalPosition::new(
            origin_x - IMAGE_INSET as i32,
            origin_y - IMAGE_INSET as i32,
        ));
        window.window().set_size(client_size.get());
        // Winit may otherwise preserve the old logical size when crossing monitors.
        // Tell it the requested physical client size, without fighting Slint layout.
        let dpi_size = Rc::clone(&client_size);
        window.window().on_winit_window_event(move |_, event| {
            if let WindowEvent::ScaleFactorChanged {
                inner_size_writer, ..
            } = event
            {
                let size = dpi_size.get();
                let _ = inner_size_writer.clone().request_inner_size(
                    slint::winit_030::winit::dpi::PhysicalSize::new(size.width, size.height),
                );
            }
            EventResult::Propagate
        });
        window.set_image(Image::from_rgba8(rendered.clone()));
        window.set_active_tool("pen".into());
        window.set_stroke_width(3.0);
        window.show().map_err(|e| e.to_string())?;
        window.set_animate_appearance(true);

        let state = PinState {
            id,
            window,
            base,
            rendered,
            annotations,
            rotation: 0,
            flip_horizontal: false,
            flip_vertical: false,
            zoom: ACTUAL_SIZE,
            client_size,
            scale_badge: Timer::default(),
            opacity: 1.0,
            always_on_top: true,
            tool: Tool::Pen,
            stroke_width: 3.0,
            drawing: Vec::new(),
            dragging: None,
            last_press: None,
            closed: false,
        };
        self.pins.borrow_mut().push(state);
        self.wire(id);
        Ok(())
    }

    pub fn materialize(&self, id: u64, format: &str) -> Result<String, String> {
        let pins = self.pins.borrow();
        let pin = pins
            .iter()
            .find(|pin| pin.id == id)
            .ok_or_else(|| "PIN_IMAGE_NOT_FOUND".to_string())?;
        let pixels = render_pixels(
            &pin.base,
            &pin.annotations,
            pin.rotation,
            pin.flip_horizontal,
            pin.flip_vertical,
        )?;
        crate::output::encode_base64(&pixels, format, None, None)
    }

    pub fn restore_last(&self) -> Option<u64> {
        let mut pins = self.pins.borrow_mut();
        let pin = pins.iter_mut().rev().find(|pin| pin.closed)?;
        pin.closed = false;
        pin.window.show().ok()?;
        Some(pin.id)
    }

    pub fn restore(&self, id: u64) -> bool {
        let Some(mut pin) = self.find_mut(id) else {
            return false;
        };
        pin.closed = false;
        pin.window.show().is_ok()
    }

    pub fn close(&self, id: u64) -> bool {
        self.close_menu_for(id);
        let Some(mut pin) = self.find_mut(id) else {
            return false;
        };
        pin.closed = true;
        pin.window.hide().is_ok()
    }

    pub fn destroy(&self, id: u64) -> bool {
        self.close_menu_for(id);
        let found = self.pins.borrow().iter().any(|pin| pin.id == id);
        if found {
            let mut pins = self.pins.borrow_mut();
            let index = pins.iter().position(|pin| pin.id == id).unwrap();
            let _ = pins.remove(index).window.hide();
        }
        found
    }

    fn wire(self: &Rc<Self>, id: u64) {
        let pins = self.pins.borrow();
        let Some(state) = pins.iter().find(|pin| pin.id == id) else {
            return;
        };
        let weak = state.window.as_weak();
        let manager = Rc::clone(self);
        state.window.on_pointer_pressed(move |x, y, button| {
            if let Some(window) = weak.upgrade() {
                manager.pointer_pressed(id, &window, x as f64, y as f64, button);
            }
        });
        let weak = state.window.as_weak();
        let manager = Rc::clone(self);
        state.window.on_pointer_moved(move |x, y| {
            if let Some(window) = weak.upgrade() {
                manager.pointer_moved(id, &window, x as f64, y as f64);
            }
        });
        let weak = state.window.as_weak();
        let manager = Rc::clone(self);
        state.window.on_pointer_released(move |x, y, button| {
            if let Some(window) = weak.upgrade() {
                manager.pointer_released(id, &window, x as f64, y as f64, button);
            }
        });
        let weak = state.window.as_weak();
        let manager = Rc::clone(self);
        state.window.on_wheel(move |delta, control| {
            if let Some(window) = weak.upgrade() {
                manager.wheel(id, &window, delta, control);
            }
        });
        let weak = state.window.as_weak();
        let manager = Rc::clone(self);
        state.window.on_context_menu(move |x, y| {
            if let Some(window) = weak.upgrade() {
                manager.context_menu(id, &window, x as f32, y as f32);
            }
        });
        let weak = state.window.as_weak();
        let manager = Rc::clone(self);
        state.window.on_command(move |command| {
            if let Some(window) = weak.upgrade() {
                manager.command(id, &window, command.as_str());
            }
        });
        let weak = state.window.as_weak();
        let manager = Rc::clone(self);
        state.window.on_select_tool(move |tool| {
            if let Some(window) = weak.upgrade() {
                manager.select_tool(id, &window, tool.as_str());
            }
        });
    }

    fn find_mut(&self, id: u64) -> Option<std::cell::RefMut<'_, PinState>> {
        std::cell::RefMut::filter_map(self.pins.borrow_mut(), |pins| {
            pins.iter_mut().find(|pin| pin.id == id)
        })
        .ok()
    }

    fn pointer_pressed(&self, id: u64, window: &ScreenshotPinWindow, x: f64, y: f64, button: i32) {
        let Some(mut pin) = self.find_mut(id) else {
            return;
        };
        if button != 1 {
            return;
        }
        let now = Instant::now();
        if !window.get_annotating()
            && pin
                .last_press
                .is_some_and(|last| now.duration_since(last) <= Duration::from_millis(320))
        {
            pin.window.hide().ok();
            pin.closed = true;
            pin.last_press = None;
            drop(pin);
            self.send_event(id, "close", &[]);
            return;
        }
        pin.last_press = Some(now);
        if pin.window.get_annotating() {
            pin.drawing = vec![pin.source_point(x, y)];
        } else {
            let dpi = f64::from(window.window().scale_factor());
            pin.dragging = Some(Point {
                x: x * dpi,
                y: y * dpi,
            });
        }
    }

    fn pointer_moved(&self, id: u64, _window: &ScreenshotPinWindow, x: f64, y: f64) {
        let Some(mut pin) = self.find_mut(id) else {
            return;
        };
        if pin.window.get_annotating() && !pin.drawing.is_empty() {
            let point = pin.source_point(x, y);
            pin.drawing.push(point);
            let points = pin
                .drawing
                .iter()
                .map(|p| guyantools_native_screenshot_contract::Point { x: p.x, y: p.y })
                .collect();
            let preview = Annotation {
                id: "pin-preview".into(),
                tool: match pin.tool {
                    Tool::Pen => AnnotationTool::Pen,
                    Tool::Rect => AnnotationTool::Rect,
                    Tool::Ellipse => AnnotationTool::Ellipse,
                    Tool::Arrow => AnnotationTool::Arrow,
                    Tool::Line => AnnotationTool::Line,
                    Tool::Text => AnnotationTool::Text,
                    Tool::Highlight => AnnotationTool::Highlight,
                    Tool::Mosaic => AnnotationTool::Mosaic,
                    Tool::Number => AnnotationTool::Number,
                },
                points,
                color: "#ff3b30".into(),
                stroke_width: pin.stroke_width,
                text: None,
                font_size: Some(18.0),
                opacity: Some(1.0),
            };
            let mut all = pin.annotations.clone();
            all.push(preview);
            if let Ok(pixels) = render_pixels(
                &pin.base,
                &all,
                pin.rotation,
                pin.flip_horizontal,
                pin.flip_vertical,
            ) {
                pin.update_picture(&pixels);
            }
        } else if let Some(anchor) = pin.dragging {
            let position = pin.window.window().position();
            let dpi = f64::from(pin.window.window().scale_factor());
            pin.window.window().set_position(PhysicalPosition::new(
                position.x + (x * dpi - anchor.x).round() as i32,
                position.y + (y * dpi - anchor.y).round() as i32,
            ));
        }
    }

    fn pointer_released(
        &self,
        id: u64,
        _window: &ScreenshotPinWindow,
        _x: f64,
        _y: f64,
        _button: i32,
    ) {
        let Some(mut pin) = self.find_mut(id) else {
            return;
        };
        pin.dragging = None;
        if pin.window.get_annotating() && !pin.drawing.is_empty() {
            let points = pin
                .drawing
                .drain(..)
                .map(|p| guyantools_native_screenshot_contract::Point { x: p.x, y: p.y })
                .collect();
            let number = pin.annotations.len() + 1;
            let stroke_width = pin.stroke_width;
            pin.annotations.push(Annotation {
                id: format!("pin-{number}"),
                tool: AnnotationTool::Pen,
                points,
                color: "#ff3b30".into(),
                stroke_width,
                text: None,
                font_size: Some(18.0),
                opacity: Some(1.0),
            });
            self.refresh_locked(&mut pin);
        }
    }

    fn wheel(&self, id: u64, window: &ScreenshotPinWindow, delta: f32, control: bool) {
        if !delta.is_finite() || delta == 0. {
            return;
        }
        let Some(mut pin) = self.find_mut(id) else {
            return;
        };
        if control {
            pin.opacity = (pin.opacity + 0.05 * delta.signum()).clamp(0.1, 1.);
            window.set_image_opacity(pin.opacity);
            return;
        }
        // A very large pin should not allocate a multi-gigabyte native surface.
        let edge = pin.rendered.width().max(pin.rendered.height());
        let maximum = (8192 * ACTUAL_SIZE / edge).clamp(ACTUAL_SIZE, MAX_ZOOM);
        let zoom = zoom_by_wheel(pin.zoom, delta, maximum);
        if pin.zoom != zoom {
            pin.zoom = zoom;
            pin.update_picture(&pin.rendered);
            pin.resize_to_zoom();
        }
        window.set_scale_label(format!("{zoom}%").into());
        window.set_show_scale(true);
        let window = window.as_weak();
        pin.scale_badge.start(
            TimerMode::SingleShot,
            Duration::from_millis(900),
            move || {
                if let Some(window) = window.upgrade() {
                    window.set_show_scale(false);
                }
            },
        );
    }

    fn context_menu(self: &Rc<Self>, id: u64, window: &ScreenshotPinWindow, x: f32, y: f32) {
        if let Some((_, menu)) = self.menu.take() {
            menu.hide();
        }
        let Some(pinned) = self
            .pins
            .borrow()
            .iter()
            .find(|pin| pin.id == id)
            .map(|pin| pin.always_on_top)
        else {
            return;
        };
        let scale = window.window().scale_factor();
        let position = window.window().position();
        let anchor = PhysicalPosition::new(
            position.x + IMAGE_INSET as i32 + (x * scale).round() as i32,
            position.y + IMAGE_INSET as i32 + (y * scale).round() as i32,
        );
        let manager = Rc::downgrade(self);
        let owner = window.as_weak();
        match PinMenu::open(
            anchor,
            scale,
            pinned,
            self.appearance.get(),
            move |command| {
                if let Some(manager) = manager.upgrade() {
                    manager.close_menu_for(id);
                    if let (Some(window), Some(command)) = (owner.upgrade(), command) {
                        manager.command(id, &window, command);
                    }
                }
            },
        ) {
            Ok(menu) => self.menu.replace(Some((id, menu))),
            Err(error) => {
                eprintln!("screenshot pin menu: {error}");
                None
            }
        };
    }

    fn command(&self, id: u64, window: &ScreenshotPinWindow, command: &str) {
        let Some(mut pin) = self.find_mut(id) else {
            return;
        };
        match command {
            "close" => {
                pin.closed = true;
                pin.window.hide().ok();
                drop(pin);
                self.send_event(id, "close", &[]);
            }
            "destroy" => {
                pin.window.hide().ok();
                drop(pin);
                self.pins.borrow_mut().retain(|pin| pin.id != id);
                self.send_event(id, "destroy", &[]);
            }
            "annotate" => {
                window.set_annotating(true);
            }
            "annotate-done" => {
                window.set_annotating(false);
                pin.drawing.clear();
                self.refresh_locked(&mut pin);
            }
            "always-on-top" => {
                pin.always_on_top = !pin.always_on_top;
                window.set_pinned(pin.always_on_top);
            }
            "rotate-left" => {
                pin.rotation = (pin.rotation + 270) % 360;
                self.refresh_locked(&mut pin);
            }
            "rotate-right" => {
                pin.rotation = (pin.rotation + 90) % 360;
                self.refresh_locked(&mut pin);
            }
            "flip-horizontal" => {
                pin.flip_horizontal = !pin.flip_horizontal;
                self.refresh_locked(&mut pin);
            }
            "flip-vertical" => {
                pin.flip_vertical = !pin.flip_vertical;
                self.refresh_locked(&mut pin);
            }
            "opacity-up" | "opacity-down" => {
                let delta = if command == "opacity-up" { 0.1 } else { -0.1 };
                pin.opacity = (pin.opacity + delta).clamp(0.1, 1.);
                window.set_image_opacity(pin.opacity);
            }
            "copy" => self.send_event(id, "copy", &pin.annotations),
            "save" => self.send_event(id, "save", &pin.annotations),
            _ => {}
        }
    }

    fn select_tool(&self, id: u64, window: &ScreenshotPinWindow, tool: &str) {
        if let Some(mut pin) = self.find_mut(id) {
            if let Some(next) = Tool::parse(tool) {
                pin.tool = next;
                window.set_active_tool(tool.into());
            }
        }
    }

    fn refresh_locked(&self, pin: &mut PinState) {
        if let Ok(pixels) = render_pixels(
            &pin.base,
            &pin.annotations,
            pin.rotation,
            pin.flip_horizontal,
            pin.flip_vertical,
        ) {
            pin.rendered = pixels;
            pin.update_picture(&pin.rendered);
            pin.resize_to_zoom();
        }
    }

    fn send_event(&self, pin_id: u64, action: &str, annotations: &[Annotation]) {
        let _ = self.commands.send(crate::runtime::Command {
            session_id: format!("pin-{pin_id}"),
            channel: CHANNEL_PIN_EVENT,
            payload: json!({ "pinId": pin_id, "action": action, "annotations": annotations }),
        });
    }
}

fn render_pixels(
    base: &Pixels,
    annotations: &[Annotation],
    rotation: u16,
    flip_horizontal: bool,
    flip_vertical: bool,
) -> Result<Pixels, String> {
    let mut source = base.clone();
    let width = source.width();
    let height = source.height();
    if !annotations.is_empty() {
        render_annotations_on_rgba(source.make_mut_bytes(), width, height, annotations)?;
    }
    if rotation == 0 && !flip_horizontal && !flip_vertical {
        return Ok(source);
    }
    let rotated = rotation == 90 || rotation == 270;
    let mut output = Pixels::new(
        if rotated { height } else { width },
        if rotated { width } else { height },
    );
    let output_width = output.width();
    let output_height = output.height();
    let output_pixels = output.make_mut_slice();
    let source_pixels = source.as_slice();
    for y in 0..height {
        for x in 0..width {
            let (mut ox, mut oy) = match rotation {
                90 => (height - 1 - y, x),
                180 => (width - 1 - x, height - 1 - y),
                270 => (y, width - 1 - x),
                _ => (x, y),
            };
            if flip_horizontal {
                ox = output_width - 1 - ox;
            }
            if flip_vertical {
                oy = output_height - 1 - oy;
            }
            output_pixels[(oy * output_width + ox) as usize] =
                source_pixels[(y * width + x) as usize];
        }
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wheel_steps_are_reversible_and_keep_valid_pixel_dimensions() {
        let source = PhysicalSize::new(630, 386);
        let larger = zoom_by_wheel(ACTUAL_SIZE, 60., MAX_ZOOM);
        let smaller = zoom_by_wheel(ACTUAL_SIZE, -60., MAX_ZOOM);
        assert_eq!((larger, smaller), (110, 90));
        assert_eq!(picture_size(source, larger), PhysicalSize::new(693, 425));
        assert_eq!(picture_size(source, smaller), PhysicalSize::new(567, 347));
        assert_eq!(
            picture_size(source, zoom_by_wheel(larger, -60., MAX_ZOOM)),
            source
        );
        assert_eq!(zoom_by_wheel(MIN_ZOOM, -120., MAX_ZOOM), MIN_ZOOM);
        assert_eq!(zoom_by_wheel(120, 120., 125), 125);
        assert_eq!(
            picture_size(PhysicalSize::new(1, 1), MIN_ZOOM),
            PhysicalSize::new(1, 1)
        );
    }

    #[cfg(windows)]
    #[test]
    fn pin_renders_all_source_pixels_at_actual_size_on_fractional_dpi() {
        use slint::platform::WindowEvent;
        use slint::Rgba8Pixel;

        let clock = crate::headless::TestClock::install();
        let (commands, _receiver) = tokio::sync::mpsc::unbounded_channel();
        let manager = PinManager::new(commands);
        let (width, height) = (81, 59);
        let corners = [
            Rgba8Pixel::new(255, 0, 0, 255),
            Rgba8Pixel::new(0, 255, 0, 255),
            Rgba8Pixel::new(0, 0, 255, 255),
            Rgba8Pixel::new(255, 255, 0, 255),
        ];
        let mut pixels = Pixels::new(width, height);
        for y in 0..height {
            for x in 0..width {
                let index = (y * width + x) as usize;
                pixels.make_mut_slice()[index] = if (12..42).contains(&y) && (20..60).contains(&x) {
                    let value = if x % 2 == 0 { 255 } else { 0 };
                    Rgba8Pixel::new(value, value, value, 255)
                } else {
                    corners[(usize::from(y >= height / 2) * 2) + usize::from(x >= width / 2)]
                };
            }
        }
        manager
            .create_pixels(1, pixels.clone(), 0, 0, vec![])
            .unwrap();
        let window = manager.pins.borrow()[0].window.clone_strong();
        window
            .window()
            .dispatch_event(WindowEvent::ScaleFactorChanged { scale_factor: 1.25 });
        // The headless adapter does not emit Winit's follow-up resize on a DPI change.
        window
            .window()
            .set_size(window_size(PhysicalSize::new(width, height)));

        let compare = |percent| {
            let rendered = clock.frame(window.window(), 1);
            let picture = picture_size(PhysicalSize::new(width, height), percent);
            assert_eq!(
                PhysicalSize::new(rendered.width(), rendered.height()),
                window_size(picture)
            );
            let pixel = |x, y| {
                rendered.as_slice()
                    [((y + IMAGE_INSET) * rendered.width() + x + IMAGE_INSET) as usize]
            };
            for (index, (x, y)) in [
                (1, 1),
                (picture.width - 2, 1),
                (1, picture.height - 2),
                (picture.width - 2, picture.height - 2),
            ]
            .into_iter()
            .enumerate()
            {
                assert_eq!(pixel(x, y), corners[index], "{percent}% corner {index}");
            }
            if percent == ACTUAL_SIZE {
                for y in 0..height {
                    for x in 0..width {
                        assert_eq!(pixel(x, y), pixels.as_slice()[(y * width + x) as usize]);
                    }
                }
            }
        };
        compare(100);
        for (delta, percent) in [(60., 110), (-60., 100), (-60., 90), (60., 100)] {
            manager.wheel(1, &window, delta, false);
            assert_eq!(window.get_scale_label().as_str(), format!("{percent}%"));
            window.set_show_scale(false);
            compare(percent);
        }
        assert!(manager.destroy(1));
    }
}
