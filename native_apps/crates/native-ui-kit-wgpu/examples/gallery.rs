#[cfg(windows)]
#[path = "gallery/win32.rs"]
mod win32;
use guyantools_native_ui_contract::gallery::Gallery;
use guyantools_native_ui_kit_wgpu::{
    Action, ComponentKind, ComponentView, ThemePalette, WindowRenderer,
};
use guyantools_ui_tokens::ThemeMode;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
use winit::{
    application::ApplicationHandler,
    dpi::{LogicalPosition, LogicalSize},
    event::{Ime, MouseButton, MouseScrollDelta, WindowEvent},
    event_loop::{ActiveEventLoop, ControlFlow, EventLoop},
    keyboard::{ModifiersState, PhysicalKey},
    window::{Window, WindowId},
};

struct App {
    #[cfg(windows)]
    positions: Option<win32::Positions>,
    gallery: Gallery,
    view: ComponentView,
    window: Option<Arc<Window>>,
    renderer: Option<WindowRenderer>,
    modifiers: ModifiersState,
    ime: bool,
    next_tick: Instant,
}
impl App {
    fn refresh(&mut self) {
        let Some(kind) = ComponentKind::from_id(self.gallery.component()) else {
            eprintln!("Unknown component {}", self.gallery.component());
            return;
        };
        self.view.sync(kind, self.gallery.props());
        if let Some(w) = &self.window {
            w.request_redraw()
        }
    }
    fn dispatch(&mut self, actions: Vec<Action>) {
        if actions.is_empty() {
            return;
        }
        for action in actions {
            self.gallery.dispatch(action.name, action.value);
        }
        self.refresh();
    }
}
impl ApplicationHandler for App {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.renderer.is_some() {
            return;
        }
        let attributes = Window::default_attributes()
            .with_title("GuYanTools Gallery · wgpu")
            .with_inner_size(LogicalSize::new(640., 480.))
            .with_min_inner_size(LogicalSize::new(360., 430.))
            .with_resizable(true);
        let window = Arc::new(
            event_loop
                .create_window(attributes)
                .expect("create gallery window"),
        );
        #[cfg(windows)]
        {
            self.positions = Some(win32::positions(&window));
        }
        self.renderer =
            Some(WindowRenderer::new(window.clone()).expect("initialize native wgpu gallery"));
        self.window = Some(window);
        self.refresh();
    }
    fn suspended(&mut self, _: &ActiveEventLoop) {
        self.renderer = None;
        self.window = None;
        self.ime = false;
    }
    fn window_event(&mut self, event_loop: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        let Some(window) = self.window.clone() else {
            return;
        };
        let theme = if self.gallery.is_dark() {
            ThemeMode::Dark
        } else {
            ThemeMode::Light
        };
        if matches!(
            event,
            WindowEvent::MouseInput { .. }
                | WindowEvent::KeyboardInput { .. }
                | WindowEvent::MouseWheel { .. }
        ) {
            let size = window.inner_size();
            self.view.prepare_input(
                size.width,
                size.height,
                window.scale_factor() as f32,
                ThemePalette::from_mode(theme),
            );
        }
        let actions = match event {
            WindowEvent::CloseRequested => {
                event_loop.exit();
                return;
            }
            WindowEvent::RedrawRequested => {
                if let Some(renderer) = &mut self.renderer {
                    renderer.draw(&mut self.view, ThemePalette::from_mode(theme))
                }
                window.set_cursor(self.view.cursor());
                let area = self.view.ime_area();
                if area.is_some() != self.ime {
                    self.ime = area.is_some();
                    window.set_ime_allowed(self.ime)
                }
                if let Some(r) = area {
                    window.set_ime_cursor_area(
                        LogicalPosition::new(r.x, r.y),
                        LogicalSize::new(r.width, r.height),
                    )
                }
                return;
            }
            WindowEvent::CursorMoved { position, .. } => {
                let p = position.to_logical::<f32>(window.scale_factor());
                self.view.pointer(Some((p.x, p.y)))
            }
            WindowEvent::CursorLeft { .. } => self.view.pointer(None),
            WindowEvent::MouseInput {
                state,
                button: MouseButton::Left,
                ..
            } => {
                #[cfg(windows)]
                if let Some(point) = self
                    .positions
                    .as_ref()
                    .and_then(|rx| rx.buttons.try_recv().ok())
                {
                    let p = point.to_logical::<f32>(window.scale_factor());
                    let actions = self.view.mouse_at((p.x, p.y), state.is_pressed());
                    self.dispatch(actions);
                    window.request_redraw();
                    return;
                }
                self.view.mouse(state.is_pressed())
            }
            WindowEvent::MouseInput {
                button: MouseButton::Right,
                state,
                ..
            } if state.is_pressed() => {
                #[cfg(windows)]
                if let Some(point) = self
                    .positions
                    .as_ref()
                    .and_then(|rx| rx.buttons.try_recv().ok())
                {
                    let p = point.to_logical::<f32>(window.scale_factor());
                    self.view.pointer(Some((p.x, p.y)));
                }
                self.view.context_menu()
            }
            WindowEvent::MouseWheel { delta, .. } => {
                let delta = match delta {
                    MouseScrollDelta::LineDelta(_, y) => y * 30.,
                    MouseScrollDelta::PixelDelta(p) => p.to_logical::<f32>(window.scale_factor()).y,
                };
                #[cfg(windows)]
                let point = self
                    .positions
                    .as_ref()
                    .and_then(|p| p.wheel.try_recv().ok());
                #[cfg(not(windows))]
                let point: Option<winit::dpi::PhysicalPosition<i32>> = None;
                if let Some(pos) = point {
                    let p = pos.to_logical::<f32>(window.scale_factor());
                    self.view.wheel_at((p.x, p.y), delta)
                } else {
                    self.view.wheel(delta)
                }
            }
            WindowEvent::Focused(false) => {
                self.modifiers = ModifiersState::empty();
                self.view.window_blur()
            }
            WindowEvent::ModifiersChanged(modifiers) => {
                self.modifiers = modifiers.state();
                return;
            }
            WindowEvent::KeyboardInput {
                event,
                is_synthetic: false,
                ..
            } => {
                let PhysicalKey::Code(key) = event.physical_key else {
                    return;
                };
                if event.repeat && self.gallery.component() == "action-confirm" {
                    return;
                }
                if self.view.composing()
                    && event.state.is_pressed()
                    && key != winit::keyboard::KeyCode::Escape
                {
                    return;
                }
                let typed = event.text.as_deref().or(match &event.logical_key {
                    winit::keyboard::Key::Character(ch) => Some(ch.as_str()),
                    winit::keyboard::Key::Named(winit::keyboard::NamedKey::Space) => Some(" "),
                    _ => None,
                });
                self.view
                    .key(key, event.state.is_pressed(), self.modifiers, typed)
            }
            WindowEvent::Ime(Ime::Preedit(text, _)) => {
                self.view.preedit(&text);
                vec![]
            }
            WindowEvent::Ime(Ime::Commit(text)) => self.view.insert(&text),
            WindowEvent::Resized(_)
            | WindowEvent::ScaleFactorChanged { .. }
            | WindowEvent::Occluded(false) => vec![],
            _ => return,
        };
        self.dispatch(actions);
        window.request_redraw();
    }
    fn about_to_wait(&mut self, event_loop: &ActiveEventLoop) {
        if Instant::now() < self.next_tick {
            event_loop.set_control_flow(ControlFlow::WaitUntil(self.next_tick));
            return;
        }
        self.next_tick = Instant::now() + Duration::from_millis(16);
        if self.gallery.poll() {
            self.refresh()
        }
        if self.gallery.closed() {
            event_loop.exit();
            return;
        }
        let actions = self.view.tick();
        self.dispatch(actions);
        if self.view.animating() {
            if let Some(w) = &self.window {
                w.request_redraw()
            }
        }
        event_loop.set_control_flow(ControlFlow::WaitUntil(self.next_tick));
    }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let gallery = Gallery::new();
    let view = ComponentView::new(ComponentKind::Button, gallery.props());
    let mut app = App {
        #[cfg(windows)]
        positions: None,
        gallery,
        view,
        window: None,
        renderer: None,
        modifiers: ModifiersState::empty(),
        ime: false,
        next_tick: Instant::now(),
    };
    EventLoop::new()?.run_app(&mut app)?;
    Ok(())
}
