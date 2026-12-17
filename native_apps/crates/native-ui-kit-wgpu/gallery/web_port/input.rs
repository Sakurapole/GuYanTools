use guyantools_native_ui_contract::gallery::input::{Event, Input, Key};
use guyantools_native_ui_kit_wgpu::Rect;
use winit::keyboard::{KeyCode, PhysicalKey};

#[derive(Default)]
pub struct Target {
    pub state: Input,
    bounds: Option<Rect>,
    point: Option<(f32, f32)>,
}

impl Target {
    pub fn new(enabled: bool) -> Self {
        Self {
            state: Input::new(enabled),
            ..Self::default()
        }
    }

    pub fn place(&mut self, bounds: Option<Rect>) {
        self.bounds = bounds;
        self.state.handle(Event::Move(self.inside()));
    }

    pub fn inside(&self) -> bool {
        self.bounds
            .zip(self.point)
            .is_some_and(|(rect, (x, y))| rect.contains(x, y))
    }

    pub fn pointer(&mut self, point: Option<(f32, f32)>) {
        self.point = point;
        self.state.handle(if point.is_some() {
            Event::Move(self.inside())
        } else {
            Event::LeaveWindow
        });
    }

    pub fn blur(&mut self) {
        self.point = None;
        self.state.handle(Event::Blur);
    }

    pub fn mouse(&mut self, down: bool) -> bool {
        let inside = self.inside();
        self.state.handle(if down {
            Event::Down(inside)
        } else {
            Event::Up(inside)
        })
    }

    pub fn key(&mut self, code: PhysicalKey, down: bool, repeat: bool) -> bool {
        let key = match code {
            PhysicalKey::Code(KeyCode::Tab) => Key::Tab,
            PhysicalKey::Code(KeyCode::Space) => Key::Space,
            PhysicalKey::Code(KeyCode::Enter | KeyCode::NumpadEnter) => Key::Enter,
            PhysicalKey::Code(KeyCode::Escape) => Key::Escape,
            _ => return false,
        };
        !repeat
            && self.state.handle(if down {
                Event::KeyDown(key)
            } else {
                Event::KeyUp(key)
            })
    }
}
