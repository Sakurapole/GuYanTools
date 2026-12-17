use super::foundation::Shadow;
use guyantools_native_ui_kit_wgpu::{Canvas, Rect};

impl Shadow {
    pub fn ring(&self, canvas: &mut Canvas, bounds: Rect, radius: f32) {
        canvas.rounded_border(
            bounds.inset(-self.spread),
            radius + self.spread,
            self.spread,
            self.color,
        );
    }
    pub fn pad(&self) -> f32 {
        self.x.abs().max(self.y.abs()) + self.blur
    }
    pub fn circle(&self, canvas: &mut Canvas, dot: Rect) {
        canvas.circle_shadow(
            dot.cx() + self.x,
            dot.cy() + self.y,
            dot.width / 2.,
            self.blur,
            self.color,
        );
    }
}
