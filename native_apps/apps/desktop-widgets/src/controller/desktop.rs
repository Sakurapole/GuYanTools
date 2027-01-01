use super::*;
use crate::desktop_menu::Menu;

/// Temporary double-click state. The worker owns the original Explorer setting.
#[cfg(windows)]
#[derive(Default)]
pub(super) enum GestureIcons {
    #[default]
    Idle,
    Hidden {
        list: isize,
    },
    Resuming {
        until: Instant,
    },
}

#[derive(Default)]
pub(super) struct Desktop {
    pub menu: Option<Menu>,
    pub pending_toggle: bool,
    pub unavailable: bool,
    pub(super) gesture: DesktopGesture,
    #[cfg(windows)]
    pub(super) gesture_icons: GestureIcons,
    #[cfg(windows)]
    pub(super) layer: Option<super::overlay::Overlay>,
    #[cfg(windows)]
    pub(super) layout: Option<crate::shell_icons::DesktopLayout>,
    #[cfg(windows)]
    pub(super) dirty_images: std::collections::HashSet<PathBuf>,
    #[cfg(windows)]
    pub(super) next_layout: Option<Instant>,
    #[cfg(windows)]
    pub(super) competing: Option<bool>,
    #[cfg(windows)]
    pub(super) events: Option<crate::shell_icons::events::ViewEvents>,
    #[cfg(windows)]
    pub(super) device: Option<crate::surface::SelectionDevice>,
    #[cfg(windows)]
    pub(super) reading_layout: bool,
    #[cfg(windows)]
    pub(super) hiding_native: bool,
    #[cfg(windows)]
    pub(super) switching_native: bool,
    #[cfg(windows)]
    pub(super) retry_native: Option<Instant>,
}

impl Controller {
    pub(super) fn desktop_blanked(&self) -> bool {
        #[cfg(windows)]
        {
            matches!(self.shell.gesture_icons, GestureIcons::Hidden { .. })
        }
        #[cfg(not(windows))]
        {
            false
        }
    }

    pub(super) fn shell_has_icons(&self) -> bool {
        #[cfg(windows)]
        {
            self.shell.layer.is_some()
        }
        #[cfg(not(windows))]
        {
            false
        }
    }

    pub(super) fn sync_desktop(&mut self, startup: bool) {
        if self.preview || self.read_only {
            return;
        }
        self.shell.gesture.reset(platform::left_button_down());
        if !self.layout.options.double_click && self.desktop_blanked() {
            // Don't leave a blank desktop without a gesture to get it back.
            self.set_showing(true, false);
        }
        if !self.layout.options.desktop_menu {
            self.shell.menu = None;
            if startup {
                crate::desktop_menu::clean_previous();
            }
        } else if self.shell.menu.is_none() {
            match Menu::register() {
                Ok(menu) => self.shell.menu = Some(menu),
                Err(message) => {
                    self.layout.options.desktop_menu = false;
                    self.notice(&message, true);
                    self.save_later();
                }
            }
        }
        self.panel
            .global::<Desk>()
            .set_prefs((&self.layout.options).into());
    }

    pub(super) fn set_showing(&mut self, show: bool, from_desktop: bool) {
        if self.showing == show {
            return;
        }
        self.bridge.changed();
        self.showing = show;
        let now = Instant::now();
        self.shell
            .gesture
            .reset(!from_desktop && platform::left_button_down());
        if !show {
            self.rename = None;
            self.dissolve = None;
            self.cancel_drag();
            self.images.drop_desktop_assets();
            #[cfg(windows)]
            {
                self.shell.gesture_icons = if from_desktop && self.host_connected && !self.read_only
                {
                    GestureIcons::Hidden {
                        list: crate::surface::desktop_list() as isize,
                    }
                } else {
                    GestureIcons::Idle
                };
                self.shell.layer = None;
                self.shell.layout = None;
                self.shell.events = None;
                self.shell.device = None;
                self.sync_native_visibility(false, now);
                self.shell.next_layout = None;
            }
        }
        if show {
            self.next_scan = now;
            #[cfg(windows)]
            if self.desktop_blanked() {
                if self.wants_desktop_layer() {
                    // Do not reveal the ungrouped Explorer view between the
                    // gesture and the replacement desktop's first frame.
                    self.shell.gesture_icons = GestureIcons::Resuming {
                        until: now + Duration::from_secs(2),
                    };
                } else {
                    self.shell.gesture_icons = GestureIcons::Idle;
                    self.sync_native_visibility(false, now);
                }
            }
        }
        self.panel.global::<Desk>().set_showing(show);
        if from_desktop {
            self.notice(
                if show {
                    "已恢复桌面组件和图标"
                } else {
                    "已隐藏桌面组件和图标，再次双击空白处可恢复"
                },
                false,
            );
        }
    }

    // Menu commands are explicit user requests. They must reach a suspended
    // controller as well as a controller with only its settings window closed.
    pub(super) fn poll_desktop_menu(&mut self, now: Instant) -> Result<(), PlatformError> {
        if self.busy || self.read_only || self.drag.is_some() {
            return Ok(());
        }
        if let Some(command) = self.shell.menu.as_ref().and_then(Menu::take) {
            match command {
                "create-box" => {
                    self.resume_desktop()?;
                    self.panel_action("add-box", 0, "", now)?;
                }
                "manage" => self.open()?,
                "toggle" => {
                    let show = self.hidden || !self.showing;
                    self.resume_desktop()?;
                    self.set_showing(show, false);
                }
                _ => (),
            }
        }
        Ok(())
    }

