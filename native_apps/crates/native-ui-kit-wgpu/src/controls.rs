use crate::{Color, ComponentKind, ComponentNode, FocusManager, LayoutTree, Rect, ThemePalette};
use tiny_skia::{FillRule, Paint, PathBuilder, Pixmap, Transform};

/// System UI font, loaded once and reused for all of a window's labels.
pub struct UiFont(Vec<u8>);
impl UiFont {
    pub fn system() -> Result<Self, &'static str> {
        let root = std::env::var_os("WINDIR").unwrap_or_else(|| r"C:\Windows".into());
        let fonts = std::path::PathBuf::from(root).join("Fonts");
        [
            fonts.join("msyh.ttc"),
            fonts.join("simhei.ttf"),
            fonts.join("simsun.ttc"),
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc".into(),
            "/System/Library/Fonts/PingFang.ttc".into(),
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf".into(),
            fonts.join("segoeui.ttf"),
        ]
        .into_iter()
        .filter_map(|path| std::fs::read(path).ok())
        .find(|bytes| ttf_parser::Face::parse(bytes, 0).is_ok())
        .map(Self)
        .ok_or("No usable system UI font")
    }
}

struct Outline(PathBuilder);
impl ttf_parser::OutlineBuilder for Outline {
    fn move_to(&mut self, x: f32, y: f32) {
        self.0.move_to(x, y)
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.0.line_to(x, y)
    }
    fn quad_to(&mut self, a: f32, b: f32, x: f32, y: f32) {
        self.0.quad_to(a, b, x, y)
    }
    fn curve_to(&mut self, a: f32, b: f32, c: f32, d: f32, x: f32, y: f32) {
        self.0.cubic_to(a, b, c, d, x, y)
    }
    fn close(&mut self) {
        self.0.close()
    }
}

