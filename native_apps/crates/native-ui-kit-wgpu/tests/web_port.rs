#[path = "../gallery/web_port/action.rs"]
mod action;
#[path = "../gallery/web_port/effects.rs"]
mod effects;
#[path = "../gallery/web_port/foundation.rs"]
mod foundation;
#[path = "../gallery/web_port/input.rs"]
mod input;
#[path = "../gallery/web_port/row.rs"]
mod row;
#[path = "../gallery/web_port/selection.rs"]
mod selection;
#[path = "../gallery/web_port/vectors.rs"]
mod vectors;

use action::{Action, Kind, Size, Variant};
use guyantools_native_ui_kit_wgpu::{Canvas, ThemeMode, ThemePalette, UiFont};
use selection::Selection;

#[test]
fn native_input_uses_logical_bounds_and_matching_non_repeat_winit_keys() {
    use guyantools_native_ui_contract::gallery::input::Visuals;
    use guyantools_native_ui_kit_wgpu::Rect;
    use serde_json::Value;
    use winit::keyboard::{KeyCode, PhysicalKey::Code};

    let mut target = input::Target::new(true);
    let bounds = Rect::new(42.5, 18., 42., 24.);
    target.place(Some(bounds));
    target.pointer(Some((43., 19.)));
    assert!(target.inside() && target.state.visuals(&Value::Null).hovered);
    assert!(!target.mouse(true));
    assert!(target.state.visuals(&Value::Null).pressed);
    target.pointer(Some((42., 19.)));
    assert_eq!(target.state.visuals(&Value::Null), Visuals::default());
    assert!(!target.mouse(false));
    target.pointer(Some((50., 30.)));
    assert!(!target.mouse(false));
    target.mouse(true);
    target.pointer(None);
    target.pointer(Some((50., 30.)));
    assert!(!target.mouse(false));
    target.mouse(true);
    assert!(target.mouse(false));
    assert!(!target.mouse(false));
    for code in [KeyCode::Space, KeyCode::Enter, KeyCode::NumpadEnter] {
        let key = Code(code);
        assert!(!target.key(Code(KeyCode::Tab), true, false));
        assert!(target.state.visuals(&Value::Null).focused);
        assert!(!target.key(key, true, false));
        assert!(!target.key(key, true, true));
        assert!(target.state.visuals(&Value::Null).pressed);
        assert!(target.key(key, false, false));
        assert!(!target.key(key, false, false));
        assert!(!target.key(key, true, false));
        target.blur();
        assert!(!target.key(key, true, true));
        assert!(!target.key(key, false, false));
        assert_eq!(target.state.visuals(&Value::Null), Visuals::default());
    }
    target = input::Target::new(false);
    target.place(None);
    target.pointer(Some((50., 30.)));
    assert!(!target.mouse(true) && !target.mouse(false));
    assert!(!target.key(Code(KeyCode::Tab), true, false));
    assert_eq!(target.state.visuals(&Value::Null), Visuals::default());
}

#[test]
fn native_input_lift_and_press_keep_the_same_wgpu_hit_bounds() {
    let font = UiFont::system().unwrap();
    let mode = ThemeMode::Light;
    let theme = ThemePalette::from_mode(mode);
    let mut canvas = Canvas::new(&font, 360, 120, 1.25, theme.background).unwrap();
    for kind in ["button", "icon-button"] {
        let props = serde_json::json!({"label":"Save", "icon":"+", "hovered":true, "focused":true});
        let mut button = Action::from_story(kind, &props, 240.).unwrap();
        assert!(button.focused && button.hovered && !button.pressed);
        let bounds = button.paint(&mut canvas, mode, 16., 16.).bounds;
        button.pressed = true;
        assert_eq!(bounds, button.paint(&mut canvas, mode, 16., 16.).bounds);
        button.disabled = true;
        assert!(!button.paint(&mut canvas, mode, 16., 16.).click(20., 20.));
    }
    let mark =
        Selection::from_props(&serde_json::json!({"hovered":true, "pressed":true, "focused":true}));
    assert!(mark.hovered && mark.pressed && mark.focused);
}

