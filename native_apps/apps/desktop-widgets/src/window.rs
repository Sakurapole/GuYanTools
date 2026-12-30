use crate::{
    model::{Card, Id, Layout},
    organizer::{Group, Item},
    placement::{selected, Point, Rect, Screen},
    platform,
    view::{FileRows, Images, Navigation},
    worker::Event,
    CardWindow, UiTheme,
};
use slint::winit_030::{winit::event::WindowEvent, EventResult, WinitWindowAccessor};
use slint::{ComponentHandle, Model, PhysicalPosition, PhysicalSize, PlatformError};
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::mpsc::Sender,
    time::{Duration, Instant},
};

#[derive(Clone)]
pub enum Handle {
    Move,
    Resize(crate::placement::ResizeEdge),
    // A box drag freezes its selected file identities at pointer-down. The
    // desktop layer already owns its own selection, so its vector is empty.
    File(Item, Vec<PathBuf>),
    BoxTab(Id),
}

pub struct Drag {
    pub id: Id,
    pub handle: Handle,
    pub start: Point,
    pub bounds: Rect,
    pub initial_scale: f32,
    pub original: Option<crate::model::Placement>,
    pub active: bool,
    pub target: Option<Id>,
    #[cfg(windows)]
    pub desktop: Option<DesktopDrag>,
}

#[cfg(windows)]
pub struct DesktopDrag {
    pub name: PathBuf,
    pub offset: Point,
}

impl Drag {
    pub fn delta(&self, pt: Point) -> (i32, i32) {
        (pt.x - self.start.x, pt.y - self.start.y)
    }

    pub fn screen<'a>(&self, screens: &'a [Screen], pt: Point, old: &str) -> &'a Screen {
        match self.handle {
            Handle::Move | Handle::BoxTab(_) => screens
                .iter()
                .find(|s| s.work.contains(pt))
                .unwrap_or_else(|| selected(screens, old)),
            _ => selected(screens, old),
        }
    }
}

struct Tween {
    from: f32,
    to: f32,
    start: Instant,
}

impl Tween {
    fn new(from: f32) -> Self {
        Self {
            from,
            to: from,
            start: Instant::now(),
        }
    }

    fn sample(&self, now: Instant) -> f32 {
        let t = (now.saturating_duration_since(self.start).as_secs_f32() / 0.20).min(1.);
        self.to + (self.from - self.to) * (1. - t).powi(3)
    }

    fn update(&mut self, target: bool, now: Instant, motion: bool) -> f32 {
        let to = if target { 1. } else { 0. };
        if to != self.to {
            self.from = self.sample(now);
            self.start = now;
            self.to = to;
        }
        if !motion {
            self.from = to;
        }
        self.sample(now)
    }
}

pub struct Widget {
    pub ui: CardWindow,
    pub nav: Navigation,
    pub placed: Option<Rect>,
    /// Transient work-area correction. Never committed to the saved placement.
    pub fitted: Option<Rect>,
    reveal: Tween,
    expansion: Tween,
    hover_since: Option<Instant>,
    last_hover: Option<Instant>,
    wait_for_leave: bool,
    pub expanded_by_hover: bool,
    #[cfg(windows)]
    pub surface: Option<crate::surface::DesktopSurface>,
    pub unavailable: bool,
    pub available: bool,
}

