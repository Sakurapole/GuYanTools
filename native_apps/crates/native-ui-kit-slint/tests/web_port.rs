use guyantools_native_ui_kit_slint::{apply_ui_theme, ThemeMode};
use slint::platform::{
    software_renderer::{MinimalSoftwareWindow, RepaintBufferType},
    Key, Platform, PointerEventButton, WindowAdapter, WindowEvent,
};
use slint::{ComponentHandle, LogicalPosition, PhysicalSize, Rgb8Pixel};
use std::rc::Rc;

slint::slint! {
    #[edition = "1.19"]
    import { GtSwitch, GtRadio, GtCheckbox } from "../gallery/web_port/selection.slint";
    import { GtButton, GtIconButton } from "../gallery/web_port/action.slint";
    import { UiTheme } from "../ui/base.slint";
    export { UiTheme }
    export component Probe inherits Window {
        in property <bool> small;
        in property <bool> disabled;
        in property <bool> checked;
        out property <length> extent: track.width;
        in-out property <int> toggles;
        in-out property <int> selections;
        in-out property <int> checks;
        in-out property <int> clicks;
        in property <bool> mixed;
        in property <string> caption;
        out property <length> button-width: button.width;
        out property <bool> button-hovered: button.effective-hovered;
        out property <bool> button-pressed: button.effective-pressed;
        out property <bool> button-focused: button.effective-focused;
        out property <length> button-offset: button.offset-y;
        out property <float> content-scale: button.content-scale;
        out property <float> icon-scale: icon.icon-scale;
        out property <length> icon-width: icon.width;
        out property <length> icon-height: icon.height;
        track := GtSwitch {
            x: 0; y: 0; small: root.small; disabled: root.disabled; checked: root.checked;
            changed(next) => { root.toggles += next ? 1 : -1; }
        }
        GtRadio {
            x: 0; y: 40px; small: root.small; disabled: root.disabled; checked: root.checked;
            changed(next) => { root.selections += next ? 1 : -1; }
        }
        GtCheckbox {
            x: 40px; y: 40px; small: root.small; disabled: root.disabled;
            checked: root.checked; indeterminate: root.mixed;
            changed(next, mixed) => { root.checks += mixed ? 99 : next ? 1 : -1; }
        }
        button := GtButton {
            x: 0; y: 72px; label: root.caption; prefix: "+"; suffix: "-";
            size: root.small ? "sm" : "lg"; variant: "primary";
            disabled: root.disabled; clicked => { root.clicks += 1; }
        }
        icon := GtIconButton {
            x: 0; y: 120px; prefix: "+"; label: root.caption; circle: true;
            size: root.small ? "sm" : "md"; variant: "ghost"; active: root.checked;
            disabled: root.disabled; clicked => { root.clicks += 2; }
        }
    }
}

struct Software(Rc<MinimalSoftwareWindow>);
impl Platform for Software {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, slint::PlatformError> {
        Ok(self.0.clone())
    }
}

