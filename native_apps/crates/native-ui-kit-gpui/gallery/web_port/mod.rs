//! Gallery-only bindings; the regular native component tree stays unmounted in this mode.
use super::Preview;
use crate as kit;
use gpui::{div, prelude::*, px, Context, Div, Window};
use guyantools_ui_tokens::ThemeMode;

mod action;
mod effects;
mod foundation;
mod input;
mod layout;
mod row;
mod selection;
mod vectors;

impl Preview {
    pub(super) fn generated_view(&mut self, window: &Window, cx: &mut Context<Self>) -> Div {
        let g = &self.gallery;
        let props = g.props();
        let mode = if g.is_dark() {
            ThemeMode::Dark
        } else {
            ThemeMode::Light
        };
        let base = self
            .generated_target(cx)
            .debug_selector(|| "#generated-target".into());
        let visuals = self.generated_input.visuals(props);
        let available = (f32::from(window.viewport_size().width) - 48.).max(0.);
        // The wrapper owns matching down/up pairs. A second dispatch from a
        // generated click (including GPUI keyboard clicks) would double-toggle.
        if let Some(mut button) = action::Action::from_story(g.component(), props, available) {
            button.hovered = visuals.hovered;
            button.pressed = visuals.pressed;
            button.focused = visuals.focused;
            return base.child(
                button
                    .element("generated-action", mode, |_, _| {})
                    .debug_selector(|| "#generated-action".into()),
            );
        }
        let mut mark = selection::Selection::from_props(props);
        mark.mode = mode;
        mark.hovered = visuals.hovered;
        mark.pressed = visuals.pressed;
        mark.focused = visuals.focused;
        if matches!(g.component(), "switch" | "setting-row") {
            let (position, animating) = self.switch_motion.frame(
                std::time::Instant::now(),
                mark.checked,
                props["reducedMotion"] == true || mark.disabled,
                foundation::SWITCH_MS,
                foundation::SETTLE,
            );
            mark.progress = Some(position);
            if animating {
                window.request_animation_frame();
            }
        }
        let theme = self.theme();
        let control = match g.component() {
            "switch" | "setting-row" => mark.switch("generated-switch", theme, |_, _, _| {}),
            "radio" => mark.radio("generated-radio", theme, |_, _, _| {}),
            "checkbox" => mark.checkbox(
                "generated-checkbox",
                theme,
                props["indeterminate"] == true,
                |_, _, _, _| {},
            ),
            _ => unreachable!("unsupported generated story"),
        };
        let base = base.child(control.debug_selector(|| "#generated-mark".into()));
        if g.component() == "setting-row" {
            return layout::element(mode, props, available, base);
        }
        let label = props["label"].as_str().unwrap_or_default();
        base.when_some(
            mark.caption(g.component()).filter(|_| !label.is_empty()),
            |d, style| {
                d.gap(px(style.gap)).child(
                    div()
                        .id("generated-label")
                        .debug_selector(|| "#generated-label".into())
                        .font_family(style.family)
                        .font_weight(gpui::FontWeight(style.weight as f32))
                        .text_size(px(style.size))
                        .child(label.to_owned())
                        .opacity(style.opacity),
                )
            },
        )
    }
}
