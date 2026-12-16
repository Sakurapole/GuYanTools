use guyantools_app_sdk::{AppEvent, GuyanApp, WindowAction};
use guyantools_native_ui_kit_wgpu::{
    ButtonBar, Canvas, Rect, TexturePainter, ThemeMode, ThemePalette, UiFont, WgpuKitAdapter,
};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
use winit::{
    application::ApplicationHandler,
    dpi::LogicalSize,
    event::{ElementState, MouseButton, WindowEvent},
    event_loop::{ActiveEventLoop, ControlFlow, EventLoop},
    keyboard::PhysicalKey,
    window::{Window, WindowId},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

struct View {
    window: Arc<Window>,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    device: wgpu::Device,
    queue: wgpu::Queue,
    painter: TexturePainter,
    font: UiFont,
    buttons: ButtonBar,
    cursor: (f32, f32),
    mode: ThemeMode,
    count: u32,
}

impl View {
    fn new(event_loop: &ActiveEventLoop) -> Result<Self> {
        let window = Arc::new(
            event_loop.create_window(
                Window::default_attributes()
                    .with_title(env!("CARGO_PKG_NAME"))
                    .with_inner_size(LogicalSize::new(420, 280))
                    .with_min_inner_size(LogicalSize::new(320, 220)),
            )?,
        );
        let instance = wgpu::Instance::default();
        let surface = instance.create_surface(window.clone())?;
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            compatible_surface: Some(&surface),
            ..Default::default()
        }))?;
        let (device, queue) = pollster::block_on(adapter.request_device(&Default::default()))?;
        let size = window.inner_size();
        let config = surface
            .get_default_config(&adapter, size.width.max(1), size.height.max(1))
            .ok_or("unsupported surface")?;
        surface.configure(&device, &config);
        let painter = TexturePainter::new(&device, &queue, config.format);
        let mut buttons = ButtonBar::default();
        buttons.add(
            "increment",
            "+ 1",
            Rect::new(88., 130., 104., 38.),
            true,
            true,
        );
        Ok(Self {
            window,
            surface,
            config,
            device,
            queue,
            painter,
            font: UiFont::system()?,
            buttons,
            cursor: (-1., -1.),
            mode: ThemeMode::Light,
            count: 0,
        })
    }

    fn focus(&self) {
        self.window.set_visible(true);
        self.window.set_minimized(false);
        self.window.focus_window();
        self.window.request_redraw();
    }

    fn panel_cursor(&self) -> (f32, f32) {
        let panel = self.panel();
        let scale = self.window.scale_factor() as f32;
        (
            (self.cursor.0 - panel.x) / scale,
            (self.cursor.1 - panel.y) / scale,
        )
    }

    fn panel(&self) -> Rect {
        let scale = self.window.scale_factor() as f32;
        let width = 280. * scale;
        let height = 190. * scale;
        Rect::new(
            (self.config.width as f32 - width) / 2.,
            (self.config.height as f32 - height) / 2.,
            width,
            height,
        )
    }

    fn draw(&self) -> Result<()> {
        use wgpu::CurrentSurfaceTexture::*;
        let frame = match self.surface.get_current_texture() {
            Success(frame) | Suboptimal(frame) => frame,
            Lost | Outdated => {
                self.surface.configure(&self.device, &self.config);
                self.window.request_redraw();
                return Ok(());
            }
            Timeout | Occluded => return Ok(()),
            Validation => return Err("surface validation failed".into()),
        };
        let panel = self.panel();
        let (w, h) = (panel.width.round() as u32, panel.height.round() as u32);
        let theme = ThemePalette::from_mode(self.mode);
        let mut canvas = Canvas::new(
            &self.font,
            w,
            h,
            self.window.scale_factor() as f32,
            theme.background,
        )
        .ok_or("cannot create canvas")?;
        canvas.rounded_rect(Rect::new(0., 0., 280., 190.), 14., theme.surface);
        canvas.label(
            env!("CARGO_PKG_NAME"),
            Rect::new(0., 18., 280., 32.),
            16.,
            theme.text,
        );
        canvas.label(
            &self.count.to_string(),
            Rect::new(0., 54., 280., 64.),
            40.,
            theme.primary,
        );
        self.buttons.paint(&mut canvas, theme);
        let texture = self.painter.upload(w, h, canvas.rgba())?;
        self.painter
            .draw(&frame.texture, theme.background, &[(&texture, panel)]);
        self.queue.present(frame);
        Ok(())
    }
}