#[test]
fn native_input_tracks_pointer_keyboard_and_cancels_without_changing_layout() {
    let surface = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    slint::platform::set_platform(Box::new(Software(surface.clone()))).unwrap();
    let view = Probe::new().unwrap();
    view.set_caption("Save".into());
    view.show().unwrap();
    surface.set_size(PhysicalSize::new(480, 172));
    let send = |event| view.window().dispatch_event(event);
    send(WindowEvent::WindowActiveChanged(true));
    let mut pixels = vec![Rgb8Pixel::default(); 480 * 172];
    assert!(surface.draw_if_needed(|r| {
        r.render(&mut pixels, 480);
    }));
    let button = PointerEventButton::Left;
    let position = LogicalPosition::new(14., 90.);
    let outside = LogicalPosition::new(450., 90.);
    let width = view.get_button_width();
    send(WindowEvent::PointerMoved { position });
    assert!(view.get_button_hovered() && view.get_button_offset() < 0.);
    send(WindowEvent::PointerPressed { position, button });
    assert!(view.get_button_pressed() && !view.get_button_focused());
    assert_eq!(view.get_button_offset(), 0.);
    assert!(view.get_content_scale() < 1.);
    assert_eq!(view.get_button_width(), width);
    send(WindowEvent::PointerMoved { position: outside });
    assert!(!view.get_button_pressed() && !view.get_button_hovered());
    send(WindowEvent::PointerReleased {
        position: outside,
        button,
    });
    assert_eq!(view.get_clicks(), 0);
    send(WindowEvent::PointerPressed { position, button });
    send(WindowEvent::WindowActiveChanged(false));
    assert!(!view.get_button_pressed() && !view.get_button_hovered());
    send(WindowEvent::WindowActiveChanged(true));
    send(WindowEvent::PointerReleased { position, button });
    assert_eq!(view.get_clicks(), 0);

    // Move focus from checkbox to button via real Tab traversal, then exercise both keys.
    let check = LogicalPosition::new(46., 48.);
    send(WindowEvent::PointerPressed {
        position: check,
        button,
    });
    send(WindowEvent::PointerReleased {
        position: check,
        button,
    });
    send(WindowEvent::KeyPressed {
        text: Key::Tab.into(),
    });
    send(WindowEvent::KeyReleased {
        text: Key::Tab.into(),
    });
    assert!(view.get_button_focused());
    for text in [slint::SharedString::from(" "), Key::Return.into()] {
        let count = view.get_clicks();
        send(WindowEvent::KeyPressed { text: text.clone() });
        send(WindowEvent::KeyPressRepeated { text: text.clone() });
        assert_eq!(view.get_clicks(), count);
        assert!(view.get_button_pressed() && view.get_button_focused());
        send(WindowEvent::KeyReleased { text: text.clone() });
        send(WindowEvent::KeyReleased { text });
        assert_eq!(view.get_clicks(), count + 1);
        assert!(!view.get_button_pressed() && view.get_button_focused());
    }
    send(WindowEvent::KeyPressed { text: " ".into() });
    send(WindowEvent::WindowActiveChanged(false));
    send(WindowEvent::WindowActiveChanged(true));
    send(WindowEvent::KeyReleased { text: " ".into() });
    assert!(!view.get_button_pressed() && !view.get_button_focused());
    assert_eq!(view.get_clicks(), 2);
    send(WindowEvent::PointerPressed { position, button });
    view.set_disabled(true);
    slint::platform::update_timers_and_animations();
    assert!(!view.get_button_pressed() && !view.get_button_hovered());
    view.set_disabled(false);
    slint::platform::update_timers_and_animations();
    send(WindowEvent::PointerReleased { position, button });
    assert_eq!(view.get_clicks(), 2);
    let icon = LogicalPosition::new(12., 138.);
    send(WindowEvent::PointerPressed {
        position: icon,
        button,
    });
    assert!(view.get_icon_scale() < 1.);
    view.global::<UiTheme>().set_reduced_motion(true);
    assert_eq!(view.get_icon_scale(), 1.);
    send(WindowEvent::PointerReleased {
        position: icon,
        button,
    });
    assert_eq!(view.get_clicks(), 4);
    view.hide().unwrap();
}

