use super::action::Action;
use super::kit::ThemeMode;
use super::vectors;
use gpui::{div, prelude::*, px, App, Div, ElementId, FontWeight, Rgba, Stateful, Window};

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
    pub fill: Rgba,
    pub stroke: Rgba,
    pub ink: Rgba,
}

impl Action<'_> {
    pub fn element(
        self,
        id: impl Into<ElementId>,
        mode: ThemeMode,
        clicked: impl Fn(&mut Window, &mut App) + 'static,
    ) -> Stateful<Div> {
        let m = self.layout(mode);
        let icon_size = m.icon * m.content_scale * m.icon_scale;
        let icon = |text: &str| {
            let slot = div()
                .flex()
                .flex_none()
                .items_center()
                .justify_center()
                .size(px(m.icon))
                .text_size(px(icon_size));
            let Some(icon) = vectors::icon(text) else {
                return slot.child(text.to_owned());
            };
            let ink = m.ink;
            slot.child(
                gpui::canvas(
                    |_, _, _| (),
                    move |bounds, _, window, _| icon.paint(bounds, window, ink),
                )
                .size(px(icon_size)),
            )
        };
        let surface = div()
            .relative()
            .top(px(m.offset_y))
            .flex()
            .flex_none()
            .items_center()
            .justify_center()
            .whitespace_nowrap()
            .font_family(m.family)
            .when_some(m.width, |d, w| d.w(px(w)))
            .h(px(m.height))
            .gap(px(m.gap))
            .px(px(m.padding))
            .rounded(px(m.radius))
            .when(self.focused && !self.disabled, |el| {
                el.child(super::effects::ring(mode, m.radius))
            })
            .bg(m.fill)
            .border_1()
            .border_color(m.stroke)
            .text_color(m.ink)
            .opacity(m.opacity)
            .when(!m.prefix.is_empty(), |d| d.child(icon(m.prefix)))
            .when(!m.label.is_empty(), |d| {
                // Reserve the unscaled text width even during a press.
                let label = |scale| {
                    div()
                        .text_size(px(m.font * scale))
                        .font_weight(FontWeight(m.weight as f32))
                        .child(m.label.to_owned())
                };
                if m.content_scale == 1. {
                    d.child(label(1.))
                } else {
                    d.child(
                        div().relative().child(label(1.).opacity(0.)).child(
                            div()
                                .absolute()
                                .top_0()
                                .bottom_0()
                                .left_0()
                                .right_0()
                                .flex()
                                .items_center()
                                .justify_center()
                                .child(label(m.content_scale)),
                        ),
                    )
                }
            })
            .when(!m.suffix.is_empty(), |d| d.child(icon(m.suffix)));
        // Keep the hit surface stationary while its content lifts on hover.
        div()
            .id(id)
            .flex()
            .flex_none()
            .child(surface)
            .when(!self.disabled, |d| {
                d.cursor_pointer().on_click(move |_, w, cx| clicked(w, cx))
            })
    }
}
