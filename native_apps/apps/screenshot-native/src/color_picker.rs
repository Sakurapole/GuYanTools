use crate::pixels::{Background, Pixels};
use crate::ScreenshotOverlay;
use guyantools_native_screenshot_contract::Point;
use slint::{ComponentHandle, Rgba8Pixel};

pub(super) const CLIPBOARD_WRITE: &str = "clipboard.write";
const COLS: u32 = 15;
const ROWS: u32 = 9;

#[derive(Default)]
enum ColorFormat {
    #[default]
    Hex,
    Rgb,
}

impl ColorFormat {
    fn text(&self, Rgba8Pixel { r, g, b, .. }: Rgba8Pixel) -> String {
        match self {
            Self::Hex => format!("#{r:02x}{g:02x}{b:02x}"),
            Self::Rgb => format!("rgb({r}, {g}, {b})"),
        }
    }
}

#[derive(Default)]
pub(super) struct ColorPicker {
    pointer: Option<Point>,
    sample: Option<((u32, u32), Rgba8Pixel)>,
    frame: Option<Pixels>,
    format: ColorFormat,
    copying: bool,
}

impl ColorPicker {
    pub(super) fn moved(&mut self, w: &ScreenshotOverlay, display: &Background, point: Point) {
        self.pointer = Some(point);
        self.refresh(w, display);
    }

    pub(super) fn frame_ready(
        &mut self,
        w: &ScreenshotOverlay,
        display: &Background,
        frame: &Pixels,
    ) {
        self.frame = Some(frame.clone());
        if self.pointer.is_none() {
            self.pointer = initial_pointer(w, display);
        }
        self.refresh(w, display);
    }

    pub(super) fn pointer_left(&mut self, w: &ScreenshotOverlay) {
        self.pointer = None;
        w.set_picker_visible(false);
    }

    pub(super) fn clear(&mut self, w: &ScreenshotOverlay) {
        self.pointer_left(w);
        self.sample = None;
        self.frame = None;
        w.set_picker_image(slint::Image::default());
        w.invoke_set_picker_feedback("".into());
    }

    pub(super) fn change_format(&mut self, w: &ScreenshotOverlay) {
        self.format = match self.format {
            ColorFormat::Hex => ColorFormat::Rgb,
            ColorFormat::Rgb => ColorFormat::Hex,
        };
        if let Some(text) = self.value() {
            w.set_picker_value(text.into());
        }
    }

    pub(super) fn begin_copy(&mut self) -> Option<String> {
        if self.copying {
            return None;
        }
        let value = self.value()?;
        self.copying = true;
        Some(value)
    }

    pub(super) fn finish_copy(&mut self, w: &ScreenshotOverlay, copied: bool) {
        self.copying = false;
        if w.get_picker_visible() {
            w.invoke_set_picker_feedback(
                if copied {
                    "已复制颜色值"
                } else {
                    "复制失败"
                }
                .into(),
            );
        }
    }

    fn value(&self) -> Option<String> {
        self.sample.map(|(_, color)| self.format.text(color))
    }

    fn refresh(&mut self, w: &ScreenshotOverlay, display: &Background) {
        let Some(pointer) = self.pointer.filter(|_| w.get_background_ready()) else {
            return;
        };
        let Some(pixel) = physical_pixel(
            pointer,
            w.window().scale_factor(),
            display.width,
            display.height,
        ) else {
            w.set_picker_visible(false);
            return;
        };

        if self.sample.is_none_or(|(previous, _)| previous != pixel) {
            let Some(frame) = self.frame.as_ref() else {
                return;
            };
            let (patch, color) = magnify(frame, pixel);
            self.sample = Some((pixel, color));
            w.set_picker_image(slint::Image::from_rgba8(patch));
            w.set_picker_color(slint::Color::from_rgb_u8(color.r, color.g, color.b));
            w.set_picker_value(self.format.text(color).into());
            let (x, y) = pixel;
            w.set_picker_coordinates(
                format!(
                    "({}, {})",
                    i64::from(display.origin_x) + i64::from(x),
                    i64::from(display.origin_y) + i64::from(y)
                )
                .into(),
            );
        }
        w.set_picker_pointer_x(pointer.x as f32);
        w.set_picker_pointer_y(pointer.y as f32);
        w.set_picker_visible(true);
    }
}

