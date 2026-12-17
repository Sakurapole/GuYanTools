mod chrome;
mod files;
mod viewer;
mod window;
use guyantools_app_sdk::{AppEvent, GuyanApp, WindowAction};
use guyantools_native_ui_kit_wgpu::WgpuKitAdapter;
use std::{path::PathBuf, sync::Arc, time::Duration};
use window::{Viewer, TITLE};
use winit::{
    application::ApplicationHandler,
    dpi::LogicalSize,
    event::{ElementState, MouseButton, MouseScrollDelta, WindowEvent},
    event_loop::{ActiveEventLoop, ControlFlow, EventLoop, EventLoopProxy},
    keyboard::{KeyCode as Key, ModifiersState, PhysicalKey},
    window::{CursorIcon, Window, WindowId},
};

struct App {
    sdk: GuyanApp,
    preview: bool,
    initial: Option<PathBuf>,
    proxy: EventLoopProxy<files::Load>,
    viewer: Option<Viewer>,
    cursor: (f32, f32),
    drag: bool,
    mods: ModifiersState,
    failure: Option<String>,
}
impl App {
    fn open(&mut self) {
        let Some(v) = &mut self.viewer else {
            return;
        };
        if v.busy {
            return;
        }
        self.drag = false;
        v.busy = true;
        v.layout();
        let (proxy, sdk, preview, path, limit) = (
            self.proxy.clone(),
            self.sdk.clone(),
            self.preview,
            self.initial.take(),
            v.limit(),
        );
        if std::thread::Builder::new()
            .name("image-load".into())
            .spawn(move || {
                let result = files::load(&sdk, preview, path, limit);
                let _ = proxy.send_event(result);
            })
            .is_err()
        {
            v.loaded(Err("无法启动图片加载任务"));
        }
    }
    fn action(&mut self, id: &str) {
        if id == "open" {
            self.open()
        } else if let Some(v) = &mut self.viewer {
            v.action(id)
        }
    }
    fn key(&mut self, key: Key) {
        let Some(v) = &mut self.viewer else {
            return;
        };
        match key {
            Key::KeyO if self.mods.control_key() => self.open(),
            Key::Digit0 | Key::Numpad0 | Key::KeyF => v.action("fit"),
            Key::Digit1 | Key::Numpad1 => v.action("actual"),
            Key::Equal | Key::NumpadAdd => v.action("in"),
            Key::Minus | Key::NumpadSubtract => v.action("out"),
            Key::Tab => {
                v.chrome.buttons.tab(self.mods.shift_key());
                v.refresh();
            }
            k if WgpuKitAdapter::handles_activation_key(k) => {
                if let Some(id) = v.chrome.buttons.focused().map(str::to_owned) {
                    self.action(&id);
                }
            }
            _ => {}
        }
    }
}
impl ApplicationHandler<files::Load> for App {
    fn resumed(&mut self, el: &ActiveEventLoop) {
        if self.viewer.is_some() {
            return;
        }
        let attributes = Window::default_attributes()
            .with_title(TITLE)
            .with_inner_size(LogicalSize::new(960., 660.))
            .with_min_inner_size(LogicalSize::new(560., 340.));
        let result = el
            .create_window(attributes)
            .map_err(|e| e.to_string())
            .and_then(|window| {
                pollster::block_on(Viewer::new(Arc::new(window))).map_err(|e| e.to_string())
            });
        match result {
            Ok(v) => {
                v.window.request_redraw();
                self.viewer = Some(v);
                if self.initial.is_some() {
                    self.open();
                }
            }
            Err(e) => {
                self.failure = Some(e);
                el.exit();
            }
        }
    }
    fn user_event(&mut self, _: &ActiveEventLoop, result: files::Load) {
        if let Some(v) = &mut self.viewer {
            v.loaded(result);
        }
    }
    fn about_to_wait(&mut self, el: &ActiveEventLoop) {
        if self.preview {
            return;
        }
        let Some(v) = &mut self.viewer else {
            return;
        };
        while let Some(event) = self.sdk.try_recv() {
            match event {
                AppEvent::Window(WindowAction::Close) | AppEvent::Disconnected => {
                    el.exit();
                    return;
                }
                AppEvent::Window(WindowAction::Hide) => v.window.set_visible(false),
                AppEvent::Window(WindowAction::Show) => v.window.set_visible(true),
                AppEvent::Window(WindowAction::Focus) => focus(&v.window),
                AppEvent::Command { id, .. } if id == "open" => focus(&v.window),
                AppEvent::Theme(mode) => v.set_theme(mode == "dark"),
                _ => {}
            }
        }
        el.set_control_flow(ControlFlow::wait_duration(Duration::from_millis(33)));
    }
    fn window_event(&mut self, el: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        let Some(v) = &mut self.viewer else {
            return;
        };
        let (x, y) = self.cursor;
        match event {
            WindowEvent::CloseRequested => el.exit(),
            WindowEvent::Resized(size) => v.resize(size),
            WindowEvent::ScaleFactorChanged { .. } => v.resize(v.window.inner_size()),
            WindowEvent::Occluded(false) => v.window.request_redraw(),
            WindowEvent::RedrawRequested => {
                if let Err(error) = v.draw() {
                    self.failure = Some(error.into());
                    el.exit();
                }
            }
            WindowEvent::Focused(false) => {
                self.mods = ModifiersState::default();
                self.drag = false;
                v.chrome.buttons.cancel();
                v.refresh();
            }
            WindowEvent::ModifiersChanged(mods) => self.mods = mods.state(),
            WindowEvent::KeyboardInput { event, .. } if event.state == ElementState::Pressed => {
                if let PhysicalKey::Code(key) = event.physical_key {
                    if !event.repeat || matches!(key, Key::Minus | Key::Equal) {
                        self.key(key);
                    }
                }
            }
            WindowEvent::CursorMoved { position, .. } => {
                let (nx, ny) = (position.x as f32, position.y as f32);
                self.cursor = (nx, ny);
                let s = v.chrome.scale;
                if v.chrome.buttons.hover(nx / s, ny / s) {
                    v.refresh();
                }
                if self.drag {
                    if let Some((view, _)) = &mut v.image {
                        view.pan(nx - x, ny - y);
                        v.window.request_redraw();
                    }
                }
                v.window.set_cursor(if self.drag {
                    CursorIcon::Grabbing
                } else if v.chrome.buttons.hovered().is_some() {
                    CursorIcon::Pointer
                } else if v.image.is_some() && v.chrome.area.contains(nx, ny) {
                    CursorIcon::Grab
                } else {
                    CursorIcon::Default
                });
            }
            WindowEvent::CursorLeft { .. } => {
                if v.chrome.buttons.hover(-1., -1.) {
                    v.refresh();
                }
            }
            WindowEvent::MouseInput {
                button: MouseButton::Left,
                state,
                ..
            } => {
                if state == ElementState::Pressed {
                    self.drag = v.image.is_some() && v.chrome.area.contains(x, y);
                    v.chrome
                        .buttons
                        .press(x / v.chrome.scale, y / v.chrome.scale);
                    v.refresh();
                } else {
                    self.drag = false;
                    let action = v.chrome.buttons.release();
                    v.refresh();
                    if let Some(id) = action {
                        self.action(&id);
                    }
                }
            }
            WindowEvent::MouseWheel { delta, .. } if v.chrome.area.contains(x, y) => {
                if let Some((view, _)) = &mut v.image {
                    let steps = match delta {
                        MouseScrollDelta::LineDelta(_, y) => y,
                        MouseScrollDelta::PixelDelta(p) => p.y as f32 / 100.,
                    };
                    view.zoom((x, y), steps);
                    v.refresh();
                }
            }
            _ => {}
        }
    }
}
fn focus(window: &Window) {
    window.set_visible(true);
    window.set_minimized(false);
    window.focus_window();
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let preview = args.next().is_some_and(|arg| arg == "--preview");
    let initial = if preview {
        args.next().map(PathBuf::from)
    } else {
        None
    };
    let sdk = if preview {
        GuyanApp::preview()
    } else {
        GuyanApp::connect()?
    };
    let el = EventLoop::<files::Load>::with_user_event().build()?;
    let mut app = App {
        sdk,
        preview,
        initial,
        proxy: el.create_proxy(),
        viewer: None,
        cursor: (0., 0.),
        drag: false,
        mods: ModifiersState::default(),
        failure: None,
    };
    el.run_app(&mut app)?;
    if let Some(error) = app.failure {
        return Err(error.into());
    }
    Ok(())
}