/// Opaque, DPI-aware surface for small cached UI layers. Coordinates are logical pixels.
pub struct Canvas<'a> {
    pixels: Pixmap,
    scale: f32,
    face: ttf_parser::Face<'a>,
}
fn ink(c: Color) -> tiny_skia::Color {
    tiny_skia::Color::from_rgba(c.0, c.1, c.2, c.3).unwrap_or(tiny_skia::Color::BLACK)
}
impl<'a> Canvas<'a> {
    pub fn new(
        font: &'a UiFont,
        width: u32,
        height: u32,
        scale: f32,
        background: Color,
    ) -> Option<Self> {
        let mut pixels = Pixmap::new(width, height)?;
        pixels.fill(ink(Color(background.0, background.1, background.2, 1.)));
        Some(Self {
            pixels,
            scale,
            face: ttf_parser::Face::parse(&font.0, 0).ok()?,
        })
    }
    pub fn rgba(&self) -> &[u8] {
        self.pixels.data()
    }
    pub(crate) fn pixmap(&self) -> &Pixmap {
        &self.pixels
    }
    fn fill(&mut self, path: PathBuilder, color: Color, transform: Transform) {
        if let Some(path) = path.finish() {
            let mut paint = Paint::default();
            paint.set_color(ink(color));
            self.pixels
                .fill_path(&path, &paint, FillRule::Winding, transform, None);
        }
    }
    pub fn rounded_rect(&mut self, bounds: Rect, radius: f32, color: Color) {
        if color.3 <= 0. || bounds.width <= 0. || bounds.height <= 0. {
            return;
        }
        self.fill(
            Self::rounded_path(bounds, radius),
            color,
            Transform::from_scale(self.scale, self.scale),
        );
    }
    /// A bounded radial falloff for circular thumbs; avoids blurring the full window.
    pub fn circle_shadow(&mut self, x: f32, y: f32, r: f32, blur: f32, color: Color) {
        use tiny_skia::{GradientStop, Point, RadialGradient, SpreadMode};
        if blur <= 0. {
            self.rounded_rect(Rect::new(x - r, y - r, r * 2., r * 2.), r, color);
            return;
        }
        let end = r + blur;
        let at = Point::from_xy(x, y);
        let stops = [(-1., 1.), (-0.5, 0.84), (0., 0.5), (0.5, 0.16), (1., 0.)]
            .into_iter()
            .map(|(pos, alpha)| {
                GradientStop::new(
                    ((r + blur * pos) / end).clamp(0., 1.),
                    ink(color.alpha(color.3 * alpha)),
                )
            })
            .collect();
        let Some(shader) = RadialGradient::new(
            at,
            0.,
            at,
            end,
            stops,
            SpreadMode::Pad,
            Transform::identity(),
        ) else {
            return;
        };
        let Some(area) = tiny_skia::Rect::from_xywh(x - end, y - end, end * 2., end * 2.) else {
            return;
        };
        let paint = Paint {
            shader,
            ..Default::default()
        };
        self.pixels.fill_rect(
            area,
            &paint,
            Transform::from_scale(self.scale, self.scale),
            None,
        );
    }
    pub fn rounded_border(&mut self, bounds: Rect, radius: f32, width: f32, color: Color) {
        if width <= 0. || color.3 <= 0. {
            return;
        }
        if bounds.width <= 2. * width || bounds.height <= 2. * width {
            self.rounded_rect(bounds, radius, color);
            return;
        }
        let mut path = Self::rounded_path(bounds, radius);
        if let Some(inner) =
            Self::rounded_path(bounds.inset(width), (radius - width).max(0.)).finish()
        {
            path.push_path(&inner);
        }
        if let Some(path) = path.finish() {
            let mut paint = Paint::default();
            paint.set_color(ink(color));
            self.pixels.fill_path(
                &path,
                &paint,
                FillRule::EvenOdd,
                Transform::from_scale(self.scale, self.scale),
                None,
            );
        }
    }
    fn rounded_path(bounds: Rect, radius: f32) -> PathBuilder {
        let Rect {
            x,
            y,
            width,
            height,
        } = bounds;
        let (right, bottom) = (x + width, y + height);
        let r = radius.min(width * 0.5).min(height * 0.5);
        // A quadratic through the corner bulges outward on circular controls.
        let d = r * (1.0 - 0.552_284_8);
        let mut p = PathBuilder::new();
        p.move_to(x + r, y);
        p.line_to(right - r, y);
        p.cubic_to(right - d, y, right, y + d, right, y + r);
        p.line_to(right, bottom - r);
        p.cubic_to(right, bottom - d, right - d, bottom, right - r, bottom);
        p.line_to(x + r, bottom);
        p.cubic_to(x + d, bottom, x, bottom - d, x, bottom - r);
        p.line_to(x, y + r);
        p.cubic_to(x, y + d, x + d, y, x + r, y);
        p.close();
        p
    }
    pub fn polygon(&mut self, points: &[(f32, f32)], color: Color) {
        if let Some((&(x, y), rest)) = points.split_first() {
            let mut p = PathBuilder::new();
            p.move_to(x, y);
            for &(x, y) in rest {
                p.line_to(x, y)
            }
            p.close();
            self.fill(p, color, Transform::from_scale(self.scale, self.scale));
        }
    }
    pub fn stroke_line(
        &mut self,
        points: &[(f32, f32)],
        origin: (f32, f32),
        scale: f32,
        stroke: f32,
        color: Color,
    ) {
        use tiny_skia::{LineCap, LineJoin, Stroke};
        let Some((&(x, y), rest)) = points.split_first() else {
            return;
        };
        let mut path = PathBuilder::new();
        path.move_to(x, y);
        for &(x, y) in rest {
            path.line_to(x, y);
        }
        if let Some(path) = path.finish() {
            let mut paint = Paint::default();
            paint.set_color(ink(color));
            let k = scale * self.scale;
            let transform =
                Transform::from_row(k, 0., 0., k, origin.0 * self.scale, origin.1 * self.scale);
            self.pixels.stroke_path(
                &path,
                &paint,
                &Stroke {
                    width: stroke,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Default::default()
                },
                transform,
                None,
            );
        }
    }
    fn glyph_advance(&self, ch: char, size: f32) -> (ttf_parser::GlyphId, f32) {
        let id = self.face.glyph_index(ch).unwrap_or(ttf_parser::GlyphId(0));
        let unit = size / f32::from(self.face.units_per_em());
        (
            id,
            f32::from(self.face.glyph_hor_advance(id).unwrap_or(0)) * unit,
        )
    }
    /// Logical width using the same face and advances as `label`, not the editor's fallback font.
    pub fn label_width(&self, text: &str, size: f32) -> f32 {
        text.chars().map(|ch| self.glyph_advance(ch, size).1).sum()
    }
    pub fn styled_width(&self, text: &str, family: &'static str, weight: u16, size: f32) -> f32 {
        crate::canvas::styled_width(text, family, weight, size)
    }
    pub fn styled_label(
        &mut self,
        text: &str,
        bounds: Rect,
        family: &'static str,
        weight: u16,
        size: f32,
        color: Color,
    ) {
        crate::canvas::styled_line(
            &mut self.pixels,
            self.scale,
            text,
            bounds,
            family,
            weight,
            size,
            color,
        );
    }
    /// Flatten only the affected physical pixels once, rather than fading each
    /// overlapping fill, stroke and glyph separately.
    pub fn with_opacity(&mut self, bounds: Rect, opacity: f32, paint: impl FnOnce(&mut Self)) {
        if opacity >= 1. {
            paint(self);
            return;
        }
        if opacity <= 0. {
            return;
        }
        let left = (bounds.x * self.scale).floor().max(0.) as u32;
        let top = (bounds.y * self.scale).floor().max(0.) as u32;
        let right = ((bounds.right() * self.scale).ceil() as u32).min(self.pixels.width());
        let bottom = ((bounds.bottom() * self.scale).ceil() as u32).min(self.pixels.height());
        if right <= left || bottom <= top {
            return;
        }
        let area =
            tiny_skia::IntRect::from_xywh(left as i32, top as i32, right - left, bottom - top)
                .unwrap();
        let Some(original) = self.pixels.clone_rect(area) else {
            return;
        };
        paint(self);
        let opacity = tiny_skia::PixmapPaint {
            opacity: 1. - opacity,
            ..Default::default()
        };
        self.pixels.draw_pixmap(
            left as i32,
            top as i32,
            original.as_ref(),
            &opacity,
            Transform::identity(),
            None,
        );
    }
    pub fn label(&mut self, text: &str, bounds: Rect, size: f32, color: Color) {
        let unit = size / f32::from(self.face.units_per_em());
        let width = self.label_width(text, size);
        let mut x = bounds.x + (bounds.width - width).max(0.) * 0.5;
        let baseline = bounds.y
            + (bounds.height + (self.face.ascender() as f32 + self.face.descender() as f32) * unit)
                * 0.5;
        let s = self.scale;
        for ch in text.chars() {
            let (id, advance) = self.glyph_advance(ch, size);
            if x + advance > bounds.x + bounds.width + 0.01 {
                break;
            }
            let mut path = Outline(PathBuilder::new());
            self.face.outline_glyph(id, &mut path);
            self.fill(
                path.0,
                color,
                Transform::from_row(unit * s, 0., 0., -unit * s, x * s, (baseline * s).round()),
            );
            x += advance;
        }
    }
}