#[test]
fn opacity_is_applied_to_the_group_and_focus_does_not_expand_the_hit_box() {
    use guyantools_native_ui_kit_wgpu::{Color, Rect};
    let font = UiFont::system().unwrap();
    let white = Color(1., 1., 1., 1.);
    let mut c = Canvas::new(&font, 160, 100, 1.25, white).unwrap();
    let area = Rect::new(4., 4., 30., 30.);
    c.with_opacity(area, 0.5, |c| {
        c.rounded_rect(area, 3., Color(1., 0., 0., 1.));
        c.rounded_rect(area.inset(3.), 3., Color(0., 0., 1., 1.));
    });
    let i = 4 * (160 * 20 + 20);
    let pixel = &c.rgba()[i..i + 4];
    assert!(
        pixel[0].abs_diff(128) <= 1 && pixel[1].abs_diff(128) <= 1 && pixel[2] == 255,
        "{pixel:?}"
    );
    assert_eq!(&c.rgba()[..4], &[255; 4]);
    let mark = Selection::from_props(&serde_json::json!({"focused":true}));
    let caption = mark.caption("radio").unwrap();
    assert!(caption.gap > 0. && caption.opacity == 1.);
    assert!(
        c.styled_width(
            "保存 Workspace",
            caption.family,
            caption.weight,
            caption.size
        ) > 0.
    );
    let hit = mark.radio(&mut c, ThemePalette::from_mode(ThemeMode::Light), 60., 20.);
    assert_eq!(hit.click(59., 29.), None);
    assert_ne!(&c.rgba()[4 * (160 * 36 + 73)..][..4], &[255; 4]);
    assert!(foundation::SWITCH_MS > 0 && foundation::SETTLE[1] > 0.);
}

#[test]
fn generated_controls_paint_at_scale_and_hit_test_in_logical_units() {
    let font = UiFont::system().unwrap();
    for mode in [ThemeMode::Light, ThemeMode::Dark] {
        let theme = ThemePalette::from_mode(mode);
        for small in [false, true] {
            for checked in [false, true] {
                for disabled in [false, true] {
                    let mut canvas = Canvas::new(&font, 160, 80, 2., theme.background).unwrap();
                    let control = Selection {
                        small,
                        checked,
                        disabled,
                        mode,
                        ..Selection::from_props(&serde_json::Value::Null)
                    };
                    let track = control.switch(&mut canvas, theme, 2., 2.);
                    let radio = control.radio(&mut canvas, theme, 55., 2.);
                    assert!(track.bounds.width > radio.bounds.width);
                    assert_eq!(track.click(1., 2.), None);
                    assert_eq!(radio.click(54., 8.), None);
                    assert_eq!(track.click(10., 10.), (!disabled).then_some(!checked));
                    assert_eq!(
                        radio.click(62., 9.),
                        (!disabled && !checked).then_some(true)
                    );
                    for mixed in [false, true] {
                        let mut layer = Canvas::new(&font, 64, 64, 2., theme.background).unwrap();
                        let mark = control.checkbox(&mut layer, theme, 2., 2., mixed);
                        assert_eq!(mark.click(9., 9.), (!disabled).then_some((!checked, false)));
                        assert_eq!(mark.click(1., 9.), None);
                        if !disabled && (checked || mixed) {
                            let white = layer
                                .rgba()
                                .chunks_exact(4)
                                .filter(|p| p[0] > 210 && p[1] > 210)
                                .count();
                            assert!(
                                white > 3,
                                "missing path for checked={checked} mixed={mixed}"
                            );
                        }
                    }
                    let pixel = |x: usize, y: usize| {
                        let i = (y * 160 + x) * 4;
                        &canvas.rgba()[i..i + 4]
                    };
                    assert_ne!(pixel(24, 24), pixel(0, 0));
                    assert_ne!(pixel(124, 18), pixel(0, 0));
                    if !disabled {
                        let x = if checked {
                            track.bounds.width as usize * 2 - 12
                        } else {
                            20
                        };
                        assert_eq!(pixel(x, 24), &[255; 4]);
                    }
                }
            }
        }
    }
}

#[test]
fn gallery_label_and_hit_bounds_cover_the_last_glyph_at_fractional_scales() {
    let font = UiFont::system().unwrap();
    let mode = ThemeMode::Light;
    let props = serde_json::json!({"label":"Save changes to the workspace", "prefix":"+", "suffix":"-", "variant":"primary"});
    let button = Action::from_story("button", &props, 600.).unwrap();
    let mut regular = None;
    for scale in [1., 1.25, 1.5, 2.] {
        let mut canvas = Canvas::new(
            &font,
            1024,
            120,
            scale,
            ThemePalette::from_mode(mode).background,
        )
        .unwrap();
        let layout = button.layout(mode);
        let (width, height) = layout.extent(&canvas);
        assert_eq!(width, *regular.get_or_insert(width));
        let hit = button.paint(&mut canvas, mode, 0., 0.);
        let text = width - 2. * (layout.padding + 1. + layout.icon + layout.gap);
        assert!(
            text >= canvas.styled_width(button.label, layout.family, layout.weight, layout.font)
        );
        assert!(hit.click(width - 1., height / 2.) && !hit.click(width + 1., height / 2.));
        let mark = Selection::from_props(&props);
        let (w, h) = mark.extent("switch").unwrap();
        let bounds = mark
            .switch(&mut canvas, ThemePalette::from_mode(mode), 0., 0.)
            .bounds;
        assert_eq!((bounds.width, bounds.height), (w, h));
    }
}

