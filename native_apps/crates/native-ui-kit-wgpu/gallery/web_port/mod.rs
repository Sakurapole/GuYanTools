use guyantools_native_ui_contract::gallery::{
    input::{Event, Input, Key, Visuals},
    tree::{self, Ink, Kind as TreeKind, Scene},
    Gallery,
};
use guyantools_native_ui_kit_wgpu::{
    Canvas, Color, Rect, ThemeMode, ThemePalette, UiFont, WindowRenderer,
};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{CursorIcon, Window};

mod action;
mod effects;
mod foundation;
mod input;
mod layout;
mod row;
mod selection;
mod vectors;

#[derive(Clone, Debug, PartialEq)]
struct TreeButton {
    bounds: Rect,
    index: usize,
    disabled: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct TreeTarget {
    buttons: Vec<TreeButton>,
    inputs: Vec<Input>,
    focused: Option<usize>,
    point: Option<(f32, f32)>,
}

impl TreeTarget {
    fn set_scene(&mut self, scene: &Scene, origin: (f32, f32)) {
        let buttons = scene
            .items
            .iter()
            .filter_map(|item| match &item.kind {
                TreeKind::Button {
                    disabled, index, ..
                } => Some(TreeButton {
                    bounds: Rect::new(
                        origin.0 + item.x,
                        origin.1 + item.y,
                        item.width,
                        item.height,
                    ),
                    index: *index,
                    disabled: *disabled,
                }),
                _ => None,
            })
            .collect::<Vec<_>>();
        if buttons != self.buttons {
            let point = self.point;
            self.buttons = buttons;
            self.reset();
            self.point = point;
            self.update_pointer();
        } else if self.inputs.len() != self.buttons.len() {
            self.reset();
        }
    }

    fn reset(&mut self) {
        self.inputs = self
            .buttons
            .iter()
            .map(|button| Input::new(!button.disabled))
            .collect();
        self.focused = None;
        self.point = None;
    }

    fn hit(&self) -> Option<usize> {
        let (x, y) = self.point?;
        self.buttons
            .iter()
            .enumerate()
            .rev()
            .find(|(_, button)| !button.disabled && button.bounds.contains(x, y))
            .map(|(ordinal, _)| ordinal)
    }

    fn update_pointer(&mut self) {
        let hit = self.hit();
        for (ordinal, input) in self.inputs.iter_mut().enumerate() {
            input.handle(if self.point.is_some() {
                Event::Move(Some(ordinal) == hit)
            } else {
                Event::LeaveWindow
            });
        }
    }

    fn pointer(&mut self, point: Option<(f32, f32)>) {
        self.point = point;
        self.update_pointer();
    }

    fn inside(&self) -> bool {
        self.hit().is_some()
    }

    fn mouse(&mut self, down: bool) -> Option<usize> {
        let hit = self.hit();
        if down {
            self.focused = hit;
            for (ordinal, input) in self.inputs.iter_mut().enumerate() {
                input.handle(if Some(ordinal) == hit {
                    Event::Down(true)
                } else {
                    Event::Down(false)
                });
            }
            return None;
        }
        let mut activated = None;
        for (ordinal, input) in self.inputs.iter_mut().enumerate() {
            if input.handle(Event::Up(Some(ordinal) == hit)) {
                activated = self.buttons.get(ordinal).map(|button| button.index);
            }
        }
        activated
    }

    fn blur(&mut self) {
        self.point = None;
        self.focused = None;
        for input in &mut self.inputs {
            input.handle(Event::Blur);
        }
    }

