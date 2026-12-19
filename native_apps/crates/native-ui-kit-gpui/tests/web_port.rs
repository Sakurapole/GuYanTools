#[path = "../gallery/web_port/action.rs"]
mod action;
#[path = "../gallery/web_port/effects.rs"]
mod effects;
#[path = "../gallery/web_port/foundation.rs"]
mod foundation;
#[path = "../gallery/web_port/row.rs"]
mod row;
#[path = "../gallery/web_port/selection.rs"]
mod selection;
#[path = "../gallery/web_port/vectors.rs"]
mod vectors;

use action::{Action, Kind, Size, Variant};
use gpui::{div, prelude::*, Context, Modifiers, TestAppContext, Window};
use guyantools_native_ui_kit_gpui as kit;
use guyantools_native_ui_kit_gpui::{theme_tokens, ThemeMode};
use selection::Selection;

#[test]
fn native_input_preview_flags_respect_disabled_and_reduced_motion() {
    let props = serde_json::json!({"hovered":true, "pressed":true, "focused":true});
    let mark = Selection::from_props(&props);
    assert!(mark.hovered && mark.pressed && mark.focused);
    for kind in ["button", "icon-button"] {
        let mut button = Action::from_story(kind, &props, 240.).unwrap();
        assert!(button.hovered && button.pressed && button.focused);
        let pressed = button.layout(ThemeMode::Light);
        if kind == "button" {
            assert!(pressed.content_scale < 1.);
        } else {
            assert!(pressed.icon_scale < 1.);
        }
        button.pressed = false;
        assert!(button.layout(ThemeMode::Light).offset_y < 0.);
        for disabled in [false, true] {
            button.disabled = disabled;
            button.reduced_motion = !disabled;
            for pressed in [false, true] {
                button.pressed = pressed;
                let layout = button.layout(ThemeMode::Dark);
                assert_eq!(
                    (layout.offset_y, layout.content_scale, layout.icon_scale),
                    (0., 1., 1.)
                );
            }
        }
    }
}

#[test]
fn captions_and_motion_use_the_generated_style() {
    let disabled = Selection::from_props(&serde_json::json!({"size":"sm","disabled":true}));
    let text = disabled.caption("checkbox").unwrap();
    assert!(text.gap > 0. && text.size > 0. && text.opacity < 1.);
    assert!(text.weight > 0 && !text.family.is_empty());
    assert!(disabled.caption("switch").is_none());
    assert!(foundation::SWITCH_MS > 0 && foundation::SETTLE[1] > 0.);
    assert_ne!(
        foundation::focus(ThemeMode::Light).color,
        foundation::focus(ThemeMode::Dark).color
    );
}
use std::{cell::Cell, rc::Rc};

struct Preview {
    control: Selection,
    toggle: Rc<Cell<Option<bool>>>,
    select: Rc<Cell<Option<bool>>>,
    check: Rc<Cell<Option<(bool, bool)>>>,
    mixed: bool,
}

impl Render for Preview {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let theme = theme_tokens(if self.control.small {
            ThemeMode::Light
        } else {
            ThemeMode::Dark
        });
        let toggle = self.toggle.clone();
        let select = self.select.clone();
        let check = self.check.clone();
        div()
            .flex()
            .child(
                self.control
                    .switch("switch", theme, move |v, _, _| toggle.set(Some(v)))
                    .debug_selector(|| "#switch".into()),
            )
            .child(
                self.control
                    .radio("radio", theme, move |v, _, _| select.set(Some(v)))
                    .debug_selector(|| "#radio".into()),
            )
            .child(
                self.control
                    .checkbox("check", theme, self.mixed, move |v, m, _, _| {
                        check.set(Some((v, m)))
                    })
                    .debug_selector(|| "#check".into()),
            )
    }
}

#[gpui::test]
async fn generated_elements_have_layout_and_controlled_clicks(cx: &mut TestAppContext) {
    let mut regular = None;
    for small in [false, true] {
        for checked in [false, true] {
            for disabled in [false, true] {
                for mixed in [false, true] {
                    let toggle = Rc::new(Cell::new(None));
                    let select = Rc::new(Cell::new(None));
                    let check = Rc::new(Cell::new(None));
                    let (_, window) = cx.add_window_view(|_, _| Preview {
                        control: Selection {
                            small,
                            checked,
                            disabled,
                            ..Selection::from_props(&serde_json::Value::Null)
                        },
                        toggle: toggle.clone(),
                        select: select.clone(),
                        check: check.clone(),
                        mixed,
                    });
                    let track = window.debug_bounds("#switch").unwrap();
                    let radio = window.debug_bounds("#radio").unwrap();
                    let mark = window.debug_bounds("#check").unwrap();
                    assert!(mark.size.width > gpui::px(0.) && mark.size.width == mark.size.height);
                    assert!(track.size.width > radio.size.width);
                    assert_eq!(
                        track.size.width < *regular.get_or_insert(track.size.width),
                        small
                    );
                    window.simulate_click(track.center(), Modifiers::none());
                    window.simulate_click(radio.center(), Modifiers::none());
                    window.simulate_click(mark.center(), Modifiers::none());
                    assert_eq!(check.get(), (!disabled).then_some((!checked, false)));
                    assert_eq!(toggle.get(), (!disabled).then_some(!checked));
                    assert_eq!(select.get(), (!disabled && !checked).then_some(true));
                }
            }
        }
    }
}