struct Counter {
    app: GuyanApp,
    view: Option<View>,
    error: Option<Box<dyn std::error::Error>>,
}

impl ApplicationHandler for Counter {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.view.is_none() {
            match View::new(event_loop) {
                Ok(view) => self.view = Some(view),
                Err(error) => {
                    self.error = Some(error);
                    event_loop.exit();
                }
            }
        }
    }

    fn about_to_wait(&mut self, event_loop: &ActiveEventLoop) {
        let Some(view) = &mut self.view else { return };
        while let Some(event) = self.app.try_recv() {
            match event {
                AppEvent::Theme(mode) => {
                    view.mode = if mode == "dark" {
                        ThemeMode::Dark
                    } else {
                        ThemeMode::Light
                    };
                    view.window.request_redraw();
                }
                AppEvent::Window(WindowAction::Show | WindowAction::Focus) => view.focus(),
                AppEvent::Command { id, .. } if id == "open" => view.focus(),
                AppEvent::Window(WindowAction::Hide) => view.window.set_visible(false),
                AppEvent::Window(WindowAction::Close) | AppEvent::Disconnected => {
                    event_loop.exit();
                    return;
                }
                _ => {}
            }
        }
        event_loop.set_control_flow(ControlFlow::WaitUntil(
            Instant::now() + Duration::from_millis(32),
        ));
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        let Some(view) = &mut self.view else { return };
        match event {
            WindowEvent::CloseRequested => event_loop.exit(),
            WindowEvent::RedrawRequested => {
                if let Err(error) = view.draw() {
                    self.error = Some(error);
                    event_loop.exit();
                }
                return;
            }
            WindowEvent::Resized(size) if size.width > 0 && size.height > 0 => {
                view.config.width = size.width;
                view.config.height = size.height;
                view.surface.configure(&view.device, &view.config);
            }
            WindowEvent::CursorMoved { position, .. } => {
                view.cursor = (position.x as f32, position.y as f32);
                let (x, y) = view.panel_cursor();
                if !view.buttons.hover(x, y) {
                    return;
                }
            }
            WindowEvent::CursorLeft { .. } | WindowEvent::Focused(false) => {
                view.cursor = (-1., -1.);
                view.buttons.cancel();
            }
            WindowEvent::MouseInput {
                button: MouseButton::Left,
                state,
                ..
            } => {
                if state == ElementState::Pressed {
                    let (x, y) = view.panel_cursor();
                    view.buttons.press(x, y);
                } else if view.buttons.release().is_some() {
                    view.count = view.count.saturating_add(1);
                }
            }
            WindowEvent::KeyboardInput { event, .. }
                if event.state.is_pressed() && !event.repeat =>
            {
                if let PhysicalKey::Code(key) = event.physical_key {
                    if WgpuKitAdapter::handles_activation_key(key) {
                        view.count = view.count.saturating_add(1);
                    }
                }
            }
            _ => return,
        }
        view.window.request_redraw();
    }
}

fn main() -> Result<()> {
    let app = if std::env::args().skip(1).any(|arg| arg == "--preview") {
        GuyanApp::preview()
    } else {
        GuyanApp::connect()?
    };
    let mut counter = Counter {
        app,
        view: None,
        error: None,
    };
    EventLoop::new()?.run_app(&mut counter)?;
    if let Some(error) = counter.error {
        return Err(error);
    }
    Ok(())
}
