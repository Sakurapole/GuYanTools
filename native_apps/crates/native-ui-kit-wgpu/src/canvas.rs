use crate::{Color, Rect, ThemePalette};
use std::{cell::RefCell, collections::HashMap};
use tiny_skia::{FillRule, LineCap, LineJoin, Paint, Path, PathBuilder, Pixmap, Stroke, Transform};

pub fn rect(x: f32, y: f32, width: f32, height: f32) -> Rect {
    Rect {
        x,
        y,
        width: width.max(0.),
        height: height.max(0.),
    }
}
impl Rect {
    pub fn cx(self) -> f32 {
        self.x + self.width * 0.5
    }
    pub fn cy(self) -> f32 {
        self.y + self.height * 0.5
    }
    pub fn right(self) -> f32 {
        self.x + self.width
    }
    pub fn bottom(self) -> f32 {
        self.y + self.height
    }
    pub fn inset(self, n: f32) -> Self {
        rect(
            self.x + n,
            self.y + n,
            self.width - 2. * n,
            self.height - 2. * n,
        )
    }
    pub fn center(self, w: f32, h: f32) -> Self {
        rect(self.cx() - w / 2., self.cy() - h / 2., w, h)
    }
    pub fn sub(self, x: f32, y: f32, w: f32, h: f32) -> Self {
        rect(self.x + x, self.y + y, w, h)
    }
    pub fn row(self, y: f32, h: f32) -> Self {
        self.sub(0., y, self.width, h)
    }
}
impl Color {
    pub fn alpha(self, a: f32) -> Self {
        Self(self.0, self.1, self.2, a.clamp(0., 1.))
    }
    fn sk(self) -> tiny_skia::Color {
        tiny_skia::Color::from_rgba(self.0, self.1, self.2, self.3)
            .unwrap_or(tiny_skia::Color::TRANSPARENT)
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
struct Glyph {
    width: f32,
    units: f32,
    path: Option<Path>,
}
struct Fonts {
    db: fontdb::Database,
    families: Vec<fontdb::ID>,
    cache: HashMap<(Option<fontdb::ID>, char), Glyph>,
    bindings: HashMap<(&'static str, u16), Option<fontdb::ID>>,
}
impl Fonts {
    fn new() -> Self {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        let mut families = vec![];
        for family in [
            "Inter",
            "Segoe UI",
            "Helvetica Neue",
            "DejaVu Sans",
            "Microsoft YaHei UI",
            "Microsoft YaHei",
            "PingFang SC",
            "Noto Sans CJK SC",
            "Segoe UI Symbol",
            "Arial Unicode MS",
            "Arial",
        ] {
            if let Some(id) = db.query(&fontdb::Query {
                families: &[fontdb::Family::Name(family)],
                ..Default::default()
            }) {
                families.push(id)
            }
        }
        if families.is_empty() {
            families.extend(db.faces().take(4).map(|f| f.id))
        }
        Self {
            db,
            families,
            cache: HashMap::new(),
            bindings: HashMap::new(),
        }
    }
    fn requested(&mut self, family: &'static str, weight: u16) -> Option<fontdb::ID> {
        *self.bindings.entry((family, weight)).or_insert_with(|| {
            self.db.query(&fontdb::Query {
                families: &[fontdb::Family::Name(family)],
                weight: fontdb::Weight(weight),
                ..Default::default()
            })
        })
    }
    fn glyph(&mut self, id: Option<fontdb::ID>, ch: char) -> &Glyph {
        if self.cache.len() > 8192 {
            self.cache.clear()
        }
        self.cache.entry((id, ch)).or_insert_with(|| {
            for face in id.into_iter().chain(self.families.iter().copied()) {
                let glyph = self.db.with_face_data(face, |data, index| {
                    let font = ttf_parser::Face::parse(data, index).ok()?;
                    let gid = font.glyph_index(ch)?;
                    let units = font.units_per_em() as f32;
                    let width = font.glyph_hor_advance(gid)? as f32 / units;
                    let mut pen = Outline(PathBuilder::new());
                    font.outline_glyph(gid, &mut pen);
                    Some(Glyph {
                        units,
                        width,
                        path: pen.0.finish(),
                    })
                });
                if let Some(Some(g)) = glyph {
                    return g;
                }
            }
            Glyph {
                units: 1.,
                width: 0.6,
                path: None,
            }
        })
    }
}
thread_local! {static FONTS:RefCell<Fonts>=RefCell::new(Fonts::new());}
pub fn measure(s: &str, size: f32) -> f32 {
    FONTS.with_borrow_mut(|f| s.chars().map(|ch| f.glyph(None, ch).width * size).sum())
}

// Generated controls must use the same resolved face and per-glyph fallbacks for
// layout and painting. Keep the original kit's system-font API unchanged.
pub(super) fn styled_width(text: &str, family: &'static str, weight: u16, size: f32) -> f32 {
    FONTS.with_borrow_mut(|fonts| {
        let face = fonts.requested(family, weight);
        text.chars()
            .map(|ch| fonts.glyph(face, ch).width * size)
            .sum()
    })
}
pub(super) fn styled_line(
    pixels: &mut Pixmap,
    scale: f32,
    text: &str,
    bounds: Rect,
    family: &'static str,
    weight: u16,
    size: f32,
    color: Color,
) {
    let width = styled_width(text, family, weight, size);
    let mut x = bounds.x + (bounds.width - width).max(0.) / 2.;
    let baseline = ((bounds.cy() + size * 0.35) * scale).round();
    let mut paint = Paint::default();
    paint.set_color(color.sk());
    FONTS.with_borrow_mut(|fonts| {
        let face = fonts.requested(family, weight);
        for ch in text.chars() {
            let glyph = fonts.glyph(face, ch);
            let advance = glyph.width * size;
            if x + advance > bounds.right() + 0.01 {
                break;
            }
            if let Some(path) = &glyph.path {
                let k = size * scale / glyph.units;
                pixels.fill_path(
                    path,
                    &paint,
                    FillRule::Winding,
                    Transform::from_row(k, 0., 0., -k, x * scale, baseline),
                    None,
                );
            }
            x += advance;
        }
    });
}

pub struct Canvas {
    pub pixels: Pixmap,
    pub area: Rect,
    pub t: ThemePalette,
    pub opacity: f32,
    pub family: Option<fontdb::ID>,
    scale: f32,
}
impl Canvas {
    pub fn new(w: u32, h: u32, scale: f32, t: ThemePalette) -> Self {
        let mut pixels = Pixmap::new(w, h).expect("valid viewport size");
        pixels.fill(t.background.sk());
        Self {
            pixels,
            area: rect(0., 0., w as f32 / scale, h as f32 / scale),
            scale,
            t,
            opacity: 1.,
            family: None,
        }
    }
    pub fn font(&mut self, name: &str) {
        self.family = FONTS.with_borrow(|f| {
            f.db.query(&fontdb::Query {
                families: &[fontdb::Family::Name(name)],
                ..Default::default()
            })
        })
    }
    fn paint(&self, c: Color) -> Paint<'static> {
        let mut p = Paint::default();
        p.set_color(c.alpha(c.3 * self.opacity).sk());
        p
    }
    fn shape(&mut self, path: &Path, c: Color, stroke: f32) {
        let transform = Transform::from_scale(self.scale, self.scale);
        let paint = self.paint(c);
        if stroke > 0. {
            self.pixels.stroke_path(
                path,
                &paint,
                &Stroke {
                    width: stroke,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Default::default()
                },
                transform,
                None,
            )
        } else {
            self.pixels
                .fill_path(path, &paint, FillRule::Winding, transform, None)
        }
    }
    pub fn round(&mut self, r: Rect, rad: f32, c: Color) {
        self.box_path(r, rad, c, 0.)
    }
    pub fn border(&mut self, r: Rect, rad: f32, c: Color) {
        self.box_path(r.inset(0.5), rad, c, 1.)
    }
    fn box_path(&mut self, r: Rect, rad: f32, c: Color, stroke: f32) {
        if r.width <= 0. || r.height <= 0. || c.3 == 0. {
            return;
        }
        let (x, y, z, b) = (r.x, r.y, r.right(), r.bottom());
        let a = rad.min(r.width / 2.).min(r.height / 2.);
        let mut p = PathBuilder::new();
        p.move_to(x + a, y);
        p.line_to(z - a, y);
        p.quad_to(z, y, z, y + a);
        p.line_to(z, b - a);
        p.quad_to(z, b, z - a, b);
        p.line_to(x + a, b);
        p.quad_to(x, b, x, b - a);
        p.line_to(x, y + a);
        p.quad_to(x, y, x + a, y);
        p.close();
        if let Some(path) = p.finish() {
            self.shape(&path, c, stroke)
        }
    }
    pub fn circle(&mut self, x: f32, y: f32, r: f32, c: Color) {
        if let Some(path) = PathBuilder::from_circle(x, y, r) {
            self.shape(&path, c, 0.)
        }
    }
    pub fn line(&mut self, pts: &[(f32, f32)], width: f32, c: Color) {
        let Some(&(x, y)) = pts.first() else { return };
        let mut p = PathBuilder::new();
        p.move_to(x, y);
        for &(x, y) in &pts[1..] {
            p.line_to(x, y)
        }
        if width == 0. {
            p.close()
        }
        if let Some(path) = p.finish() {
            self.shape(&path, c, width)
        }
    }
    pub fn arc(&mut self, r: Rect, start: f32, end: f32, width: f32, c: Color) {
        let points = (0..=80)
            .map(|i| {
                let a = start + (end - start) * i as f32 / 80.;
                (
                    r.cx() + r.width / 2. * a.cos(),
                    r.cy() + r.height / 2. * a.sin(),
                )
            })
            .collect::<Vec<_>>();
        self.line(&points, width, c)
    }
    pub fn panel(&mut self, r: Rect, radius: f32, floating: bool) {
        if floating {
            for i in 1..=10 {
                let mut shadow = r.inset(-(i as f32));
                shadow.y += 5.;
                self.round(shadow, radius + i as f32, Color(0., 0.07, 0.14, 0.012))
            }
        }
        self.round(r, radius, self.t.surface);
        self.border(r, radius, self.t.border)
    }
    pub fn text(&mut self, r: Rect, s: &str, size: f32, c: Color, center: bool) {
        let paint = self.paint(c);
        FONTS.with_borrow_mut(|fonts| {
            let mut w = 0.;
            let mut chars = Vec::new();
            for ch in s.chars() {
                let width = fonts.glyph(self.family, ch).width * size;
                if w + width > r.width {
                    let dot = fonts.glyph(self.family, '…').width * size;
                    while w + dot > r.width {
                        if let Some((_, prev)) = chars.pop() {
                            w -= prev
                        } else {
                            return;
                        }
                    }
                    chars.push(('…', dot));
                    w += dot;
                    break;
                }
                w += width;
                chars.push((ch, width));
            }
            let mut x = if center { r.cx() - w / 2. } else { r.x };
            let y = ((r.cy() + size * 0.35) * self.scale).round();
            for (ch, width) in chars {
                let glyph = fonts.glyph(self.family, ch);
                if let Some(path) = &glyph.path {
                    let scale = size * self.scale / glyph.units;
                    let transform = Transform::from_row(scale, 0., 0., -scale, x * self.scale, y);
                    self.pixels
                        .fill_path(path, &paint, FillRule::Winding, transform, None);
                }
                x += width;
            }
        });
    }
    pub fn label(&mut self, r: Rect, s: &str) {
        self.text(r, s, 14., self.t.text, false)
    }
    pub fn muted(&mut self, r: Rect, s: &str) {
        self.text(r, s, 13., self.t.text.alpha(0.65), false)
    }
    pub fn center(&mut self, r: Rect, s: &str) {
        self.text(r, s, 14., self.t.text, true)
    }
}
