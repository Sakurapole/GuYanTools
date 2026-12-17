use guyantools_native_ui_contract::gallery::Gallery;
use guyantools_native_ui_kit_wgpu::{
    Canvas, Rect, ThemeMode, ThemePalette, UiFont, WindowRenderer,
};
use winit::window::{CursorIcon, Window};

mod action;
mod effects;
mod foundation;
mod input;
mod layout;
mod row;
mod selection;
mod vectors;

#[derive(Default)]
pub struct Generated {
    font: Option<UiFont>,
    pub target: input::Target,
    motion: guyantools_native_ui_contract::gallery::SwitchMotion,
    animating: bool,
}
impl Generated {
    pub fn sync(&mut self, g: &Gallery) {
        self.target = input::Target::new(g.generated() && g.props()["disabled"] != true);
        if !g.generated() || !matches!(g.component(), "switch" | "setting-row") {
            self.motion = Default::default();
            self.animating = false;
        }
    }
    pub fn animating(&self) -> bool {
        self.animating
    }
    pub fn pointer(&mut self, w: &Window, point: Option<(f32, f32)>) {
        let prior = self.target.state;
        self.target.pointer(point);
        if self.target.state != prior {
            w.request_redraw();
        }
        self.cursor(w);
    }
    fn cursor(&self, w: &Window) {
        w.set_cursor(if self.target.inside() {
            CursorIcon::Pointer
        } else {
            CursorIcon::Default
        });
    }

    pub fn draw(
        &mut self,
        window: &Window,
        renderer: &mut WindowRenderer,
        g: &Gallery,
        mode: ThemeMode,
    ) {
        let size = window.inner_size();
        let scale = window.scale_factor() as f32;
        let (width, height) = (size.width as f32 / scale, size.height as f32 / scale);
        let theme = ThemePalette::from_mode(mode);
        let font = self
            .font
            .get_or_insert_with(|| UiFont::system().expect("Gallery needs a system font"));
        let Some(mut canvas) = Canvas::new(font, size.width, size.height, scale, theme.background)
        else {
            return;
        };
        let props = g.props();
        let kind = g.component();
        let visuals = self.target.state.visuals(props);
        let bounds = if let Some(mut button) =
            action::Action::from_story(kind, props, (width - 48.).max(0.))
        {
            button.hovered = visuals.hovered;
            button.pressed = visuals.pressed;
            button.focused = visuals.focused;
            let (w, h) = button.layout(mode).extent(&canvas);
            let (x, y) = ((width - w) / 2., (height - h) / 2.);
            let hit = button.paint(&mut canvas, mode, x, y);
            hit.click(x + w / 2., y + h / 2.).then_some(hit.bounds)
        } else {
            let mut mark = selection::Selection::from_props(props);
            mark.mode = mode;
            mark.hovered = visuals.hovered;
            mark.pressed = visuals.pressed;
            mark.focused = visuals.focused;
            let control = if kind == "setting-row" {
                "switch"
            } else {
                kind
            };
            if control == "switch" {
                let (progress, running) = self.motion.frame(
                    std::time::Instant::now(),
                    mark.checked,
                    props["reducedMotion"] == true || mark.disabled,
                    foundation::SWITCH_MS,
                    foundation::SETTLE,
                );
                mark.progress = Some(progress);
                self.animating = running;
            }
            let (w, h) = mark.extent(control).expect("supported generated selection");
            let label = if control == "switch" {
                ""
            } else {
                props["label"].as_str().unwrap_or_default()
            };
            let caption = mark.caption(control).filter(|_| !label.is_empty());
            let text = caption.as_ref().map_or(0., |s| {
                canvas
                    .styled_width(label, s.family, s.weight, s.size)
                    .ceil()
            });
            let total = w + caption.as_ref().map_or(0., |s| s.gap + text);
            let (x, y) = if kind == "setting-row" {
                layout::paint(&mut canvas, mode, props, width, height, (w, h))
            } else {
                ((width - total) / 2., (height - h) / 2.)
            };
            let (mx, my) = (x + w / 2., y + h / 2.);
            let next = match control {
                "checkbox" => mark
                    .checkbox(&mut canvas, theme, x, y, props["indeterminate"] == true)
                    .click(mx, my)
                    .map(|(checked, _)| checked),
                "radio" => mark.radio(&mut canvas, theme, x, y).click(mx, my),
                _ => mark.switch(&mut canvas, theme, x, y).click(mx, my),
            };
            if let Some(s) = caption {
                let mut ink = theme.text;
                ink.3 *= s.opacity;
                canvas.styled_label(
                    label,
                    Rect::new(x + w + s.gap, y, text, h),
                    s.family,
                    s.weight,
                    s.size,
                    ink,
                );
            }
            // A checked radio is still focusable; Gallery suppresses its no-op change.
            (next.is_some() || (control == "radio" && mark.checked && !mark.disabled))
                .then_some(Rect::new(x, y, total, h))
        };
        renderer.draw_canvas(&canvas);
        self.target.place(bounds);
        self.cursor(window);
        if visuals != self.target.state.visuals(props) {
            window.request_redraw();
        }
    }
}