#[test]
fn native_input_gallery_cancels_on_story_switch_and_disable() {
    use guyantools_native_ui_kit_slint::{component_view, render_gallery, GalleryWindow};
    use serde_json::json;
    use std::cell::Cell;

    let overrides = component_view(
        "button",
        &json!({"hovered":true,"pressed":true,"focused":true}),
    );
    assert!(overrides.hovered && overrides.pressed && overrides.focused);
    let surface = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    slint::platform::set_platform(Box::new(Software(surface.clone()))).unwrap();
    let window = GalleryWindow::new().unwrap();
    let events = Rc::new(Cell::new(0));
    let count = events.clone();
    window.on_dispatch(move |_, _| count.set(count.get() + 1));
    window.set_generated(true);
    window.show().unwrap();
    surface.set_size(PhysicalSize::new(640, 480));
    let send = |event| window.window().dispatch_event(event);
    send(WindowEvent::WindowActiveChanged(true));
    let load = |kind: &str, disabled: bool| {
        render_gallery(
            &window,
            kind,
            &json!({"label":"Remember me", "disabled":disabled}),
            false,
        );
        slint::platform::update_timers_and_animations();
        window.window().request_redraw();
        assert!(surface.draw_if_needed(|r| {
            r.render(&mut vec![Rgb8Pixel::default(); 640 * 480], 640);
        }));
    };
    let button = PointerEventButton::Left;
    let position = LogicalPosition::new(320., 240.);
    load("button", false);
    send(WindowEvent::KeyPressed {
        text: Key::Tab.into(),
    });
    send(WindowEvent::KeyReleased {
        text: Key::Tab.into(),
    });
    send(WindowEvent::KeyPressed {
        text: Key::Return.into(),
    });
    send(WindowEvent::KeyReleased {
        text: Key::Return.into(),
    });
    assert_eq!(events.get(), 1, "Tab targets the generated button");
    send(WindowEvent::KeyPressed { text: " ".into() });
    load("button", true);
    load("button", false);
    send(WindowEvent::KeyReleased { text: " ".into() });
    assert_eq!(events.get(), 1, "disable invalidates the key press");
    send(WindowEvent::PointerPressed { position, button });
    load("switch", false);
    send(WindowEvent::PointerReleased { position, button });
    assert_eq!(
        events.get(),
        1,
        "a new component cannot receive an old release"
    );
    load("checkbox", false);
    send(WindowEvent::PointerPressed { position, button });
    load("radio", false);
    send(WindowEvent::PointerReleased { position, button });
    assert_eq!(
        events.get(),
        1,
        "labels must not share a press across stories"
    );
    send(WindowEvent::PointerPressed { position, button });
    send(WindowEvent::PointerReleased { position, button });
    assert_eq!(events.get(), 2, "a fresh label click activates once");
    send(WindowEvent::KeyPressed { text: " ".into() });
    window.set_generated(false);
    load("radio", false);
    send(WindowEvent::KeyReleased { text: " ".into() });
    assert_eq!(
        events.get(),
        2,
        "manual replacement cancels the generated latch"
    );
    window.hide().unwrap();
}

#[test]
fn generated_controls_respond_to_native_pointer_events() {
    let surface = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    slint::platform::set_platform(Box::new(Software(surface.clone()))).unwrap();
    let view = Probe::new().unwrap();
    view.show().unwrap();
    surface.set_size(PhysicalSize::new(480, 172));
    let mut pixels = vec![Rgb8Pixel::default(); 480 * 172];
    let regular = view.get_extent();
    for small in [false, true] {
        view.set_small(small);
        assert_eq!(view.get_extent() < regular, small);
        view.set_caption("".into());
        assert_eq!(view.get_icon_width(), view.get_icon_height());
        view.set_caption("Save".into());
        let short = (view.get_button_width(), view.get_icon_width());
        view.set_caption("Save changes to the workspace".into());
        assert!(view.get_button_width() > short.0 && view.get_icon_width() > short.1);
        for checked in [false, true] {
            for disabled in [false, true] {
                for mixed in [false, true] {
                    apply_ui_theme!(
                        view.global::<UiTheme>(),
                        if checked {
                            ThemeMode::Dark
                        } else {
                            ThemeMode::Light
                        }
                    );
                    view.set_checked(checked);
                    view.set_disabled(disabled);
                    view.set_toggles(0);
                    view.set_selections(0);
                    view.set_mixed(mixed);
                    view.set_checks(0);
                    view.set_clicks(0);
                    view.window().request_redraw();
                    assert!(surface.draw_if_needed(|renderer| {
                        renderer.render(&mut pixels, 480);
                    }));
                    assert!(pixels.iter().any(|pixel| *pixel != pixels[95]));
                    for (x, y) in [(7., 7.), (7., 47.), (47., 47.), (12., 90.), (12., 138.)] {
                        let position = LogicalPosition::new(x, y);
                        let button = PointerEventButton::Left;
                        view.window()
                            .dispatch_event(WindowEvent::PointerMoved { position });
                        view.window()
                            .dispatch_event(WindowEvent::PointerPressed { position, button });
                        view.window()
                            .dispatch_event(WindowEvent::PointerReleased { position, button });
                    }
                    assert_eq!(
                        view.get_toggles(),
                        if disabled {
                            0
                        } else if checked {
                            -1
                        } else {
                            1
                        }
                    );
                    assert_eq!(view.get_selections(), i32::from(!disabled && !checked));
                    assert_eq!(view.get_checks(), view.get_toggles());
                    assert_eq!(view.get_clicks(), if disabled { 0 } else { 3 });
                }
            }
        }
    }
}
