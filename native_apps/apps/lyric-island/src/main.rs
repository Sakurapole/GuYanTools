#![cfg_attr(windows, windows_subsystem = "windows")]

mod controller;
mod motion;
mod placement;
mod platform;
mod player;
mod provider;
mod settings;
mod tasks;
mod timeline;
mod view;

use controller::Controller;
use guyantools_app_sdk::GuyanApp;
use slint::winit_030::winit::window::WindowLevel;
use std::{
    rc::Rc,
    time::{Duration, Instant},
};

slint::include_modules!();

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let preview = args.next().is_some_and(|v| v == "--preview");
    let app = if preview {
        GuyanApp::preview()
    } else {
        GuyanApp::connect()?
    };
    if !preview {
        if let Err(error) = app.logger().info("灵动词岛原生运行时已连接") {
            eprintln!("插件运行日志接口不可用：{error}");
        }
    }
    slint::BackendSelector::new()
        .with_winit_window_attributes_hook(|attributes| {
            attributes
                .with_active(false)
                .with_visible(false)
                .with_window_level(WindowLevel::AlwaysOnTop)
        })
        .select()?;
    let initial = if preview {
        args.next().map(Into::into)
    } else {
        None
    };
    let mut controller = Controller::new(app, preview, initial)?;
    let tick = Rc::new(slint::Timer::default());
    let timer = Rc::downgrade(&tick);
    tick.start(
        slint::TimerMode::Repeated,
        Duration::from_millis(32),
        move || {
            if !controller.tick(Instant::now()).unwrap_or(false) {
                let _ = slint::quit_event_loop();
            } else if let Some(timer) = timer.upgrade() {
                let interval = controller.interval();
                if timer.interval() != interval {
                    timer.set_interval(interval);
                }
            }
        },
    );
    slint::run_event_loop_until_quit()?;
    tick.stop();
    Ok(())
}