    fn key(&mut self, code: PhysicalKey, down: bool, repeat: bool) -> Option<usize> {
        if repeat {
            return None;
        }
        let key = match code {
            PhysicalKey::Code(KeyCode::Tab) => Key::Tab,
            PhysicalKey::Code(KeyCode::Space) => Key::Space,
            PhysicalKey::Code(KeyCode::Enter | KeyCode::NumpadEnter) => Key::Enter,
            PhysicalKey::Code(KeyCode::Escape) => Key::Escape,
            _ => return None,
        };
        if down && key == Key::Tab {
            let next = if self.inputs.is_empty() {
                None
            } else {
                match self.focused {
                    Some(current) => (1..=self.inputs.len())
                        .map(|offset| (current + offset) % self.inputs.len())
                        .find(|ordinal| !self.buttons[*ordinal].disabled),
                    None => self
                        .buttons
                        .iter()
                        .enumerate()
                        .find(|(_, button)| !button.disabled)
                        .map(|(ordinal, _)| ordinal),
                }
            };
            for input in &mut self.inputs {
                input.handle(Event::Blur);
            }
            self.focused = next;
            if let Some(ordinal) = next {
                self.inputs[ordinal].handle(Event::KeyDown(Key::Tab));
            }
            return None;
        }
        let ordinal = self.focused?;
        let activated = self.inputs.get_mut(ordinal)?.handle(if down {
            Event::KeyDown(key)
        } else {
            Event::KeyUp(key)
        });
        if activated {
            self.buttons.get(ordinal).map(|button| button.index)
        } else {
            None
        }
    }

    fn visuals(&self, index: usize) -> Visuals {
        self.buttons
            .iter()
            .position(|button| button.index == index)
            .and_then(|ordinal| self.inputs.get(ordinal))
            .map(|input| input.visuals(&serde_json::Value::Null))
            .unwrap_or_default()
    }
}

#[derive(Default)]
pub struct Generated {
    font: Option<UiFont>,
    pub target: input::Target,
    tree: TreeTarget,
    tree_active: bool,
    motion: guyantools_native_ui_contract::gallery::SwitchMotion,
    press_motion: guyantools_native_ui_contract::gallery::ScalarMotion,
    hover_motion: guyantools_native_ui_contract::gallery::ScalarMotion,
    animating: bool,
}
impl Generated {
    pub fn sync(&mut self, g: &Gallery) {
        self.tree_active = g.generated() && tree::supports(g.component());
        self.tree = TreeTarget::default();
        self.target = input::Target::new(g.generated() && g.props()["disabled"] != true);
        if !g.generated() || !matches!(g.component(), "switch" | "setting-row") {
            self.motion = Default::default();
            self.press_motion = Default::default();
            self.hover_motion = Default::default();
            self.animating = false;
        }
    }
    pub fn animating(&self) -> bool {
        self.animating
    }
    pub fn pointer(&mut self, w: &Window, point: Option<(f32, f32)>) {
        if self.tree_active {
            let prior = self.tree.clone();
            self.tree.pointer(point);
            if self.tree != prior {
                w.request_redraw();
            }
        } else {
            let prior = self.target.state;
            self.target.pointer(point);
            if self.target.state != prior {
                w.request_redraw();
            }
        }
        self.cursor(w);
    }
    pub fn blur(&mut self) {
        if self.tree_active {
            self.tree.blur();
        } else {
            self.target.blur();
        }
    }
    pub fn tree_active(&self) -> bool {
        self.tree_active
    }
    pub fn tree_mouse(&mut self, down: bool) -> Option<usize> {
        self.tree_active.then(|| self.tree.mouse(down)).flatten()
    }
    pub fn tree_key(&mut self, code: PhysicalKey, down: bool, repeat: bool) -> Option<usize> {
        self.tree_active
            .then(|| self.tree.key(code, down, repeat))
            .flatten()
    }
    fn cursor(&self, w: &Window) {
        let inside = if self.tree_active {
            self.tree.inside()
        } else {
            self.target.inside()
        };
        w.set_cursor(if inside {
            CursorIcon::Pointer
        } else {
            CursorIcon::Default
        });
    }

    fn tree_scene(canvas: &Canvas, gallery: &Gallery, available: f32) -> Option<Scene> {
        tree::scene(
            gallery.component(),
            gallery.props(),
            available,
            |text, font| canvas.styled_width(text, font.family, font.weight, font.size),
        )
    }

    fn tree_color(theme: ThemePalette, ink: Ink) -> Color {
        match ink {
            Ink::None => theme.background.alpha(0.),
            Ink::Surface => theme.surface,
            Ink::MutedSurface => theme.surface_muted,
            Ink::Text => theme.text,
            Ink::Muted => theme.text.alpha(0.65),
            Ink::Border => theme.border,
        }
    }