impl Widget {
    pub fn new(card: &Card, tx: Sender<Event>, desktop: bool) -> Result<Self, PlatformError> {
        let id = card.id;
        #[cfg(windows)]
        let (ui, surface) = if desktop {
            let (ui, surface) = crate::surface::DesktopSurface::new(id, tx.clone())?;
            (ui, Some(surface))
        } else {
            (CardWindow::new()?, None)
        };
        #[cfg(not(windows))]
        let ui = CardWindow::new()?;
        if !desktop {
            let drop_sender = tx.clone();
            let weak = ui.as_weak();
            let mut cursor: Option<slint::LogicalPosition> = None;
            ui.window().on_winit_window_event(move |_, event| {
                if let Some(window) = weak.upgrade() {
                    match event {
                        WindowEvent::Focused(false) => {
                            let edit = window.global::<crate::TitleEdit>();
                            if edit.get_active() {
                                edit.invoke_finish(crate::TitleEnd::Blur);
                            }
                        }
                        WindowEvent::CursorMoved { position, .. } => {
                            let scale = window.window().scale_factor();
                            cursor = Some(slint::LogicalPosition::new(
                                position.x as f32 / scale,
                                position.y as f32 / scale,
                            ));
                        }
                        WindowEvent::MouseInput {
                            state: slint::winit_030::winit::event::ElementState::Pressed,
                            ..
                        } => {
                            let edit = window.global::<crate::TitleEdit>();
                            if edit.get_active()
                                && cursor.is_some_and(|p| !edit.invoke_contains(p.x, p.y))
                            {
                                edit.invoke_finish(crate::TitleEnd::Blur);
                            }
                        }
                        WindowEvent::HoveredFile(_) if window.get_data().kind == "desktop" => {
                            window.set_drop_target(true)
                        }
                        WindowEvent::HoveredFileCancelled => window.set_drop_target(false),
                        WindowEvent::DroppedFile(path) => {
                            window.set_drop_target(false);
                            let _ = drop_sender.send(Event::DropFiles(id, vec![path.clone()]));
                        }
                        _ => (),
                    }
                }
                EventResult::Propagate
            });
        }
        let sender = tx.clone();
        let selection = ui.as_weak();
        ui.on_select_range(move |area, extend| {
            let Some(ui) = selection.upgrade() else {
                return;
            };
            let files = ui.get_data().files;
            let Some(rows) = files.as_any().downcast_ref::<FileRows>() else {
                return;
            };
            let focus = rows.pick_range(area, extend);
            ui.set_selected(focus);
            ui.set_selected_count(rows.picked_count() as i32);
        });
        let window = ui.as_weak();
        #[cfg(windows)]
        let pointer = surface.as_ref().map(|surface| surface.action_pointer());
        ui.on_action(move |key, i| {
            let point = || {
                #[cfg(windows)]
                if let Some(pt) = pointer.as_ref().and_then(|p| p.get()) {
                    return Some(pt);
                }
                platform::cursor()
            };
            let picking = matches!(
                key.as_str(),
                "drag-file"
                    | "file-click"
                    | "toggle-file"
                    | "extend-file"
                    | "clear-files"
                    | "shell-file-menu"
            );
            if !picking && !matches!(key.as_str(), "open-file" | "location" | "unpin-file") {
                let _ = sender.send(Event::Card(id, key.to_string(), i, point()));
                return;
            }
            // Use exactly the snapshot that rendered the clicked row, both
            // for immediate feedback and for actions deferred to the controller.
            let Some(ui) = window.upgrade() else {
                return;
            };
            let files = ui.get_data().files;
            let Some(rows) = files.as_any().downcast_ref::<FileRows>() else {
                return;
            };
            let index = i as usize;
            if picking {
                if key != "clear-files" && rows.get(index).is_none() {
                    return;
                }
                let focus = rows.pick(key.as_str(), index);
                ui.set_selected(focus);
                ui.set_selected_count(rows.picked_count() as i32);
                // Capture the group on the input thread. A second click can
                // change the selection before the controller drains this event.
                match key.as_str() {
                    "shell-file-menu" => {
                        if let Some(at) = point() {
                            let _ = sender.send(Event::FileMenu(id, i, rows.paths_for(index), at));
                        }
                    }
                    "drag-file" if ui.get_data().kind == "desktop" => {
                        let _ = sender.send(Event::FileDrag(id, i, rows.paths_for(index), point()));
                    }
                    _ => (),
                }
                return;
            }
            if let Some(item) = rows.get(index) {
                let _ = sender.send(Event::FileAction(
                    id,
                    key.to_string(),
                    i,
                    item.path.clone(),
                    point(),
                ));
            }
        });
        ui.window()
            .on_close_requested(|| slint::CloseRequestResponse::KeepWindowShown);
        Ok(Self {
            ui,
            nav: Navigation::default(),
            placed: None,
            fitted: None,
            reveal: Tween::new(0.),
            expansion: Tween::new(if card.folded { 0. } else { 1. }),
            hover_since: None,
            last_hover: None,
            wait_for_leave: false,
            expanded_by_hover: false,
            #[cfg(windows)]
            surface,
            unavailable: false,
            available: true,
        })
    }