/// Reusable toolbar with shared geometry for paint, hit testing and keyboard traversal.
#[derive(Default)]
pub struct ButtonBar {
    tree: LayoutTree,
    focus: FocusManager,
    labels: Vec<(String, bool)>,
    hovered: Option<String>,
    pressed: Option<String>,
}
impl ButtonBar {
    pub fn add(&mut self, id: &str, label: &str, bounds: Rect, primary: bool, enabled: bool) {
        self.tree.push(ComponentNode {
            id: id.into(),
            bounds,
            kind: ComponentKind::Button,
            focusable: true,
            disabled: !enabled,
        });
        self.labels.push((label.into(), primary));
        self.focus
            .sync(self.tree.focusable_ids().map(str::to_owned));
    }
    pub fn hover(&mut self, x: f32, y: f32) -> bool {
        let hit = self.tree.hit_test(x, y).map(|n| n.id.as_str());
        if self.hovered.as_deref() == hit {
            return false;
        }
        self.hovered = hit.map(str::to_owned);
        true
    }
    pub fn hovered(&self) -> Option<&str> {
        self.hovered.as_deref()
    }
    pub fn press(&mut self, x: f32, y: f32) {
        // A rebuilt toolbar may receive a press before the next cursor-move event.
        self.hover(x, y);
        self.focus.index = None;
        self.pressed.clone_from(&self.hovered);
    }
    pub fn release(&mut self) -> Option<String> {
        self.pressed
            .take()
            .filter(|id| Some(id) == self.hovered.as_ref())
    }
    pub fn cancel(&mut self) {
        self.pressed = None;
        self.hovered = None;
        self.focus.index = None;
    }
    pub fn tab(&mut self, reverse: bool) {
        if reverse {
            self.focus.focus_previous();
        } else {
            self.focus.focus_next();
        }
    }
    pub fn focused(&self) -> Option<&str> {
        self.focus.focused()
    }
    pub fn paint(&self, canvas: &mut Canvas<'_>, theme: ThemePalette) {
        for (node, (text, primary)) in self.tree.nodes.iter().zip(&self.labels) {
            let hovered = self.hovered.as_ref() == Some(&node.id);
            let pressed = hovered && self.pressed.as_ref() == Some(&node.id);
            let rect = node.bounds;
            if self.focused() == Some(node.id.as_str()) {
                canvas.rounded_rect(
                    Rect::new(rect.x - 3., rect.y - 3., rect.width + 6., rect.height + 6.),
                    9.,
                    theme.primary,
                );
            }
            let fill = if node.disabled {
                theme.surface_muted
            } else if pressed {
                theme.primary
            } else if hovered {
                theme.primary_action_hover
            } else if *primary {
                theme.primary_action
            } else {
                theme.background
            };
            let color = if node.disabled {
                Color(theme.text.0, theme.text.1, theme.text.2, 0.35)
            } else if hovered || *primary {
                theme.primary_action_text
            } else {
                theme.text
            };
            canvas.rounded_rect(rect, 6., fill);
            canvas.label(
                text,
                rect,
                if text == "+" || text == "−" {
                    21.
                } else {
                    14.
                },
                color,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn toolbar_skips_disabled_and_requires_matching_press_release() {
        let mut buttons = ButtonBar::default();
        for (index, id) in ["first", "disabled", "last"].iter().enumerate() {
            buttons.add(
                id,
                id,
                Rect::new(index as f32 * 50., 0., 40., 30.),
                false,
                index != 1,
            );
        }
        buttons.tab(true);
        assert_eq!(buttons.focused(), Some("last"));
        buttons.tab(true);
        assert_eq!(buttons.focused(), Some("first"));
        buttons.hover(60., 10.);
        assert_eq!(buttons.hovered(), None);
        buttons.hover(10., 10.);
        buttons.press(10., 10.);
        buttons.hover(110., 10.);
        assert_eq!(buttons.release(), None);
        buttons.press(110., 10.);
        assert_eq!(buttons.release().as_deref(), Some("last"));
        buttons.press(110., 10.);
        buttons.cancel();
        assert_eq!(buttons.release(), None);
        buttons.press(110., 10.);
        assert_eq!(buttons.release().as_deref(), Some("last"));
    }
}
