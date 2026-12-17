use guyantools_app_sdk::{AppEvent, GuyanApp, WindowAction};
use guyantools_native_ui_kit_slint::{theme_tokens, ThemeMode};
use slint::{winit_030::WinitWindowAccessor, ComponentHandle};
use std::time::Duration;

slint::slint! {
    #[edition = "1.19"]
    import { Button } from "std-widgets.slint";
    export component Counter inherits Window {
        in property <color> surface;
        in property <color> ink;
        in property <color> accent;
        in property <string> app-name;
        property <int> count: 0;
        title: app-name;
        preferred-width: 420px;
        preferred-height: 280px;
        background: surface;
        VerticalLayout {
            padding: 28px;
            spacing: 16px;
            alignment: center;
            Text { text: root.app-name; color: root.ink; horizontal-alignment: center; }
            Text { text: root.count; font-size: 40px; color: root.accent; horizontal-alignment: center; }
            HorizontalLayout {
                alignment: center;
                Button { text: "+ 1"; clicked => { root.count += 1; } }
            }
        }
    }
}

fn apply_theme(ui: &Counter, mode: ThemeMode) {
    let theme = theme_tokens(mode);
    ui.set_surface(theme.surface);
    ui.set_ink(theme.text);
    ui.set_accent(theme.primary);
}

fn focus(ui: &Counter) {
    if let Err(error) = ui.show() {
        eprintln!("{error}");
        return;
    }
    ui.window().set_minimized(false);
    ui.window()
        .with_winit_window(|window| window.focus_window());
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let app = if std::env::args().skip(1).any(|arg| arg == "--preview") {
        GuyanApp::preview()
    } else {
        GuyanApp::connect()?
    };
    let ui = Counter::new()?;
    ui.set_app_name(env!("CARGO_PKG_NAME").into());
    apply_theme(&ui, ThemeMode::Light);
    ui.window().on_close_requested(|| {
        let _ = slint::quit_event_loop();
        slint::CloseRequestResponse::HideWindow
    });
    ui.show()?;
    let weak = ui.as_weak();
    let timer = slint::Timer::default();
    timer.start(
        slint::TimerMode::Repeated,
        Duration::from_millis(32),
        move || {
            let Some(ui) = weak.upgrade() else { return };
            while let Some(event) = app.try_recv() {
                match event {
                    AppEvent::Theme(mode) => apply_theme(
                        &ui,
                        if mode == "dark" {
                            ThemeMode::Dark
                        } else {
                            ThemeMode::Light
                        },
                    ),
                    AppEvent::Window(WindowAction::Hide) => {
                        let _ = ui.hide();
                    }
                    AppEvent::Window(WindowAction::Show | WindowAction::Focus) => focus(&ui),
                    AppEvent::Command { id, .. } if id == "open" => focus(&ui),
                    AppEvent::Window(WindowAction::Close) | AppEvent::Disconnected => {
                        let _ = slint::quit_event_loop();
                        return;
                    }
                    _ => {}
                }
            }
        },
    );
    // A host hide is reversible, even when this is the only window.
    slint::run_event_loop_until_quit()?;
    Ok(())
}