    fn tree_shadow(canvas: &mut Canvas, bounds: Rect, radius: f32, level: u8, mode: ThemeMode) {
        let (offset, blur, base) = match (mode, level) {
            (ThemeMode::Light, 1) => (4., 12., 0.03),
            (ThemeMode::Light, _) => (8., 24., 0.08),
            (ThemeMode::Dark, 1) => (4., 12., 0.22),
            (ThemeMode::Dark, _) => (8., 24., 0.28),
        };
        let color = if mode == ThemeMode::Dark {
            Color(0., 0., 0., base)
        } else {
            Color(15. / 255., 23. / 255., 42. / 255., base)
        };
        for step in 1..=8 {
            let spread = blur * step as f32 / 8.;
            let alpha = color.3 * (1. - step as f32 / 9.);
            canvas.rounded_rect(
                Rect::new(
                    bounds.x - spread,
                    bounds.y + offset - spread,
                    bounds.width + spread * 2.,
                    bounds.height + spread * 2.,
                ),
                radius + spread,
                color.alpha(alpha),
            );
        }
    }

    fn draw_tree(
        tree: &mut TreeTarget,
        canvas: &mut Canvas,
        scene: &Scene,
        mode: ThemeMode,
        theme: ThemePalette,
        width: f32,
        height: f32,
    ) {
        let origin = ((width - scene.width) / 2., (height - scene.height) / 2.);
        tree.set_scene(scene, origin);
        for item in &scene.items {
            let x = origin.0 + item.x;
            let y = origin.1 + item.y;
            match &item.kind {
                TreeKind::Box {
                    fill,
                    border,
                    radius,
                    shadow,
                } => {
                    let bounds = Rect::new(x, y, item.width, item.height);
                    if *shadow > 0 {
                        Self::tree_shadow(canvas, bounds, *radius, *shadow, mode);
                    }
                    if *fill != Ink::None {
                        canvas.rounded_rect(bounds, *radius, Self::tree_color(theme, *fill));
                    }
                    if *border > 0. {
                        canvas.rounded_border(
                            bounds,
                            *radius,
                            *border,
                            Self::tree_color(theme, Ink::Border),
                        );
                    }
                }
                TreeKind::Rule => {
                    canvas.rounded_rect(
                        Rect::new(x, y, item.width, item.height),
                        0.,
                        Self::tree_color(theme, Ink::Border),
                    );
                }
                TreeKind::Text { text, font } => {
                    canvas.styled_label(
                        text,
                        Rect::new(x, y, item.width, item.height),
                        font.family,
                        font.weight,
                        font.size,
                        Self::tree_color(theme, font.ink),
                    );
                }
                TreeKind::Button {
                    label,
                    disabled,
                    index,
                } => {
                    let visuals = tree.visuals(*index);
                    let mut action = action::Action::new(action::Kind::GtButton);
                    action.size = action::Size::Sm;
                    action.variant = action::Variant::Secondary;
                    action.disabled = *disabled;
                    action.hovered = visuals.hovered;
                    action.pressed = visuals.pressed;
                    action.focused = visuals.focused;
                    action.label = label;
                    action.block_width = Some(item.width);
                    action.paint(canvas, mode, x, y);
                }
            }
        }
    }