    pub fn sync(
        &mut self,
        card: &Card,
        layout: &Layout,
        groups: &BTreeMap<Id, Group>,
        images: &mut Images,
        motion: bool,
    ) {
        let previous = self.nav.visible.clone();
        let selected = self.ui.get_selected();
        let face = self.nav.face(card, layout, groups, images, false);
        if !std::rc::Rc::ptr_eq(&previous, &self.nav.visible) {
            self.ui.set_selecting(false);
            self.ui
                .set_selected(self.nav.visible.restore_picks(&previous, selected));
            self.ui
                .set_selected_count(self.nav.visible.picked_count() as i32);
        }
        if card.folded || card.click_through {
            self.ui.set_selecting(false);
        }
        if face.folded && !self.ui.get_data().folded {
            self.wait_for_leave = self.ui.get_hovered();
            self.expanded_by_hover = false;
        }
        let skin = images.skin(card.look.as_ref().unwrap_or(&layout.look));
        #[cfg(windows)]
        if let Some(surface) = &mut self.surface {
            surface.set_interactive_bar(
                face.click_through
                    .then_some((crate::view::HEADER_HEIGHT, skin.title_bottom)),
            );
        }
        self.ui.set_data(face);
        self.apply_skin(skin, motion);
    }

    pub fn apply_skin(&self, skin: crate::Skin, motion: bool) {
        crate::view::theme(&self.ui, skin.dark);
        self.ui
            .global::<UiTheme>()
            .set_liquid_glass(skin.liquid_glass);
        self.ui.global::<crate::Paint>().set_acrylic(skin.acrylic);
        self.ui.global::<UiTheme>().set_reduced_motion(!motion);
        self.ui.set_skin(skin);
    }

    /// Changing the active tab should not fade out the entire box.
    pub fn reveal_now(&mut self) {
        self.reveal = Tween::new(1.);
        self.ui.set_reveal(1.);
    }

    pub fn hide(&mut self) -> Result<(), PlatformError> {
        self.ui.set_selecting(false);
        self.ui.set_menu_open(false);
        self.ui.set_hovered(false);
        self.reveal = Tween::new(0.);
        self.placed = None;
        self.hover_since = None;
        self.last_hover = None;
        self.wait_for_leave = false;
        self.expanded_by_hover = false;
        self.unavailable = false;
        #[cfg(windows)]
        if let Some(surface) = self.surface.as_mut() {
            surface.hide();
        }
        if self.ui.window().is_visible() {
            self.ui.hide()?;
        }
        Ok(())
    }

    pub fn native_handle(&self) -> Option<isize> {
        #[cfg(windows)]
        if let Some(surface) = &self.surface {
            return Some(surface.input_hwnd() as isize);
        }
        None
    }

    pub fn hit(&self, pt: Point) -> bool {
        #[cfg(windows)]
        if let Some(surface) = &self.surface {
            return surface.hit(pt);
        }
        platform::under_cursor(self.ui.window(), pt)
    }

