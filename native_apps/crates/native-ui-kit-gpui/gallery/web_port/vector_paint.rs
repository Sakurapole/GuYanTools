use super::vectors::Icon;
use gpui::{
    point, px, Bounds, FillOptions, PathBuilder, PathStyle, Pixels, Rgba, StrokeOptions, Window,
};

impl Icon {
    fn path(&self, bounds: Bounds<Pixels>, fill: bool) -> PathBuilder {
        let scale = f32::from(bounds.size.width) / self.view;
        let at = |(x, y)| bounds.origin + point(px(x * scale), px(y * scale));
        let style = if fill {
            PathStyle::Fill(FillOptions::non_zero())
        } else {
            // Cap miters at the stroke radius. The round joins are painted below.
            PathStyle::Stroke(
                StrokeOptions::default()
                    .with_line_width(self.stroke * scale)
                    .with_miter_limit(1.),
            )
        };
        let mut builder = PathBuilder::default().with_style(style);
        for line in self.paths {
            builder.move_to(at(line[0]));
            for p in &line[1..] {
                builder.line_to(at(*p));
            }
            if fill {
                builder.close();
            }
        }
        builder
    }

    pub(super) fn paint(&self, bounds: Bounds<Pixels>, window: &mut Window, ink: Rgba) {
        if self.fill {
            if let Ok(path) = self.path(bounds, true).build() {
                window.paint_path(path, ink);
            }
        }
        if self.stroke > 0. {
            if let Ok(path) = self.path(bounds, false).build() {
                window.paint_path(path, ink);
            }
            let scale = f32::from(bounds.size.width) / self.view;
            let diameter = px(self.stroke * scale);
            let radius = diameter / 2.;
            for &(x, y) in self.paths.iter().copied().flatten() {
                let top = bounds.origin + point(px(x * scale) - radius, px(y * scale) - radius);
                let disc = Bounds::new(top, gpui::size(diameter, diameter));
                window.paint_quad(gpui::fill(disc, ink).corner_radii(radius));
            }
        }
    }
}

#[gpui::test]
async fn tessellates_and_paints_registered_paths(cx: &mut gpui::TestAppContext) {
    use gpui::Styled;
    let window = cx.add_empty_window();
    let bounds = Bounds::new(point(px(5.), px(6.)), gpui::size(px(16.), px(16.)));
    for key in [
        "moon",
        "align-left",
        "folder",
        "+",
        "-",
        "check",
        "close",
        "arrow-right",
    ] {
        let icon = super::vectors::icon(key).unwrap();
        if icon.fill {
            icon.path(bounds, true).build().unwrap();
        }
        if icon.stroke > 0. {
            icon.path(bounds, false).build().unwrap();
        }
        window.draw(bounds.origin, bounds.size, |_, _| {
            gpui::canvas(
                |_, _, _| (),
                move |b, _, w, _| {
                    assert_eq!(b, bounds);
                    icon.paint(b, w, gpui::rgb(0x192338));
                },
            )
            .size_full()
        });
    }
    assert!(super::vectors::icon("<svg/>").is_none());
}