    pub fn draw(
        &mut self,
        window: &Window,
        renderer: &mut WindowRenderer,
        g: &Gallery,
        mode: ThemeMode,
    ) {
        let size = window.inner_size();
        let scale = window.scale_factor() as f32;
        let (width, height) = (size.width as f32 / scale, size.height as f32 / scale);
        let theme = ThemePalette::from_mode(mode);
        let font = self
            .font
            .get_or_insert_with(|| UiFont::system().expect("Gallery needs a system font"));
        let Some(mut canvas) = Canvas::new(font, size.width, size.height, scale, theme.background)
        else {
            return;
        };
        let props = g.props();
        let kind = g.component();
        if self.tree_active {
            if let Some(scene) = Self::tree_scene(&canvas, g, (width - 48.).clamp(0., 440.)) {
                Self::draw_tree(
                    &mut self.tree,
                    &mut canvas,
                    &scene,
                    mode,
                    theme,
                    width,
                    height,
                );
                renderer.draw_canvas(&canvas);
                self.cursor(window);
                return;
            }
            self.tree = TreeTarget::default();
            renderer.draw_canvas(&canvas);
            self.cursor(window);
            return;
        }
        self.animating = false;
        let visuals = self.target.state.visuals(props);
        let reduced = props["reducedMotion"] == true || props["disabled"] == true;
        let now = std::time::Instant::now();
        let (press_progress, press_animating) = self.press_motion.frame(now, visuals.pressed as u8 as f32, reduced, foundation::PRESS_MS, foundation::SETTLE);
        let (hover_progress, hover_animating) = self.hover_motion.frame(now, visuals.hovered as u8 as f32, reduced, foundation::SWITCH_MS, foundation::SETTLE);
        self.animating |= press_animating || hover_animating;
        let bounds = if let Some(mut button) =
            action::Action::from_story(kind, props, (width - 48.).max(0.))
        {
            button.hovered = visuals.hovered;
            button.pressed = visuals.pressed;
            button.press_progress = Some(press_progress);
            button.hover_progress = Some(hover_progress);
            button.focused = visuals.focused;
            let (w, h) = button.layout(mode).extent(&canvas);
            let (x, y) = ((width - w) / 2., (height - h) / 2.);
            let hit = button.paint(&mut canvas, mode, x, y);
            hit.click(x + w / 2., y + h / 2.).then_some(hit.bounds)
        } else {
            let mut mark = selection::Selection::from_props(props);
            mark.mode = mode;
            mark.hovered = visuals.hovered;
            mark.pressed = visuals.pressed;
            mark.press_progress = Some(press_progress);
            mark.hover_progress = Some(hover_progress);
            mark.focused = visuals.focused;
            let control = if kind == "setting-row" {
                "switch"
            } else {
                kind
            };
            if control == "switch" {
                let (progress, running) = self.motion.frame(
                    std::time::Instant::now(),
                    mark.checked,
                    props["reducedMotion"] == true || mark.disabled,
                    foundation::SWITCH_MS,
                    foundation::SETTLE,
                );
                mark.progress = Some(progress);
                self.animating = running;
            }
            let (w, h) = mark.extent(control).expect("supported generated selection");
            let label = if control == "switch" {
                ""
            } else {
                props["label"].as_str().unwrap_or_default()
            };
            let caption = mark.caption(control).filter(|_| !label.is_empty());
            let text = caption.as_ref().map_or(0., |s| {
                canvas
                    .styled_width(label, s.family, s.weight, s.size)
                    .ceil()
            });
            let total = w + caption.as_ref().map_or(0., |s| s.gap + text);
            let (x, y) = if kind == "setting-row" {
                layout::paint(&mut canvas, mode, props, width, height, (w, h))
            } else {
                ((width - total) / 2., (height - h) / 2.)
            };
            let (mx, my) = (x + w / 2., y + h / 2.);
            let next = match control {
                "checkbox" => mark
                    .checkbox(&mut canvas, theme, x, y, props["indeterminate"] == true)
                    .click(mx, my)
                    .map(|(checked, _)| checked),
                "radio" => mark.radio(&mut canvas, theme, x, y).click(mx, my),
                _ => mark.switch(&mut canvas, theme, x, y).click(mx, my),
            };
            if let Some(s) = caption {
                let mut ink = theme.text;
                ink.3 *= s.opacity;
                canvas.styled_label(
                    label,
                    Rect::new(x + w + s.gap, y, text, h),
                    s.family,
                    s.weight,
                    s.size,
                    ink,
                );
            }
            // A checked radio is still focusable; Gallery suppresses its no-op change.
            (next.is_some() || (control == "radio" && mark.checked && !mark.disabled))
                .then_some(Rect::new(x, y, total, h))
        };
        renderer.draw_canvas(&canvas);
        self.target.place(bounds);
        self.cursor(window);
        if visuals != self.target.state.visuals(props) {
            window.request_redraw();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn button(
        x: f32,
        index: usize,
        disabled: bool,
    ) -> guyantools_native_ui_contract::gallery::tree::Item {
        guyantools_native_ui_contract::gallery::tree::Item {
            x,
            y: 5.,
            width: 40.,
            height: 30.,
            kind: TreeKind::Button {
                label: format!("Button {index}"),
                disabled,
                index,
            },
        }
    }

    #[test]
    fn tree_target_targets_toolbar_panel_header_and_ignores_card_blank_space() {
        let toolbar = Scene {
            width: 200.,
            height: 40.,
            items: vec![button(0., 0, false), button(160., 1, false)],
        };
        let mut target = TreeTarget::default();
        target.set_scene(&toolbar, (20., 30.));
        target.pointer(Some((40., 50.)));
        target.mouse(true);
        assert_eq!(target.mouse(false), Some(0));
        target.pointer(Some((200., 50.)));
        target.mouse(true);
        assert_eq!(target.mouse(false), Some(1));
        target.pointer(Some((120., 50.)));
        target.mouse(true);
        assert_eq!(target.mouse(false), None);

        let panel_header = Scene {
            width: 200.,
            height: 40.,
            items: vec![button(155., 0, false)],
        };
        target.set_scene(&panel_header, (20., 30.));
        target.pointer(Some((195., 50.)));
        target.mouse(true);
        assert_eq!(target.mouse(false), Some(0));

        let card = Scene {
            width: 200.,
            height: 80.,
            items: vec![guyantools_native_ui_contract::gallery::tree::Item {
                x: 0.,
                y: 0.,
                width: 200.,
                height: 80.,
                kind: TreeKind::Box {
                    fill: Ink::Surface,
                    border: 1.,
                    radius: 8.,
                    shadow: 1,
                },
            }],
        };
        target.set_scene(&card, (20., 30.));
        target.pointer(Some((120., 70.)));
        target.mouse(true);
        assert_eq!(target.mouse(false), None);
    }

    #[test]
    fn generated_tree_scene_keeps_toolbar_actions_intrinsic_and_card_noninteractive() {
        let font = UiFont::system().unwrap();
        let theme = ThemePalette::from_mode(ThemeMode::Light);
        let canvas = Canvas::new(&font, 320, 160, 1., theme.background).unwrap();
        let mut gallery = Gallery::default();

        assert!(gallery.set_story(serde_json::json!({
            "component": "toolbar",
            "implementation": "generated",
            "props": {
                "items": [{"label":"New"}, {"label":"Refresh"}],
                "density": "compact",
                "wrap": true
            }
        })));
        let toolbar = Generated::tree_scene(&canvas, &gallery, 240.).unwrap();
        let toolbar_buttons = toolbar
            .items
            .iter()
            .filter_map(|item| matches!(&item.kind, TreeKind::Button { .. }).then_some(item))
            .collect::<Vec<_>>();
        assert_eq!(toolbar_buttons.len(), 2);
        assert!(toolbar_buttons[0].x < toolbar_buttons[1].x);

        assert!(gallery.set_story(serde_json::json!({
            "component": "panel-header",
            "implementation": "generated",
            "props": {
                "heading": "Files",
                "subtitle": "Local workspace",
                "actionLabel": "Add"
            }
        })));
        let panel = Generated::tree_scene(&canvas, &gallery, 240.).unwrap();
        let panel_buttons = panel
            .items
            .iter()
            .filter_map(|item| matches!(item.kind, TreeKind::Button { .. }).then_some(item))
            .collect::<Vec<_>>();
        assert_eq!(panel_buttons.len(), 1);
        assert!(panel_buttons[0].x > panel.width / 2.);

        assert!(gallery.set_story(serde_json::json!({
            "component": "card",
            "implementation": "generated",
            "props": {
                "heading": "Workspace",
                "description": "No pending changes"
            }
        })));
        let card = Generated::tree_scene(&canvas, &gallery, 240.).unwrap();
        assert!(!card
            .items
            .iter()
            .any(|item| matches!(item.kind, TreeKind::Button { .. })));
    }

    #[test]
    fn tree_target_cycles_focus_and_dispatches_matching_keyboard_release() {
        let scene = Scene {
            width: 120.,
            height: 40.,
            items: vec![button(0., 0, false), button(80., 1, false)],
        };
        let mut target = TreeTarget::default();
        target.set_scene(&scene, (0., 0.));
        assert_eq!(
            target.key(PhysicalKey::Code(KeyCode::Tab), true, false),
            None
        );
        assert_eq!(
            target.key(PhysicalKey::Code(KeyCode::Space), true, false),
            None
        );
        assert_eq!(
            target.key(PhysicalKey::Code(KeyCode::Space), false, false),
            Some(0)
        );
        assert_eq!(
            target.key(PhysicalKey::Code(KeyCode::Tab), true, false),
            None
        );
        assert_eq!(
            target.key(PhysicalKey::Code(KeyCode::Enter), true, false),
            None
        );
        assert_eq!(
            target.key(PhysicalKey::Code(KeyCode::Enter), false, false),
            Some(1)
        );
    }
}
