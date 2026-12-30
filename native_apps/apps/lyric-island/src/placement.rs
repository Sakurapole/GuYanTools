use crate::settings::{Point, Settings};

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Rect {
    pub fn contains(&self, p: Point) -> bool {
        (self.x..self.x + self.width).contains(&p.x)
            && (self.y..self.y + self.height).contains(&p.y)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Screen {
    pub id: String,
    pub primary: bool,
    pub area: Rect,
    pub scale: f32,
}

impl Default for Screen {
    fn default() -> Self {
        Self {
            id: String::new(),
            primary: true,
            area: Rect {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
            },
            scale: 1.,
        }
    }
}

impl Screen {
    pub fn label(&self, index: usize) -> String {
        let suffix = if self.primary {
            "  ·  主显示器"
        } else {
            ""
        };
        format!(
            "屏幕 {}  ·  {} × {}{}",
            index + 1,
            self.area.width,
            self.area.height,
            suffix
        )
    }

    pub fn place(&self, settings: &Settings, size: (f32, f32)) -> Rect {
        let area = self.area;
        let width = ((size.0 * self.scale).round() as i32).clamp(1, area.width);
        let height = ((size.1 * self.scale).round() as i32).clamp(1, area.height);
        let center = area.x + area.width / 2;
        let top = area.y;
        let anchor = if settings.docked {
            Point { x: center, y: top }
        } else {
            settings.anchor.unwrap_or(Point {
                x: center,
                y: top + (52. * self.scale) as i32,
            })
        };
        Rect {
            x: anchor
                .x
                .saturating_sub(width / 2)
                .clamp(area.x, area.x + area.width - width),
            y: anchor.y.clamp(top, top + area.height - height),
            width,
            height,
        }
    }
}

pub fn selected(screens: &[Screen], id: &str) -> usize {
    screens
        .iter()
        .position(|s| s.id == id)
        .or_else(|| screens.iter().position(|s| s.primary))
        .unwrap_or(0)
}

pub fn drag_to(
    settings: &mut Settings,
    screens: &[Screen],
    pointer: Point,
    offset: Point,
    released: bool,
) {
    let screen = screens
        .iter()
        .find(|screen| screen.area.contains(pointer))
        .unwrap_or(&screens[selected(screens, &settings.monitor)]);
    let y = pointer.y - offset.y;
    settings.monitor.clone_from(&screen.id);
    settings.docked = released && y <= screen.area.y + (8. * screen.scale) as i32;
    settings.anchor = (!settings.docked).then_some(Point {
        x: pointer.x - offset.x,
        y,
    });
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Fullscreen {
    #[default]
    No,
    Game,
    Lyrics,
}

#[derive(Default)]
pub struct Visibility {
    pub host_hidden: bool,
    pub fullscreen: Fullscreen,
    avoid: Option<Rect>,
}

impl Visibility {
    pub fn show(
        &mut self,
        settings: &Settings,
        playing: bool,
        rect: Rect,
        cursor: Option<Point>,
    ) -> bool {
        // Remember the occupied area even while hidden. A shorter following line
        // cannot expose the window underneath a stationary pointer.
        self.avoid = if settings.docked {
            cursor.and_then(|p| {
                self.avoid
                    .filter(|last| last.contains(p))
                    .or_else(|| rect.contains(p).then_some(rect))
            })
        } else {
            None
        };
        settings.enabled
            && !self.host_hidden
            && self.avoid.is_none()
            && (playing || !settings.auto_hide)
            && !(settings.hide_fullscreen && self.fullscreen == Fullscreen::Game)
            && !(settings.hide_fullscreen_lyrics && self.fullscreen == Fullscreen::Lyrics)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn screens() -> Vec<Screen> {
        vec![
            Screen {
                id: "one".into(),
                primary: true,
                area: Rect {
                    x: 0,
                    y: 0,
                    width: 3440,
                    height: 1440,
                },
                scale: 1.,
            },
            Screen {
                id: "two".into(),
                primary: false,
                area: Rect {
                    x: -1280,
                    y: -160,
                    width: 1280,
                    height: 720,
                },
                scale: 1.5,
            },
        ]
    }

    #[test]
    fn centers_in_physical_pixels_and_clamps_unplugged_screen() {
        let mut s = Settings::default();
        let displays = screens();
        assert_eq!(
            displays[0].place(&s, (510., 62.)),
            Rect {
                x: 1465,
                y: 0,
                width: 510,
                height: 62
            }
        );
        assert_eq!(
            displays[1].place(&s, (400., 62.)),
            Rect {
                x: -940,
                y: -160,
                width: 600,
                height: 93
            }
        );
        s.docked = false;
        s.anchor = Some(Point {
            x: i32::MIN,
            y: i32::MAX,
        });
        assert_eq!(selected(&displays, "missing"), 0);
        let r = displays[0].place(&s, (4000., 200.));
        assert_eq!(
            r,
            Rect {
                x: 0,
                y: 1240,
                width: 3440,
                height: 200
            }
        );
    }

    #[test]
    fn moving_to_secondary_docks_only_on_release() {
        let mut s = Settings::default();
        let p = Point { x: -800, y: -109 };
        let offset = Point { x: 100, y: 40 };
        drag_to(&mut s, &screens(), p, offset, false);
        assert_eq!(s.monitor, "two");
        assert!(!s.docked);
        assert_eq!(s.anchor.unwrap().x, -900);
        drag_to(&mut s, &screens(), p, offset, true);
        assert!(s.docked && s.anchor.is_none());
    }

    #[test]
    fn pointer_hysteresis_and_hiding_rules_are_independent() {
        let mut s = Settings::default();
        let mut v = Visibility::default();
        let r = screens()[0].place(&s, (600., 60.));
        let cursor = Some(Point { x: r.x + 20, y: 16 });
        assert!(!v.show(&s, true, r, cursor));
        assert!(!v.show(&s, true, screens()[0].place(&s, (200., 60.)), cursor));
        assert!(v.show(&s, true, r, None));
        s.docked = false;
        assert!(v.show(&s, true, r, cursor));
        assert!(!v.show(&s, false, r, None));
        s.auto_hide = false;
        // A normal application can occupy the whole screen without being a game.
        // The game-only preference must leave that window visible.
        v.fullscreen = Fullscreen::No;
        assert!(v.show(&s, false, r, None));
        v.fullscreen = Fullscreen::Lyrics;
        assert!(!v.show(&s, true, r, None));
        s.hide_fullscreen_lyrics = false;
        assert!(v.show(&s, true, r, None));
        s.hide_fullscreen = true;
        assert!(v.show(&s, true, r, None));
        v.fullscreen = Fullscreen::Game;
        assert!(!v.show(&s, true, r, None));
        v.fullscreen = Fullscreen::No;
        v.host_hidden = true;
        assert!(!v.show(&s, true, r, None));
    }
}