#[test]
fn one_row_measures_labels_and_uses_painted_bounds_for_clicks() {
    let font = UiFont::system().unwrap();
    for mode in [ThemeMode::Light, ThemeMode::Dark] {
        for kind in [Kind::GtButton, Kind::GtIconButton] {
            for size in [Size::Sm, Size::Md, Size::Lg] {
                for variant in [
                    Variant::Ghost,
                    Variant::Primary,
                    Variant::Secondary,
                    Variant::Danger,
                ] {
                    let mut canvas = Canvas::new(
                        &font,
                        512,
                        220,
                        1.,
                        ThemePalette::from_mode(mode).background,
                    )
                    .unwrap();
                    let button = Action {
                        size,
                        variant,
                        active: true,
                        circle: true,
                        prefix: "+",
                        label: "Save",
                        ..Action::new(kind)
                    };
                    let icon = Action {
                        label: "",
                        ..button
                    }
                    .paint(&mut canvas, mode, 2., 2.);
                    let label = button.paint(&mut canvas, mode, 2., 54.);
                    let long = Action {
                        label: "Save changes to the workspace",
                        ..button
                    }
                    .paint(&mut canvas, mode, 2., 106.);
                    let disabled = Action {
                        disabled: true,
                        block_width: Some(480.),
                        suffix: "-",
                        ..button
                    }
                    .paint(&mut canvas, mode, 2., 158.);
                    assert!(
                        long.bounds.width > label.bounds.width
                            && label.bounds.width > icon.bounds.width
                    );
                    assert!(
                        icon.click(10., 10.)
                            && label.click(10., 60.)
                            && !label.click(1., 60.)
                            && !disabled.click(10., 164.)
                    );
                    if kind == Kind::GtIconButton {
                        assert_eq!(icon.bounds.width, icon.bounds.height);
                        assert_eq!(disabled.bounds.width, label.bounds.width);
                    } else {
                        assert_eq!(disabled.bounds.width, 480.);
                    }
                    let background = &canvas.rgba()[..4];
                    assert!(canvas.rgba().chunks_exact(4).any(|p| p != background));
                }
            }
        }
    }
}

#[path = "../gallery/web_port/layout.rs"]
mod layout;

#[test]
fn nested_layout_reserves_intrinsic_switch_width_and_elides_text_at_scale() {
    let font = UiFont::system().unwrap();
    let theme = ThemePalette::from_mode(ThemeMode::Light);
    for scale in [1., 1.25, 1.5, 2.] {
        for width in [288., 640.] {
            let mut canvas = Canvas::new(
                &font,
                (width * scale) as u32,
                (180. * scale) as u32,
                scale,
                theme.background,
            )
            .unwrap();
            let props = serde_json::json!({"label":"自动同步 Automatic synchronization of all recent workspace settings", "hint":"Sync recent configuration", "value":0});
            let control = Selection::from_props(&props);
            let size = control.extent("switch").unwrap();
            let (x, y) = layout::paint(&mut canvas, ThemeMode::Light, &props, width, 180., size);
            let end = width / 2. + (width - 48.).min(440.) / 2.;
            assert_eq!(x + size.0, end);
            assert!((y + size.1 / 2. - 90.).abs() < 1.);
            let ix = (width * scale) as usize;
            let bg = &canvas.rgba()[..4];
            let mut ink = false;
            for row in (66. * scale) as usize..(110. * scale) as usize {
                let pixel = |col| &canvas.rgba()[4 * (row * ix + col)..][..4];
                ink |= (0..(x * scale) as usize).any(|col| pixel(col) != bg);
                assert!(
                    ((x * scale) as usize..(end * scale) as usize).all(|col| pixel(col) == bg),
                    "column overlaps switch"
                );
            }
            assert!(ink);
            let hit = control.switch(&mut canvas, theme, x, y);
            assert_eq!(hit.click(x - 1., y + 10.), None);
            assert_eq!(hit.click(x + 5., y + 10.), Some(true));
        }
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
