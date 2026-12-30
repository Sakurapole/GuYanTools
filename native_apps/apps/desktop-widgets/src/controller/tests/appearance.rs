use super::interactions::{advance, preview};
use super::*;
use crate::Paint;

#[test]
fn main_palette_drives_every_window_without_editing_or_rebinding_the_layout() {
    let (mut c, time) = preview();
    let ui = c.panel.clone_strong();
    let card = c.widgets[&1].ui.clone_strong();
    let rows = c.widgets[&1].nav.visible.clone();
    card.invoke_action("toggle-file".into(), 2);
    card.invoke_action("toggle-file".into(), 3);
    let picked = rows.picked_paths();
    assert_eq!(picked.len(), 2);
    let before = c.layout.clone();
    let revision = c.bridge.revision();
    let saved = c.next_save;
    let update = |c: &mut Controller, dark, acrylic| {
        let now = Instant::now();
        c.host(
            AppEvent::Theme(if dark { "dark" } else { "light" }.into()),
            now,
        )
        .unwrap();
        c.host(
            AppEvent::SurfaceMode(if acrylic { "acrylic" } else { "normal" }.into()),
            now,
        )
        .unwrap();
        advance(&time, 320);
        let theme = ui.global::<UiTheme>();
        assert_eq!(theme.get_dark(), dark);
        assert_eq!(
            theme.get_background(),
            view::color(if dark { 0x0f1922 } else { 0xf4f7fa })
        );
        assert_eq!(
            theme.get_text(),
            view::color(if dark { 0xd9edf7 } else { 0x1e465a })
        );
        assert_eq!(theme.get_primary_action(), view::color(0x66ccff));
        assert_eq!(theme.get_primary_action_hover(), view::color(0x55bdf2));
        assert_eq!(theme.get_primary_action_text(), view::color(0x203746));
        // Without an HWND the UI must stay legible even when acrylic is requested.
        assert!(!ui.global::<Paint>().get_acrylic());
        assert_eq!(ui.global::<Paint>().get_canvas().alpha(), 255);
        for widget in c.widgets.values() {
            let skin = widget.ui.get_skin();
            assert_eq!(skin.dark, dark);
            assert_eq!(skin.acrylic, acrylic);
            assert_eq!(skin.background, theme.get_background());
            assert_eq!(skin.foreground, theme.get_text());
            assert_eq!(widget.ui.global::<Paint>().get_acrylic(), acrylic);
        }
        assert_eq!(ui.global::<Desk>().get_skin().dark, dark);
        assert_eq!(ui.global::<Desk>().get_skin().acrylic, acrylic);
        assert_eq!(c.layout, before);
        assert_eq!(c.next_save, saved);
        assert_eq!(c.bridge.revision(), revision);
        assert!(Rc::ptr_eq(&rows, &c.widgets[&1].nav.visible));
        assert_eq!(rows.picked_paths(), picked);
    };
    update(&mut c, false, false);
    ui.hide().unwrap();
    c.card_action(1, "rename-box", 0, None).unwrap();
    let edit = c.rename.as_ref().unwrap().ui.clone_strong();
    edit.global::<crate::TitleEdit>()
        .set_draft("尚未保存".into());
    update(&mut c, false, true);
    update(&mut c, true, true);
    assert_eq!(edit.global::<crate::TitleEdit>().get_draft(), "尚未保存");
    assert!(edit.global::<UiTheme>().get_dark());
    assert!(!ui.window().is_visible());
    edit.global::<crate::TitleEdit>()
        .invoke_finish(crate::TitleEnd::Cancel);
    c.poll_rename();
    c.card_action(1, "ask-dissolve-box", 0, None).unwrap();
    let prompt = c.dissolve.as_ref().unwrap().ui.clone_strong();
    assert!(prompt.global::<UiTheme>().get_dark());
    update(&mut c, true, false);
    update(&mut c, false, false);
    assert!(!prompt.global::<UiTheme>().get_dark());
    assert!(prompt.window().is_visible());
    assert!(!ui.window().is_visible());
    prompt.invoke_finish(false);
    c.poll_dissolve().unwrap();
    assert_eq!(c.layout, before);
}

#[test]
fn glass_follows_host_without_overriding_an_explicit_material() {
    let (mut c, _) = preview();
    let revision = c.bridge.revision();
    c.host(AppEvent::SurfaceMode("liquid-glass".into()), Instant::now())
        .unwrap();
    let skin = c.widgets[&1].ui.get_skin();
    assert!(skin.liquid_glass && skin.acrylic);
    assert!(c.panel.global::<Desk>().get_skin().liquid_glass);
    assert_eq!(c.bridge.revision(), revision);
    for material in [Material::Acrylic, Material::Normal] {
        let look = Look {
            material,
            ..Look::default()
        };
        let skin = c.images.skin(&look);
        assert!(!skin.liquid_glass);
        assert_eq!(skin.acrylic, material == Material::Acrylic);
    }
    c.apply_appearance(true, Material::Acrylic);
    assert!(!c.widgets[&1].ui.get_skin().liquid_glass);
    assert_eq!(
        serde_json::to_string(&Material::LiquidGlass).unwrap(),
        r#""liquid-glass""#
    );
}

#[test]
fn appearance_preserves_custom_tints_and_matches_real_button_fills() {
    let (mut c, time) = preview();
    c.layout.card_mut(2).unwrap().look = Some(Look {
        material: Material::Normal,
        custom_color: Some("#143048".into()),
        ..Default::default()
    });
    c.sync_faces();
    let panel = c.panel.clone_strong();
    let before = c.layout.clone();
    for dark in [false, true] {
        for (material, name) in [
            (Material::Normal, "normal"),
            (Material::Acrylic, "acrylic"),
            (Material::LiquidGlass, "liquid-glass"),
        ] {
            let acrylic = material.translucent();
            c.apply_appearance(dark, material);
            let boxed = c.widgets[&2].ui.get_skin();
            assert!(boxed.dark && !boxed.acrylic && !boxed.liquid_glass && boxed.custom_color);
            assert_eq!(boxed.background, view::color(0x143048));
            assert_eq!(boxed.foreground, view::color(0xffffff));
            // Simulate DWM acceptance in the offscreen renderer. Real HWND
            // tests independently verify the OS material and composed pixels.
            panel.global::<Paint>().set_acrylic(acrylic);
            advance(&time, 450);
            let label = format!("{}-{name}", if dark { "dark" } else { "light" });
            let data = frame(panel.window(), &format!("appearance-{label}"));
            let paint = panel.global::<Paint>();
            assert_eq!(paint.get_canvas().alpha() < 255, acrylic);
            if !acrylic {
                let pixels = data
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .filter(|&&p| p == [102, 204, 255, 255])
                    .count();
                assert!(pixels > 800, "missing main action fill: {pixels}");
            }
            frame(c.widgets[&1].ui.window(), &format!("card-{label}"));
            frame(c.widgets[&2].ui.window(), &format!("custom-{label}"));
        }
    }
    assert_eq!(c.layout, before);
}