struct Buttons(Action<'static>, Rc<Cell<u32>>);
impl Render for Buttons {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let button = |label, selector: &'static str| {
            let count = self.1.clone();
            Action { label, ..self.0 }
                .element(selector, ThemeMode::Dark, move |_, _| {
                    count.set(count.get() + 1)
                })
                .debug_selector(move || selector.into())
        };
        div()
            .flex()
            .flex_col()
            .items_start()
            .child(button("", "#icon"))
            .child(button("Save", "#label"))
            .child(button("Save changes to the workspace", "#long"))
    }
}

#[gpui::test]
async fn one_row_handles_both_button_types(cx: &mut TestAppContext) {
    let props = serde_json::json!({"label":"Preview","icon":"+","shape":"circle","disabled":true});
    let mapped = Action::from_story("icon-button", &props, 600.).unwrap();
    assert_eq!(mapped.prefix, "+");
    assert_eq!(mapped.variant, Variant::Ghost);
    assert!(mapped.circle && mapped.disabled && Selection::from_props(&props).disabled);
    for kind in [Kind::GtButton, Kind::GtIconButton] {
        for (size, variant, disabled) in [
            (Size::Sm, Variant::Ghost, false),
            (Size::Md, Variant::Secondary, true),
            (Size::Lg, Variant::Danger, false),
            (Size::Md, Variant::Primary, false),
        ] {
            let action = Action {
                size,
                variant,
                active: true,
                disabled,
                circle: true,
                prefix: "+",
                suffix: "-",
                ..Action::new(kind)
            };
            let count = Rc::new(Cell::new(0));
            let (_, window) = cx.add_window_view(|_, _| Buttons(action, count.clone()));
            let icon = window.debug_bounds("#icon").unwrap();
            let label = window.debug_bounds("#label").unwrap();
            let long = window.debug_bounds("#long").unwrap();
            if kind == Kind::GtIconButton {
                assert_eq!(icon.size.width, icon.size.height);
            }
            assert!(long.size.width > label.size.width && label.size.width > icon.size.width);
            for rect in [icon, label, long] {
                window.simulate_click(rect.center(), Modifiers::none());
            }
            assert_eq!(count.get(), if disabled { 0 } else { 3 });
        }
    }
}

#[path = "../gallery/web_port/layout.rs"]
mod layout;

struct Nested(f32, Rc<Cell<bool>>);
impl Render for Nested {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let props = serde_json::json!({"label":"Automatic synchronization of all recent workspace settings", "hint":"Sync recent configuration", "value":0});
        let checked = self.1.clone();
        let mark = Selection::from_props(&props)
            .switch(
                "nested-switch",
                theme_tokens(ThemeMode::Light),
                move |next, _, _| checked.set(next),
            )
            .debug_selector(|| "#nested-switch".into());
        layout::element(ThemeMode::Light, &props, self.0, mark).debug_selector(|| "#row".into())
    }
}

#[gpui::test]
async fn nested_layout_shrinks_the_column_without_moving_the_trailing_control(
    cx: &mut TestAppContext,
) {
    for width in [240., 440.] {
        let checked = Rc::new(Cell::new(false));
        let (_, window) = cx.add_window_view(|_, _| Nested(width, checked.clone()));
        let row = window.debug_bounds("#row").unwrap();
        let switch = window.debug_bounds("#nested-switch").unwrap();
        assert_eq!(row.size.width, gpui::px(width));
        assert!(
            (f32::from(switch.right() - row.right())).abs() < 1.,
            "{row:?} {switch:?}"
        );
        window.simulate_click(row.center(), Modifiers::none());
        assert!(!checked.get());
        window.simulate_click(switch.center(), Modifiers::none());
        assert!(checked.get());
    }
}


#[test]
fn generated_press_and_hover_motion_interpolates_without_moving_hit_layout() {
    let props = serde_json::json!({"label":"Save","hovered":true,"pressed":true});
    let mut button = Action::from_story("button", &props, 240.).unwrap();
    button.pressed = false;
    button.press_progress = Some(0.5);
    button.hover_progress = Some(0.5);
    let layout = button.layout(ThemeMode::Light);
    assert!(layout.content_scale < 1.0 && layout.content_scale > 0.97);
    assert!(layout.offset_y < 0.0 && layout.offset_y > -1.0);
}
