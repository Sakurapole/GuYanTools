#![cfg_attr(windows, windows_subsystem = "windows")]

mod files;
use guyantools_timed_lyrics as lyrics;
mod session;

use guyantools_app_sdk::{AppEvent, GuyanApp, WindowAction};
use guyantools_native_ui_kit_slint::{apply_ui_theme, desktop, ThemeMode};
use session::{LoadResult, Session};
use slint::{winit_030::WinitWindowAccessor, ComponentHandle};
use std::{cell::RefCell, path::PathBuf, rc::Rc, sync::mpsc, time::Duration};

slint::include_modules!();

fn theme(ui: &LyricsWindow, dark: bool) {
    ui.set_dark(dark);
    let mode = if dark {
        ThemeMode::Dark
    } else {
        ThemeMode::Light
    };
    apply_ui_theme!(ui.global::<UiTheme>(), mode, desktop::theme(mode).tokens);
    ui.set_pending_material(true);
}

fn show(ui: &LyricsWindow) -> Result<(), slint::PlatformError> {
    ui.show()?;
    ui.set_pending_material(true);
    Ok(())
}

fn focus(ui: &LyricsWindow) -> Result<(), slint::PlatformError> {
    show(ui)?;
    ui.window().set_minimized(false);
    ui.window().with_winit_window(|w| w.focus_window());
    Ok(())
}

fn handle_event(
    ui: &LyricsWindow,
    session: &mut Session,
    event: AppEvent,
) -> Result<bool, slint::PlatformError> {
    match event {
        AppEvent::Theme(mode) if ui.get_dark() != (mode == "dark") => theme(ui, mode == "dark"),
        AppEvent::SurfaceMode(mode) => {
            let glass = mode == "liquid-glass";
            let acrylic = glass || mode == "acrylic";
            ui.global::<UiTheme>().set_liquid_glass(glass);
            if ui.get_requested_acrylic() != acrylic {
                ui.set_requested_acrylic(acrylic);
                ui.set_pending_material(true);
            }
        }
        AppEvent::Playback(state) => session.playback(state),
        AppEvent::PlaybackUnavailable => session.unavailable(),
        AppEvent::Window(WindowAction::Show) => show(ui)?,
        AppEvent::Window(WindowAction::Hide) => ui.hide()?,
        AppEvent::Window(WindowAction::Focus) => focus(ui)?,
        AppEvent::Command { id, .. } if id == "open" => focus(ui)?,
        AppEvent::Window(WindowAction::Close) | AppEvent::Disconnected => return Ok(false),
        _ => (),
    }
    Ok(true)
}

fn load_async(
    app: &GuyanApp,
    tx: &mpsc::Sender<LoadResult>,
    session: &mut Session,
    preview: bool,
    path: Option<PathBuf>,
) {
    if !session.begin() {
        return;
    }
    let app = app.clone();
    let tx = tx.clone();
    if std::thread::Builder::new()
        .name("lyrics-reader".into())
        .spawn(move || {
            let _ = tx.send(files::load(&app, preview, path));
        })
        .is_err()
    {
        session.finish(Err("无法启动读取任务，请重试"));
    }
}

fn wire_controls(
    ui: &LyricsWindow,
    app: GuyanApp,
    session: Rc<RefCell<Session>>,
    tx: mpsc::Sender<LoadResult>,
    preview: bool,
) {
    ui.on_close(|| {
        let _ = slint::quit_event_loop();
    });
    ui.window().on_close_requested(|| {
        let _ = slint::quit_event_loop();
        slint::CloseRequestResponse::HideWindow
    });
    let weak = ui.as_weak();
    ui.on_drag(move || {
        if let Some(ui) = weak.upgrade() {
            ui.window().with_winit_window(|w| {
                let _ = w.drag_window();
            });
        }
    });
    let weak = ui.as_weak();
    ui.on_toggle_theme(move || {
        if let Some(ui) = weak.upgrade() {
            theme(&ui, !ui.get_dark());
        }
    });
    let weak = ui.as_weak();
    let state = session.clone();
    ui.on_step(move |delta| {
        if let Some(ui) = weak.upgrade() {
            let mut state = state.borrow_mut();
            state.step(delta);
            state.render(&ui, preview);
        }
    });
    let weak = ui.as_weak();
    ui.on_open_file(move || {
        if let Some(ui) = weak.upgrade() {
            let mut state = session.borrow_mut();
            load_async(&app, &tx, &mut state, preview, None);
            state.render(&ui, preview);
        }
    });
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let preview = args.next().is_some_and(|arg| arg == "--preview");
    let app = if preview {
        GuyanApp::preview()
    } else {
        GuyanApp::connect()?
    };
    let ui = LyricsWindow::new()?;
    let session = Rc::new(RefCell::new(Session::default()));
    let (tx, rx) = mpsc::channel();
    if preview {
        if let Some(path) = args.next() {
            load_async(
                &app,
                &tx,
                &mut session.borrow_mut(),
                true,
                Some(path.into()),
            );
        }
    }
    theme(&ui, true);
    session.borrow().render(&ui, preview);
    wire_controls(&ui, app.clone(), session.clone(), tx, preview);
    show(&ui)?;
    let weak = ui.as_weak();
    let timer = slint::Timer::default();
    timer.start(
        slint::TimerMode::Repeated,
        Duration::from_millis(40),
        move || {
            let Some(ui) = weak.upgrade() else { return };
            let mut dirty = false;
            let mut state = session.borrow_mut();
            for _ in 0..32 {
                let Some(event) = app.try_recv() else { break };
                if !handle_event(&ui, &mut state, event).unwrap_or(false) {
                    let _ = slint::quit_event_loop();
                    return;
                }
                dirty = true;
            }
            // Apply the final theme and surface together, once the real HWND
            // is available. Playback updates never recreate or restyle it.
            if ui.get_pending_material() && ui.window().is_visible() {
                if let Some(enabled) =
                    desktop::window_material(ui.window(), ui.get_dark(), ui.get_requested_acrylic())
                {
                    ui.set_native_acrylic(enabled);
                    ui.set_pending_material(false);
                }
            }
            if let Ok(result) = rx.try_recv() {
                state.finish(result);
                dirty = true;
            }
            if dirty {
                state.render(&ui, preview);
            }
        },
    );
    // Hide must keep processing host events so the same instance can reopen.
    slint::run_event_loop_until_quit()?;
    timer.stop();
    ui.hide()?;
    Ok(())
}

#[cfg(test)]
mod tests;