fn physical_pixel(point: Point, scale: f32, width: u32, height: u32) -> Option<(u32, u32)> {
    // Winit converted integer client pixels to f32 logical coordinates.
    // Round back to that pixel (floor would misread e.g. 77.6 DIP at 125%).
    let physical = |logical: f64, limit: u32| {
        let coordinate = logical * f64::from(scale);
        let pixel = coordinate.round();
        (coordinate >= 0. && pixel < f64::from(limit)).then_some(pixel as u32)
    };
    Some((physical(point.x, width)?, physical(point.y, height)?))
}

fn magnify(frame: &Pixels, (x, y): (u32, u32)) -> (Pixels, Rgba8Pixel) {
    let mut patch = Pixels::new(COLS, ROWS);
    let stride = frame.width() as usize;
    let left = x as i32 - (COLS / 2) as i32;
    let top = y as i32 - (ROWS / 2) as i32;
    let start = left.max(0) as usize;
    let end = (left + COLS as i32).min(frame.width() as i32) as usize;
    let dst_x = (start as i32 - left) as usize;
    for (row, dest) in patch
        .make_mut_slice()
        .as_chunks_mut::<{ COLS as usize }>()
        .0
        .iter_mut()
        .enumerate()
    {
        let src_y = top + row as i32;
        if (0..frame.height() as i32).contains(&src_y) {
            let offset = src_y as usize * stride;
            dest[dst_x..dst_x + end - start]
                .copy_from_slice(&frame.as_slice()[offset + start..offset + end]);
        }
    }
    (patch, frame.as_slice()[y as usize * stride + x as usize])
}

#[cfg(windows)]
fn initial_pointer(w: &ScreenshotOverlay, display: &Background) -> Option<Point> {
    use slint::winit_030::WinitWindowAccessor;
    use windows_sys::Win32::{Foundation::POINT, UI::WindowsAndMessaging::GetCursorPos};

    // If the user opened the overlay by shortcut without moving, seed it once.
    // There is no cursor polling, and the offscreen backend doesn't read it.
    w.window()
        .with_winit_window(|_| {
            let mut pos = POINT::default();
            let scale = f64::from(w.window().scale_factor());
            (unsafe { GetCursorPos(&mut pos) } != 0).then(|| Point {
                x: (f64::from(pos.x) - f64::from(display.origin_x)) / scale,
                y: (f64::from(pos.y) - f64::from(display.origin_y)) / scale,
            })
        })
        .flatten()
}

#[cfg(not(windows))]
fn initial_pointer(_w: &ScreenshotOverlay, _display: &Background) -> Option<Point> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn magnify_copies_the_neighboring_pixels_around_the_sample() {
        let mut frame = Pixels::new(3, 2);
        let center = Rgba8Pixel::new(8, 32, 255, 255);
        let neighbor = Rgba8Pixel::new(240, 12, 20, 255);
        frame.make_mut_slice()[0..2].copy_from_slice(&[center, neighbor]);

        let (patch, color) = magnify(&frame, (0, 0));
        let at = |column: u32, row: u32| patch.as_slice()[(row * COLS + column) as usize];

        assert_eq!(color, center);
        assert_eq!(at(COLS / 2, ROWS / 2), center);
        assert_eq!(at(COLS / 2 + 1, ROWS / 2), neighbor);
        assert_eq!(at(COLS / 2 - 1, ROWS / 2).a, 0);
        assert_eq!(at(COLS / 2, ROWS / 2 - 1).a, 0);
    }

    #[test]
    fn physical_pixel_rounds_dpi_scaled_logical_coordinates() {
        let point = Point { x: 77.6, y: 148.8 };
        assert_eq!(physical_pixel(point, 1.25, 500, 375), Some((97, 186)));
        assert_eq!(
            physical_pixel(Point { x: -0.1, y: 0.0 }, 1.25, 500, 375),
            None
        );
    }
}
