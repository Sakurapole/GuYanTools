use guyantools_native_ui_kit_wgpu::Rect;

/// All transforms use physical pixels so 1:1 remains exact at any DPI.
pub struct View {
    pub size: (u32, u32),
    area: Rect,
    fit: bool,
    offset: (f32, f32),
    pub scale: f32,
}
impl View {
    pub fn new(size: (u32, u32), area: Rect) -> Self {
        let mut view = Self {
            size,
            area,
            fit: true,
            offset: (0., 0.),
            scale: 1.,
        };
        view.reset(true);
        view
    }
    pub fn center(&self) -> (f32, f32) {
        (
            self.area.x + self.area.width * 0.5,
            self.area.y + self.area.height * 0.5,
        )
    }
    pub fn bounds(&self) -> Rect {
        let (cx, cy) = self.center();
        let w = self.size.0 as f32 * self.scale;
        let h = self.size.1 as f32 * self.scale;
        let x = cx + self.offset.0 - w * 0.5;
        let y = cy + self.offset.1 - h * 0.5;
        // Avoid sampling between adjacent texels when viewport and image parity differ.
        if self.scale == 1. {
            Rect::new(x.round(), y.round(), w, h)
        } else {
            Rect::new(x, y, w, h)
        }
    }
    pub fn resize(&mut self, area: Rect) {
        self.area = area;
        if self.fit {
            self.reset(true);
        }
    }
    pub fn reset(&mut self, fit: bool) {
        self.fit = fit;
        self.offset = (0., 0.);
        self.scale = if fit {
            (self.area.width.max(1.) / self.size.0 as f32)
                .min(self.area.height.max(1.) / self.size.1 as f32)
                .min(64.)
        } else {
            1.
        };
    }
    pub fn zoom(&mut self, anchor: (f32, f32), steps: f32) {
        if !steps.is_finite() || steps == 0. {
            return;
        }
        let scale = (self.scale * 1.2_f32.powf(steps)).clamp(self.scale.min(0.01), 64.);
        let ratio = scale / self.scale;
        if ratio == 1. {
            return;
        }
        let (x, y) = self.center();
        // Keep the same source pixel under the pointer.
        self.offset.0 += (anchor.0 - x - self.offset.0) * (1. - ratio);
        self.offset.1 += (anchor.1 - y - self.offset.1) * (1. - ratio);
        self.scale = scale;
        self.fit = false;
    }
    pub fn pan(&mut self, dx: f32, dy: f32) {
        if dx != 0. || dy != 0. {
            self.offset.0 += dx;
            self.offset.1 += dy;
            self.fit = false;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    const AREA: Rect = Rect {
        x: 0.,
        y: 52.,
        width: 600.,
        height: 400.,
    };
    #[test]
    fn fit_centers_both_axes_and_tracks_resize() {
        let mut v = View::new((1200, 400), AREA);
        assert_eq!(v.bounds(), Rect::new(0., 152., 600., 200.));
        v.resize(Rect::new(0., 52., 600., 100.));
        assert_eq!(v.bounds(), Rect::new(150., 52., 300., 100.));
    }
    #[test]
    fn zoom_preserves_pointer_after_pan_and_reset_clears_pan() {
        let mut v = View::new((1200, 400), AREA);
        v.pan(32., -24.);
        let pixel = |v: &View| {
            (
                (100. - v.bounds().x) / v.scale,
                (210. - v.bounds().y) / v.scale,
            )
        };
        let before = pixel(&v);
        v.zoom((100., 210.), 3.);
        assert!((pixel(&v).0 - before.0).abs() < 0.001 && (pixel(&v).1 - before.1).abs() < 0.001);
        v.reset(false);
        v.resize(Rect::new(0., 52., 800., 600.));
        assert_eq!(v.bounds(), Rect::new(-200., 152., 1200., 400.));
        v.reset(true);
        assert!((v.bounds().width - 800.).abs() < 0.001);
    }
    #[test]
    fn actual_size_aligns_odd_dimensions_to_physical_pixels() {
        let mut v = View::new((301, 203), AREA);
        v.reset(false);
        assert_eq!(v.bounds(), Rect::new(150., 151., 301., 203.));
    }
    #[test]
    fn zoom_is_bounded_even_for_extreme_input() {
        let mut v = View::new((1, 1), AREA);
        v.zoom(v.center(), -9999.);
        assert_eq!(v.scale, 0.01);
        v.zoom(v.center(), 9999.);
        assert_eq!(v.scale, 64.);
        v.zoom(v.center(), f32::NAN);
        assert_eq!(v.scale, 64.);
    }
}
