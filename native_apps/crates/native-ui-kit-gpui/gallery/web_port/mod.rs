//! Gallery-only bindings; the regular native component tree stays unmounted in this mode.
use super::Preview;
use crate as kit;
use gpui::{
    canvas, div, point, prelude::*, px, rgb, BoxShadow, Context, DispatchPhase, Div, FontWeight,
    MouseButton, MouseDownEvent, MouseExitEvent, MouseMoveEvent, MouseUpEvent, Pixels, Point,
    TextRun, Window,
};
use guyantools_native_ui_contract::gallery::{
    tree::{self, Ink, Kind as TreeKind, Scene},
    Gallery,
};
use guyantools_ui_tokens::ThemeMode;
use serde_json::json;

mod action;
mod effects;
mod foundation;
mod input;
mod layout;
mod row;
mod selection;
mod vectors;

fn tree_font_family(family: &'static str) -> &'static str {
    if family.eq_ignore_ascii_case("Inter") {
        "Segoe UI"
    } else {
        family
    }
}

fn tree_scene(window: &Window, gallery: &Gallery) -> Option<Scene> {
    let available = (f32::from(window.viewport_size().width) - 48.).clamp(0., 440.);
    tree::scene(
        gallery.component(),
        gallery.props(),
        available,
        |text, font| {
            let mut face = gpui::font(tree_font_family(font.family));
            face.weight = FontWeight(font.weight as f32);
            let run = TextRun {
                len: text.len(),
                font: face,
                color: gpui::black(),
                background_color: None,
                underline: None,
                strikethrough: None,
            };
            window
                .text_system()
                .shape_line(text.to_owned().into(), px(font.size), &[run], None)
                .width
                .into()
        },
    )
}

fn tree_color(theme: kit::GpuiTheme, ink: Ink) -> Option<gpui::Rgba> {
    Some(match ink {
        Ink::None => return None,
        Ink::Surface => rgb(theme.surface),
        Ink::MutedSurface => rgb(theme.surface_muted),
        Ink::Text => rgb(theme.text),
        Ink::Muted => rgb(theme.muted),
        Ink::Border => rgb(theme.border),
    })
}

fn tree_shadow(mode: ThemeMode, level: u8) -> BoxShadow {
    let mut shadow = foundation::thumb(mode);
    if level >= 2 {
        shadow.offset = point(px(0.), px(8.));
        shadow.blur_radius = px(24.);
    }
    shadow
}

fn tree_local_point(window: &Window, scene: &Scene, point: Point<Pixels>) -> (f32, f32) {
    let viewport = window.viewport_size();
    let origin_x = (f32::from(viewport.width) - scene.width) / 2.;
    let origin_y = (f32::from(viewport.height) - scene.height) / 2.;
    (f32::from(point.x) - origin_x, f32::from(point.y) - origin_y)
}

impl Preview {
    fn tree_pointer_move(&mut self, point: (f32, f32), cx: &mut Context<Self>) {
        let before = self.generated_tree_input.clone();
        self.generated_tree_input.pointer(Some(point));
        if self.generated_tree_input != before {
            cx.notify();
        }
    }

    fn tree_pointer_leave(&mut self, cx: &mut Context<Self>) {
        let before = self.generated_tree_input.clone();
        self.generated_tree_input.pointer(None);
        if self.generated_tree_input != before {
            cx.notify();
        }
    }

    fn tree_mouse(&mut self, point: (f32, f32), down: bool, cx: &mut Context<Self>) {
        let before = self.generated_tree_input.clone();
        self.generated_tree_input.pointer(Some(point));
        if let Some(index) = self.generated_tree_input.mouse(down) {
            self.gallery.dispatch("child", json!(index));
        }
        if self.generated_tree_input != before {
            cx.notify();
        }
    }

    pub(super) fn handle_tree_generated(
        &mut self,
        event: guyantools_native_ui_contract::gallery::input::Event,
        cx: &mut Context<Self>,
    ) {
        let before = self.generated_tree_input.clone();
        if let Some(index) = self.generated_tree_input.handle(event) {
            self.gallery.dispatch("child", json!(index));
        }
        if self.generated_tree_input != before {
            cx.notify();
        }
    }

    fn tree_view(&mut self, scene: Scene, mode: ThemeMode, cx: &Context<Self>) -> Div {
        self.generated_tree_input.set_scene(&scene);
        let theme = self.theme();
        let entity = cx.weak_entity();
        let down_scene = scene.clone();
        let up_scene = scene.clone();
        let down_out_scene = scene.clone();
        let up_out_scene = scene.clone();

        let mut root = div()
            .debug_selector(|| "#generated-tree".into())
            .relative()
            .track_focus(&self.generated_focus)
            .flex_none()
            .w(px(scene.width))
            .h(px(scene.height))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |s, event: &MouseDownEvent, w, cx| {
                    w.focus(&s.generated_focus);
                    s.tree_mouse(tree_local_point(w, &down_scene, event.position), true, cx);
                }),
            )
            .on_mouse_down_out(cx.listener(move |s, event: &MouseDownEvent, w, cx| {
                if event.button == MouseButton::Left {
                    w.focus(&s.generated_stage);
                    let point = tree_local_point(w, &down_out_scene, event.position);
                    s.generated_tree_input.pointer(Some(point));
                    s.generated_tree_input.mouse(true);
                    cx.notify();
                }
            }))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(move |s, event: &MouseUpEvent, w, cx| {
                    s.tree_mouse(tree_local_point(w, &up_scene, event.position), false, cx);
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(move |s, event: &MouseUpEvent, w, cx| {
                    let point = tree_local_point(w, &up_out_scene, event.position);
                    s.tree_mouse(point, false, cx);
                }),
            );

        let overlay = canvas(
            |_, _, _| (),
            move |bounds, _, window, _| {
                let view = entity.clone();
                window.on_mouse_event(move |event: &MouseMoveEvent, phase, _, cx| {
                    if phase == DispatchPhase::Capture {
                        let point = (
                            f32::from(event.position.x - bounds.origin.x),
                            f32::from(event.position.y - bounds.origin.y),
                        );
                        let _ = view.update(cx, |s, cx| s.tree_pointer_move(point, cx));
                    }
                });
                let view = entity.clone();
                window.on_mouse_event(move |_: &MouseExitEvent, phase, _, cx| {
                    if phase == DispatchPhase::Capture {
                        let _ = view.update(cx, |s, cx| s.tree_pointer_leave(cx));
                    }
                });
            },
        )
        .absolute()
        .left_0()
        .top_0()
        .size_full();
        root = root.child(overlay);

        let mut button_ordinal = 0usize;
        let items = scene
            .items
            .iter()
            .map(|item| {
                let ordinal = if matches!(item.kind, TreeKind::Button { .. }) {
                    let current = button_ordinal;
                    button_ordinal += 1;
                    current
                } else {
                    usize::MAX
                };
                match &item.kind {
                    TreeKind::Text { text, font } => div()
                        .absolute()
                        .left(px(item.x))
                        .top(px(item.y))
                        .w(px(item.width))
                        .h(px(item.height))
                        .flex()
                        .items_center()
                        .justify_start()
                        .whitespace_nowrap()
                        .font_family(tree_font_family(font.family))
                        .font_weight(FontWeight(font.weight as f32))
                        .text_size(px(font.size))
                        .text_color(tree_color(theme, font.ink).unwrap_or_else(|| rgb(theme.text)))
                        .child(text.clone())
                        .into_any_element(),
                    TreeKind::Rule => div()
                        .absolute()
                        .left(px(item.x))
                        .top(px(item.y))
                        .w(px(item.width))
                        .h(px(item.height))
                        .bg(rgb(theme.border))
                        .into_any_element(),
                    TreeKind::Box {
                        fill,
                        border,
                        radius,
                        shadow,
                    } => div()
                        .absolute()
                        .left(px(item.x))
                        .top(px(item.y))
                        .w(px(item.width))
                        .h(px(item.height))
                        .when_some(tree_color(theme, *fill), |element, color| element.bg(color))
                        .when(*border > 0., |element| {
                            element.border(px(*border)).border_color(rgb(theme.border))
                        })
                        .when(*radius > 0., |element| element.rounded(px(*radius)))
                        .when(*shadow > 0, |element| {
                            element.shadow(vec![tree_shadow(mode, *shadow)])
                        })
                        .into_any_element(),
                    TreeKind::Button {
                        label,
                        disabled,
                        index,
                    } => {
                        let visuals = self.generated_tree_input.visuals(ordinal);
                        let mut action = action::Action::new(action::Kind::GtButton);
                        action.size = action::Size::Sm;
                        action.variant = action::Variant::Secondary;
                        action.disabled = *disabled;
                        action.hovered = visuals.hovered;
                        action.pressed = visuals.pressed;
                        action.focused = visuals.focused;
                        action.label = label;
                        action.block_width = Some(item.width);
                        action
                            .element(("generated-tree-button", *index), mode, |_, _| {})
                            .absolute()
                            .left(px(item.x))
                            .top(px(item.y))
                            .debug_selector(|| format!("#generated-tree-button-{index}"))
                            .into_any_element()
                    }
                }
            })
            .collect::<Vec<_>>();
        root.children(items)
    }

    pub(super) fn generated_view(&mut self, window: &Window, cx: &mut Context<Self>) -> Div {
        let g = &self.gallery;
        let props = g.props();
        let mode = if g.is_dark() {
            ThemeMode::Dark
        } else {
            ThemeMode::Light
        };
        if tree::supports(g.component()) {
            if let Some(scene) = tree_scene(window, g) {
                return self.tree_view(scene, mode, cx);
            }
            return div().debug_selector(|| "#generated-tree".into());
        }
        let base = self
            .generated_target(cx)
            .debug_selector(|| "#generated-target".into());
        let visuals = self.generated_input.visuals(props);
        let reduced = props["reducedMotion"] == true || props["disabled"] == true;
        let now = std::time::Instant::now();
        let (press_progress, press_animating) = self.press_motion.frame(now, visuals.pressed as u8 as f32, reduced, foundation::PRESS_MS, foundation::SETTLE);
        let (hover_progress, hover_animating) = self.hover_motion.frame(now, visuals.hovered as u8 as f32, reduced, foundation::SWITCH_MS, foundation::SETTLE);
        if press_animating || hover_animating { window.request_animation_frame(); }
        let available = (f32::from(window.viewport_size().width) - 48.).max(0.);
        // The wrapper owns matching down/up pairs. A second dispatch from a
        // generated click (including GPUI keyboard clicks) would double-toggle.
        if let Some(mut button) = action::Action::from_story(g.component(), props, available) {
            button.hovered = visuals.hovered;
            button.pressed = visuals.pressed;
            button.press_progress = Some(press_progress);
            button.hover_progress = Some(hover_progress);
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
        mark.press_progress = Some(press_progress);
        mark.hover_progress = Some(hover_progress);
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
            _ => unreachable!("unsupported generated selection"),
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
