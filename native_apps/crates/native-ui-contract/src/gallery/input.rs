//! Transient input for one generated control. Kits own hit testing and native focus;
//! the story only owns controlled values and optional visual overrides.
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
    Tab,
    Space,
    Enter,
    Escape,
}

/// Pointer events carry the current hit-test result, never the original down location.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event {
    Move(bool),
    Down(bool),
    Up(bool),
    LeaveWindow,
    Blur,
    KeyDown(Key),
    KeyUp(Key),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Visuals {
    pub hovered: bool,
    pub pressed: bool,
    pub focused: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Press {
    Pointer,
    Key(Key),
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Focus {
    #[default]
    None,
    Pointer,
    Keyboard,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Input {
    enabled: bool,
    inside: bool,
    focus: Focus,
    press: Option<Press>,
}

impl Input {
    /// Replace, rather than reusing, the latch on story changes and disable/re-enable.
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            ..Self::default()
        }
    }

    pub fn visuals(&self, props: &Value) -> Visuals {
        if !self.enabled || props["disabled"] == true {
            return Visuals::default();
        }
        Visuals {
            hovered: self.inside || props["hovered"] == true,
            pressed: props["pressed"] == true
                || match self.press {
                    Some(Press::Pointer) => self.inside,
                    Some(Press::Key(_)) => true,
                    None => false,
                },
            focused: self.focus == Focus::Keyboard || props["focused"] == true,
        }
    }

    /// True exactly once on a matching release. Filter OS auto-repeat at the adapter.
    pub fn handle(&mut self, event: Event) -> bool {
        if !self.enabled {
            return false;
        }
        match event {
            Event::Move(inside) => self.inside = inside,
            Event::Down(true) => {
                self.focus = Focus::Pointer;
                self.inside = true;
                self.press = Some(Press::Pointer);
            }
            Event::Down(false) | Event::Blur => *self = Self::new(true),
            Event::Up(inside) => {
                if self.press == Some(Press::Pointer) {
                    self.press = None;
                    self.inside = inside;
                    return inside;
                }
            }
            Event::LeaveWindow => {
                self.inside = false;
                if self.press == Some(Press::Pointer) {
                    self.press = None;
                }
            }
            Event::KeyDown(Key::Tab) => {
                self.press = None;
                self.focus = Focus::Keyboard;
            }
            Event::KeyDown(Key::Escape) => self.press = None,
            Event::KeyDown(key) => {
                if self.focus != Focus::None && self.press.is_none() {
                    self.focus = Focus::Keyboard;
                    self.press = Some(Press::Key(key));
                }
            }
            Event::KeyUp(key) => {
                if self.press == Some(Press::Key(key)) {
                    self.press = None;
                    return true;
                }
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::{Event::*, Input, Key::*, Visuals};
    use serde_json::{json, Value};

    #[test]
    fn pointer_tracks_hit_area_but_only_an_inside_release_activates() {
        let mut input = Input::new(true);
        assert!(!input.handle(Move(true)));
        assert!(input.visuals(&Value::Null).hovered);
        assert!(!input.handle(Down(true)));
        assert!(input.visuals(&Value::Null).pressed);
        input.handle(Move(false));
        assert_eq!(input.visuals(&Value::Null), Visuals::default());
        assert!(!input.handle(Up(false)));
        assert!(!input.handle(Up(true)));
        input.handle(Down(false));
        assert!(!input.handle(Up(true)));
        input.handle(Down(true));
        input.handle(LeaveWindow);
        assert!(!input.handle(Up(true)));
        input.handle(Down(true));
        assert!(input.handle(Up(true)));
        assert!(!input.handle(Up(true)));
        assert!(!input.visuals(&Value::Null).focused);
    }

    #[test]
    fn keyboard_requires_focus_and_a_matching_pair_and_survives_mouse_exit() {
        for key in [Space, Enter] {
            let mut input = Input::new(true);
            input.handle(KeyDown(key));
            assert!(!input.handle(KeyUp(key)));
            assert!(!input.handle(KeyDown(Tab)));
            assert!(input.visuals(&Value::Null).focused);
            assert!(!input.handle(KeyDown(key)));
            assert!(!input.handle(KeyDown(key)));
            input.handle(LeaveWindow);
            assert!(!input.handle(KeyUp(if key == Space { Enter } else { Space })));
            assert!(!input.handle(Up(true)));
            assert!(input.visuals(&Value::Null).pressed);
            assert!(input.handle(KeyUp(key)));
            assert!(!input.handle(KeyUp(key)));
            assert!(!input.visuals(&Value::Null).pressed);
            assert!(input.visuals(&Value::Null).focused);
            input.handle(Down(true));
            assert!(!input.visuals(&Value::Null).focused);
            assert!(input.handle(Up(true)));
            input.handle(KeyDown(key));
            assert!(input.handle(KeyUp(key)));
        }
    }

    #[test]
    fn blur_navigation_escape_outside_click_and_story_changes_disarm() {
        for cancel in [Blur, Down(false), KeyDown(Tab), KeyDown(Escape)] {
            for down in [Down(true), KeyDown(Space)] {
                let mut input = Input::new(true);
                input.handle(KeyDown(Tab));
                input.handle(down);
                assert!(!input.handle(cancel));
                assert!(!input.handle(Up(true)));
                assert!(!input.handle(KeyUp(Space)));
                assert!(!input.visuals(&Value::Null).pressed);
            }
        }
        let mut input = Input::new(true);
        input.handle(KeyDown(Tab));
        input.handle(KeyDown(Space));
        input.handle(Down(true));
        assert!(!input.handle(KeyUp(Space)));
        assert!(input.handle(Up(true)));
        input.handle(Down(true));
        input = Input::new(true);
        assert!(!input.handle(Up(true)));
    }

    #[test]
    fn overrides_never_arm_input_and_disabled_masks_every_state() {
        let props = json!({"hovered":true,"pressed":true,"focused":true});
        let mut input = Input::new(true);
        assert_eq!(
            input.visuals(&props),
            Visuals {
                hovered: true,
                pressed: true,
                focused: true
            }
        );
        assert!(!input.handle(Up(true)));
        input.handle(KeyDown(Enter));
        assert!(!input.handle(KeyUp(Enter)));
        input = Input::new(false);
        for event in [
            Move(true),
            Down(true),
            Up(true),
            KeyDown(Tab),
            KeyDown(Space),
            KeyUp(Space),
        ] {
            assert!(!input.handle(event));
            assert_eq!(input.visuals(&props), Visuals::default());
        }
    }
}