    pub fn tick(&mut self, card: &Card, scene: &Scene<'_>) -> Result<bool, PlatformError> {
        let show = scene.show && self.available && scene.layout.shown(card);
        let reveal = self.reveal.update(show, scene.now, scene.motion);
        if !show && reveal <= 0. {
            if self.placed.is_some() {
                self.hide()?;
            }
            return Ok(false);
        }
        let screen = selected(scene.screens, &card.pos.monitor);
        let mut rect = self
            .fitted
            .unwrap_or_else(|| screen.fit(&card.pos, scene.layout.options.adapt));
        let window = self.ui.window();
        let hovered = scene
            .cursor
            .is_some_and(|pt| self.placed.is_some_and(|area| area.contains(pt)) && self.hit(pt));
        if self.ui.get_hovered() != hovered {
            self.ui.set_hovered(hovered);
        }
        if !hovered {
            self.wait_for_leave = false;
        }
        if hovered && !self.wait_for_leave {
            self.hover_since.get_or_insert(scene.now);
            self.last_hover = Some(scene.now);
        } else {
            self.hover_since = None;
        }
        let expand = card.folded
            && !self.wait_for_leave
            && card
                .hover_expand
                .unwrap_or(scene.layout.options.hover_expand);
        if !expand
            || self
                .last_hover
                .is_none_or(|t| scene.now.duration_since(t) > Duration::from_millis(380))
        {
            self.expanded_by_hover = false;
        } else if self
            .hover_since
            .is_some_and(|t| scene.now.duration_since(t) >= Duration::from_millis(260))
        {
            self.expanded_by_hover = true;
        }
        let expanded = !card.folded || self.expanded_by_hover;
        let progress = self.expansion.update(expanded, scene.now, scene.motion);
        let bar = screen.physical(crate::view::HEADER_HEIGHT).min(rect.h);
        let bottom = card
            .look
            .as_ref()
            .unwrap_or(&scene.layout.look)
            .title_bottom;
        let full_height = rect.h;
        rect.h = bar + ((rect.h - bar) as f32 * progress).round() as i32;
        if bottom {
            rect.y += full_height - rect.h;
        }
        if self.ui.get_expansion() != progress {
            self.ui.set_expansion(progress);
        }
        if self.ui.get_reveal() != reveal {
            self.ui.set_reveal(reveal);
        }
        #[cfg(windows)]
        if self.ui.get_selecting() && platform::escape_down() {
            self.ui.set_selecting(false);
        }
        let animating =
            reveal != self.reveal.to || progress != self.expansion.to || self.ui.get_selecting();
        #[cfg(windows)]
        if let Some(surface) = &mut self.surface {
            if !window.is_visible() {
                self.ui.show()?;
            }
            self.unavailable = !surface.present(rect, screen.scale, scene.check_screen);
            self.placed = Some(rect);
            return Ok(animating || (scene.motion && surface.painted));
        }
        if self.placed != Some(rect) || !window.is_visible() {
            window.set_position(PhysicalPosition::new(rect.x, rect.y));
            window.set_size(PhysicalSize::new(
                rect.w.max(1) as u32,
                rect.h.max(1) as u32,
            ));
            if !window.is_visible() {
                self.ui.show()?;
            }
            self.placed = Some(rect);
        }
        Ok(animating)
    }
}

pub struct Scene<'a> {
    pub now: Instant,
    pub screens: &'a [Screen],
    pub layout: &'a Layout,
    pub show: bool,
    pub motion: bool,
    pub check_screen: bool,
    pub cursor: Option<Point>,
}

#[test]
fn fold_reverses_from_the_current_frame_and_reduced_motion_snaps() {
    let now = Instant::now();
    let mut t = Tween::new(0.);
    assert_eq!(t.update(true, now, true), 0.);
    let halfway = now + Duration::from_millis(75);
    let x = t.update(true, halfway, true);
    assert!(x > 0. && x < 1.);
    assert!((t.update(false, halfway, true) - x).abs() < 0.001);
    assert_eq!(t.update(false, halfway, false), 0.);
    assert_eq!(t.update(true, halfway, false), 1.);
}
