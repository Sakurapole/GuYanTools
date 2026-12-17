slint::include_modules!();

fn main() -> Result<(), slint::PlatformError> {
    let window = MainWindow::new()?;
    let weak = window.as_weak();
    window.window().on_close_requested(move || {
        if let Some(window) = weak.upgrade() {
            window.hide().ok();
        }
        slint::CloseRequestResponse::HideWindow
    });
    if let Some(milliseconds) = std::env::args().skip(1).find_map(|arg| {
        arg.strip_prefix("--smoke-exit-ms=")
            .and_then(|value| value.parse::<u64>().ok())
    }) {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(milliseconds));
            slint::invoke_from_event_loop(|| {
                let _ = slint::quit_event_loop();
            })
            .ok();
        });
    }
    window.run()
}
