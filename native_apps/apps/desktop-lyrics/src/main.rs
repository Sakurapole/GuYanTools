#![cfg_attr(windows, windows_subsystem = "windows")]

mod files;
mod lyrics;
mod session;

use guyantools_app_sdk::{AppEvent, GuyanApp, WindowAction};
use guyantools_native_ui_kit_slint::{apply_ui_theme, ThemeMode};
use session::{LoadResult, Session};
use slint::{winit_030::WinitWindowAccessor, ComponentHandle};
use std::{cell::RefCell, path::PathBuf, rc::Rc, sync::mpsc, time::Duration};

slint::include_modules!();

fn theme(ui: &LyricsWindow, dark: bool) {
    ui.set_dark(dark);
    apply_ui_theme!(
        ui.global::<UiTheme>(),
        if dark {
            ThemeMode::Dark
        } else {
            ThemeMode::Light
        }
    );
}

fn focus(ui: &LyricsWindow) -> Result<(), slint::PlatformError> {
    ui.show()?;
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
        AppEvent::Theme(mode) => theme(ui, mode == "dark"),
        AppEvent::Playback(state) => session.playback(state),
        AppEvent::PlaybackUnavailable => session.unavailable(),
        AppEvent::Window(WindowAction::Show) => ui.show()?,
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
    ui.show()?;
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