    pub(super) fn poll_desktop(&mut self, now: Instant) -> Result<(), PlatformError> {
        if self.busy {
            self.shell.gesture.reset(platform::left_button_down());
            return Ok(());
        }
        if std::mem::take(&mut self.shell.pending_toggle) {
            self.set_showing(!self.showing, false);
        }
        if self.preview || self.read_only || self.busy {
            return Ok(());
        }
        if !self.layout.options.double_click || self.busy || self.drag.is_some() {
            self.shell.gesture.reset(platform::left_button_down());
            return Ok(());
        }
        let down = platform::left_button_down();
        // MSAA hit-testing is cross-process. Only the press/release edges need it.
        if down == self.shell.gesture.down {
            if down && self.shell.gesture.pressed.is_some() {
                self.desktop_pointer(now, down, platform::cursor(), |_| false);
            }
            return Ok(());
        }
        let cursor = platform::cursor();
        #[cfg(windows)]
        let blank = cursor.is_some_and(|point| self.managed_desktop_blank(point));
        #[cfg(not(windows))]
        let blank = cursor.is_some_and(platform::desktop_blank);
        self.desktop_pointer(now, platform::left_button_down(), cursor, |_| blank);
        Ok(())
    }

    pub(super) fn desktop_pointer(
        &mut self,
        now: Instant,
        down: bool,
        cursor: Option<Point>,
        blank: impl FnOnce(Point) -> bool,
    ) {
        if self
            .shell
            .gesture
            .sample(now, down, cursor, platform::double_click_limits(), blank)
        {
            self.set_showing(!self.showing, true);
        }
    }
}

#[derive(Default)]
pub(super) struct DesktopGesture {
    down: bool,
    pressed: Option<(Instant, Point)>,
    previous: Option<(Instant, Point)>,
}

impl DesktopGesture {
    pub(super) fn reset(&mut self, down: bool) {
        *self = Self {
            down,
            ..Self::default()
        };
    }

    fn sample(
        &mut self,
        now: Instant,
        down: bool,
        cursor: Option<Point>,
        limits: (u32, i32, i32),
        blank: impl FnOnce(Point) -> bool,
    ) -> bool {
        let was_down = std::mem::replace(&mut self.down, down);
        if down && !was_down {
            self.pressed = cursor
                .filter(|&point| blank(point))
                .map(|point| (now, point));
            if self.pressed.is_none() {
                self.previous = None;
            }
        } else if was_down {
            let valid = self.pressed.is_some_and(|(time, start)| {
                cursor.is_some_and(|point| {
                    double_click(start, point, now.saturating_duration_since(time), limits)
                })
            });
            if !valid || (!down && !cursor.is_some_and(blank)) {
                self.pressed = None;
                self.previous = None;
            } else if !down {
                let (time, point) = self.pressed.take().unwrap();
                let matches =
                    self.previous
                        .take()
                        .is_some_and(|(previous_time, previous_point)| {
                            double_click(
                                previous_point,
                                point,
                                time.saturating_duration_since(previous_time),
                                limits,
                            )
                        });
                if matches {
                    return true;
                }
                self.previous = Some((time, point));
            }
        }
        false
    }
}

pub(super) fn double_click(
    start: Point,
    end: Point,
    elapsed: Duration,
    (ms, width, height): (u32, i32, i32),
) -> bool {
    elapsed <= Duration::from_millis(ms as u64)
        && (start.x - end.x).abs() <= width / 2
        && (start.y - end.y).abs() <= height / 2
}

#[test]
fn desktop_gesture_uses_the_system_time_and_rectangle() {
    let a = Point { x: 200, y: -300 };
    let limits = (400, 6, 6);
    assert!(double_click(a, a, Duration::from_millis(390), limits));
    assert!(!double_click(a, a, Duration::from_millis(410), limits));
    assert!(!double_click(
        a,
        Point { x: 204, ..a },
        Duration::from_millis(100),
        limits
    ));
}

#[test]
fn desktop_gesture_rejects_selection_drags_and_non_desktop_clicks() {
    let mut gesture = DesktopGesture::default();
    let now = Instant::now();
    let a = Point { x: 800, y: 400 };
    let b = Point { x: 850, y: 410 };
    let mut sample = |ms, down, point, blank| {
        gesture.sample(
            now + Duration::from_millis(ms),
            down,
            Some(point),
            (400, 6, 6),
            |_| blank,
        )
    };
    assert!(!sample(0, true, a, true));
    assert!(!sample(10, true, b, true));
    assert!(!sample(20, false, a, true));
    assert!(!sample(30, true, a, true));
    assert!(!sample(40, false, a, true));
    assert!(!sample(50, true, a, false));
    assert!(!sample(60, false, a, true));
    assert!(!sample(70, true, a, true));
    assert!(!sample(80, false, a, true));
    assert!(!sample(90, true, a, true));
    assert!(sample(100, false, a, true));
}
