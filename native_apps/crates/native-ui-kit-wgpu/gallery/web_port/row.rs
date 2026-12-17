use super::action::Action;
use super::vectors;
use guyantools_native_ui_kit_wgpu::{Canvas, Color, Rect, ThemeMode};

#[path = "vector_paint.rs"]
mod vector_paint;

pub(super) struct Layout<'a> {
    pub prefix: &'a str,
    pub label: &'a str,
    pub suffix: &'a str,
    pub width: Option<f32>,
    pub height: f32,
    pub padding: f32,
    pub gap: f32,
    pub icon: f32,
    pub font: f32,
    pub family: &'static str,
    pub weight: u16,
    pub radius: f32,
    pub opacity: f32,
    pub offset_y: f32,
    pub content_scale: f32,
    pub icon_scale: f32,
    pub fill: Color,
    pub stroke: Color,
    pub ink: Color,
}

pub struct Hit {
    pub bounds: Rect,
    enabled: bool,
}
impl Hit {
    pub fn click(&self, x: f32, y: f32) -> bool {
        self.enabled && self.bounds.contains(x, y)
    }
}

impl Layout<'_> {
    fn widths(&self, canvas: &Canvas) -> (f32, f32, f32) {
        let text_width = canvas
            .styled_width(self.label, self.family, self.weight, self.font)
            .ceil();
        let icons = (!self.prefix.is_empty() as u8 + !self.suffix.is_empty() as u8) as f32;
        let row = text_width + icons * (self.icon + self.gap);
        (
            text_width,
            row,
            self.width.unwrap_or(row + 2.0 * (self.padding + 1.0)),
        )
    }
    pub fn extent(&self, canvas: &Canvas) -> (f32, f32) {
        (self.widths(canvas).2, self.height)
    }
}

impl Action<'_> {
    pub fn paint(self, canvas: &mut Canvas, mode: ThemeMode, x: f32, y: f32) -> Hit {
        let m = self.layout(mode);
        let (text_width, row, w) = m.widths(canvas);
        // Transform paint only: hover must not cause enter/leave oscillation at the edge.
        let hit_bounds = Rect::new(x, y, w, m.height);
        let y = y + m.offset_y;
        let bounds = Rect::new(x, y, w, m.height);
        if self.focused && !self.disabled {
            super::foundation::focus(mode).ring(canvas, bounds, m.radius);
        }
        canvas.with_opacity(bounds, m.opacity, |canvas| {
            canvas.rounded_rect(bounds, m.radius, m.fill);
            canvas.rounded_border(bounds, m.radius, 1., m.stroke);
            let mut left = x + (w - row * m.content_scale) / 2.0;
            for (s, width, size, weight, icon) in [
                (m.prefix, m.icon, m.icon, 400, true),
                (m.label, text_width, m.font, m.weight, false),
                (m.suffix, m.icon, m.icon, 400, true),
            ] {
                if !s.is_empty() {
                    let width = width * m.content_scale;
                    let size = size * m.content_scale * if icon { m.icon_scale } else { 1. };
                    if let Some(mark) = vectors::icon(s).filter(|_| icon) {
                        mark.paint(
                            canvas,
                            (left + (width - size) * 0.5, y + (m.height - size) * 0.5),
                            size,
                            m.ink,
                        );
                    } else {
                        canvas.styled_label(
                            s,
                            Rect::new(left, y, width, m.height),
                            m.family,
                            weight,
                            size,
                            m.ink,
                        );
                    }
                    left += width + m.gap * m.content_scale;
                }
            }
        });
        Hit {
            bounds: hit_bounds,
            enabled: !self.disabled,
        }
    }
}
