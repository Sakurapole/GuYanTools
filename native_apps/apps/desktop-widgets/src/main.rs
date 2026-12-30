#![cfg_attr(windows, windows_subsystem = "windows")]

mod backup;
mod controller;
mod desktop_menu;
mod icon_cache;
mod model;
mod organizer;
mod placement;
mod platform;
mod shell_icons;
#[cfg(windows)]
mod shell_menu;
#[cfg(windows)]
mod surface;
#[cfg(test)]
mod tests;
mod transfer;
mod view;
mod watch;
mod window;
mod worker;

slint::include_modules!();

fn main() -> Result<(), Box<dyn std::error::Error>> {
    use guyantools_app_sdk::GuyanApp;
    #[cfg(windows)]
    use slint::winit_030::winit::platform::windows::WindowAttributesExtWindows;
    use std::{
        rc::Rc,
        time::{Duration, Instant},
    };

    let args = std::env::args_os().collect::<Vec<_>>();
    if args.get(1).is_some_and(|s| s == "--desktop-menu") {
        let command = args.get(2).and_then(|s| s.to_str()).unwrap_or_default();
        let owner = args
            .get(3)
            .and_then(|s| s.to_str())
            .and_then(|s| s.parse().ok());
        if !owner.is_some_and(|pid| desktop_menu::emit(command, pid)) {
            return Err("桌面组件右键菜单会话不可用".into());
        }
        return Ok(());
    }
    let preview = args.get(1).is_some_and(|s| s == "--preview");
    #[cfg(windows)]
    let _ole = platform::Ole::start();
    let app = if preview {
        GuyanApp::preview()
    } else {
        GuyanApp::connect()?
    };
    if !preview {
        if let Err(error) = app.logger().info("桌面组件原生运行时已连接") {
            eprintln!("插件运行日志接口不可用：{error}");
        }
    }
    #[cfg(windows)]
    slint::BackendSelector::new()
        .with_winit_window_attributes_hook(move |w| {
            w.with_active(false)
                .with_visible(false)
                .with_drag_and_drop(preview)
                .with_skip_taskbar(false)
        })
        .select()?;
    let mut state = controller::Controller::new(app, preview)?;
    let timer = Rc::new(slint::Timer::default());
    let weak = Rc::downgrade(&timer);
    timer.start(
        slint::TimerMode::Repeated,
        Duration::from_millis(8),
        move || {
            if !state.tick(Instant::now()).unwrap_or_else(|error| {
                eprintln!("桌面组件运行失败 {error}");
                false
            }) {
                let _ = slint::quit_event_loop();
            } else if let Some(timer) = weak.upgrade() {
                if timer.interval() != state.interval() {
                    timer.set_interval(state.interval());
                }
            }
        },
    );
    slint::run_event_loop_until_quit()?;
    timer.stop();
    Ok(())
}
