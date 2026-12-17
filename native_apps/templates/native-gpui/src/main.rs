use gpui::{
    div, prelude::*, px, rgb, size, Application, Bounds, Timer, Window, WindowBounds, WindowOptions,
};
use guyantools_app_sdk::{AppEvent, GuyanApp, WindowAction};
use guyantools_native_ui_kit_gpui::{set_window_visible, theme_tokens, ButtonStyle, ThemeMode};
use std::time::Duration;

struct Counter {
    count: u32,
    mode: ThemeMode,
}

impl Render for Counter {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = theme_tokens(self.mode);
        div()
            .size_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap(px(theme.space_md))
            .bg(rgb(theme.background))
            .text_color(rgb(theme.text))
            .child(env!("CARGO_PKG_NAME"))
            .child(div().text_3xl().child(self.count.to_string()))
            .child(
                theme
                    .button("increment", ButtonStyle::Primary)
                    .child("+ 1")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.count = this.count.saturating_add(1);
                        cx.notify();
                    })),
            )
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let app = if std::env::args().skip(1).any(|arg| arg == "--preview") {
        GuyanApp::preview()
    } else {
        GuyanApp::connect()?
    };
    Application::new().run(move |cx| {
        let bounds = Bounds::centered(None, size(px(420.), px(280.)), cx);
        let handle = cx
            .open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::Windowed(bounds)),
                    ..Default::default()
                },
                |window, cx| {
                    window.set_window_title(env!("CARGO_PKG_NAME"));
                    cx.new(|_| Counter {
                        count: 0,
                        mode: ThemeMode::Light,
                    })
                },
            )
            .expect("open GPUI window");
        cx.on_window_closed(|cx| cx.quit()).detach();
        cx.activate(true);
        cx.spawn(async move |cx| loop {
            Timer::after(Duration::from_millis(32)).await;
            while let Some(event) = app.try_recv() {
                if handle
                    .update(cx, |view, window, cx| match event {
                        AppEvent::Theme(mode) => {
                            view.mode = if mode == "dark" {
                                ThemeMode::Dark
                            } else {
                                ThemeMode::Light
                            };
                            cx.notify();
                        }
                        AppEvent::Window(WindowAction::Hide) => set_window_visible(window, false),
                        AppEvent::Window(WindowAction::Close) | AppEvent::Disconnected => {
                            window.remove_window()
                        }
                        AppEvent::Window(WindowAction::Show | WindowAction::Focus) => {
                            set_window_visible(window, true);
                        }
                        AppEvent::Command { id, .. } if id == "open" => {
                            set_window_visible(window, true);
                        }
                        _ => {}
                    })
                    .is_err()
                {
                    return;
                }
            }
        })
        .detach();
    });
    Ok(())
}
