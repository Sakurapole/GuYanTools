use super::vectors::Icon;
use guyantools_native_ui_kit_wgpu::{Canvas, Color};

impl Icon {
    pub(super) fn paint(&self, canvas: &mut Canvas, origin: (f32, f32), size: f32, ink: Color) {
        let scale = size / self.view;
        if self.fill {
            let at = |(x, y)| (origin.0 + x * scale, origin.1 + y * scale);
            // Canvas::polygon accepts one winding contour. Bridge additional
            // contours in both directions, so the bridges add zero winding and
            // an oppositely wound inner contour still cuts out a hole.
            let anchor = at(self.paths[0][0]);
            let mut polygon = Vec::new();
            for line in self.paths {
                polygon.extend(line.iter().copied().map(at));
                polygon.push(at(line[0]));
                polygon.push(anchor);
            }
            canvas.polygon(&polygon, ink);
        }
        if self.stroke > 0. {
            for line in self.paths {
                canvas.stroke_line(line, origin, scale, self.stroke, ink);
            }
        }
    }
}

#[test]
fn paints_solid_crescent_open_folder_and_compound_contours_at_scale() {
    use guyantools_native_ui_kit_wgpu::UiFont;
    let font = UiFont::system().unwrap();
    let white = Color(1., 1., 1., 1.);
    let black = Color(0., 0., 0., 1.);
    let mut canvas = Canvas::new(&font, 256, 64, 2., white).unwrap();
    for (key, left) in [("moon", 0.), ("folder", 32.), ("align-left", 64.)] {
        super::vectors::icon(key)
            .unwrap()
            .paint(&mut canvas, (left, 0.), 32., black);
    }
    Icon {
        view: 16.,
        fill: true,
        stroke: 0.,
        paths: &[
            &[(1., 1.), (15., 1.), (15., 15.), (1., 15.)],
            &[(4., 4.), (4., 12.), (12., 12.), (12., 4.)],
        ],
    }
    .paint(&mut canvas, (96., 0.), 32., black);
    let red = |x: usize, y: usize| canvas.rgba()[4 * (256 * y + x)];
    assert_eq!(red(18, 32), 0);
    assert_eq!(red(43, 20), 255);
    assert_eq!(red(64 + 8, 28), 0);
    assert_eq!(red(64 + 32, 40), 255);
    for y in [21, 36, 49] {
        assert_eq!(red(128 + 24, y), 0);
    }
    assert_eq!(red(128 + 24, 29), 255);
    assert_eq!(red(192 + 8, 32), 0);
    assert_eq!(red(192 + 32, 32), 255);
}
