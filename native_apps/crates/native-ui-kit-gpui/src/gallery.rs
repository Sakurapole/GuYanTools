use crate::{theme_tokens, ComponentAction, GpuiComponentKind, GpuiTheme, NativeComponent};
use gpui::{
    div, prelude::*, px, rgb, size, App, Application, Bounds, Context, Entity, Timer,
    TitlebarOptions, Window, WindowBounds, WindowOptions,
};
use guyantools_native_ui_contract::gallery::{
    input::{Event, Input, Key, Visuals},
    tree::{Kind as TreeKind, Scene},
    Gallery,
};
use guyantools_ui_tokens::ThemeMode;
use serde_json::Value;
use std::time::Duration;

#[path = "../gallery/web_port/mod.rs"]
mod web_port;

#[derive(Clone, Debug, PartialEq)]
struct TreeButton {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    index: usize,
    disabled: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct TreeInput {
    buttons: Vec<TreeButton>,
    inputs: Vec<Input>,
    focused: Option<usize>,
    point: Option<(f32, f32)>,
}

impl TreeInput {
    fn set_scene(&mut self, scene: &Scene) {
        let buttons = scene
            .items
            .iter()
            .filter_map(|item| match &item.kind {
                TreeKind::Button {
                    disabled, index, ..
                } => Some(TreeButton {
                    x: item.x,
                    y: item.y,
                    width: item.width,
                    height: item.height,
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
            self.pointer(point);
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

    fn hit(&self, point: Option<(f32, f32)>) -> Option<usize> {
        let (x, y) = point?;
        self.buttons
            .iter()
            .enumerate()
            .rev()
            .find(|(_, button)| {
                !button.disabled
                    && x >= button.x
                    && y >= button.y
                    && x <= button.x + button.width
                    && y <= button.y + button.height
            })
            .map(|(ordinal, _)| ordinal)
    }

    fn pointer(&mut self, point: Option<(f32, f32)>) {
        self.point = point;
        let hit = self.hit(point);
        for (ordinal, input) in self.inputs.iter_mut().enumerate() {
            input.handle(if point.is_some() {
                Event::Move(Some(ordinal) == hit)
            } else {
                Event::LeaveWindow
            });
        }
    }

    fn mouse(&mut self, down: bool) -> Option<usize> {
        let hit = self.hit(self.point);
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

    fn handle(&mut self, event: Event) -> Option<usize> {
        match event {
            Event::KeyDown(Key::Tab) => {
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
                None
            }
            Event::KeyDown(key) => self
                .focused
                .and_then(|ordinal| self.inputs.get_mut(ordinal))
                .map(|input| input.handle(Event::KeyDown(key)))
                .unwrap_or(false)
                .then(|| self.focused)
                .flatten()
                .and_then(|ordinal| self.buttons.get(ordinal).map(|button| button.index)),
            Event::KeyUp(key) => {
                let ordinal = self.focused?;
                if self
                    .inputs
                    .get_mut(ordinal)
                    .is_some_and(|input| input.handle(Event::KeyUp(key)))
                {
                    self.buttons.get(ordinal).map(|button| button.index)
                } else {
                    None
                }
            }
            Event::Blur => {
                self.blur();
                None
            }
            Event::LeaveWindow => {
                self.point = None;
                for input in &mut self.inputs {
                    input.handle(Event::LeaveWindow);
                }
                None
            }
            Event::Move(_) | Event::Down(_) | Event::Up(_) => None,
        }
    }

    fn visuals(&self, ordinal: usize) -> Visuals {
        self.inputs
            .get(ordinal)
            .map(|input| input.visuals(&Value::Null))
            .unwrap_or_default()
    }
}

struct Preview {
    gallery: Gallery,
    component: Option<Entity<NativeComponent>>,
    generated_stage: gpui::FocusHandle,
    generated_focus: gpui::FocusHandle,
    generated_input: Input,
    generated_tree_input: TreeInput,
    switch_motion: guyantools_native_ui_contract::gallery::SwitchMotion,
    press_motion: guyantools_native_ui_contract::gallery::ScalarMotion,
    hover_motion: guyantools_native_ui_contract::gallery::ScalarMotion,
}
impl Preview {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut s = Self {
            gallery: Gallery::new(),
            component: None,
            generated_stage: cx.focus_handle(),
            generated_focus: cx.focus_handle().tab_stop(true),
            generated_input: Input::default(),
            generated_tree_input: TreeInput::default(),
            switch_motion: Default::default(),
            press_motion: Default::default(),
            hover_motion: Default::default(),
        };
        cx.on_blur(&s.generated_focus, window, |s, _, cx| {
            s.handle_generated(Event::Blur, cx);
        })
        .detach();
        cx.observe_window_activation(window, |s, w, cx| {
            if !w.is_window_active() {
                s.handle_generated(Event::Blur, cx);
            }
        })
        .detach();
        // Consume the initial poll before mounting, not in the middle of the first press.
        s.gallery.poll();
        s.sync(window, cx);
        let mut first_tick = true;
        cx.spawn_in(window, async move |view, cx| loop {
            Timer::after(Duration::from_millis(16)).await;
            if !view
                .update_in(cx, |s, w, cx| {
                    let changed = s.gallery.poll();
                    if s.gallery.closed() {
                        w.remove_window();
                        return false;
                    }
                    if std::mem::take(&mut first_tick) && !cfg!(test) {
                        #[cfg(all(windows, not(test)))]
                        show_gallery(w);
                        w.activate_window();
                    }
                    if changed {
                        s.sync(w, cx)
                    }
                    true
                })
                .unwrap_or(false)
            {
                break;
            }
        })
        .detach();
        s
    }
    fn theme(&self) -> GpuiTheme {
        theme_tokens(if self.gallery.is_dark() {
            ThemeMode::Dark
        } else {
            ThemeMode::Light
        })
    }
    fn sync(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        if !self.gallery.generated() {
            self.switch_motion = Default::default();
            self.press_motion = Default::default();
            self.hover_motion = Default::default();
        }
        self.generated_input =
            Input::new(self.gallery.generated() && self.gallery.props()["disabled"] != true);
        self.generated_tree_input = TreeInput::default();
        if self.gallery.generated() {
            self.component = None;
            w.set_window_title("GuYanTools Gallery · GPUI · Generated");
            w.focus(&self.generated_stage);
            cx.notify();
            return;
        }
        if self.generated_focus.is_focused(w) || self.generated_stage.is_focused(w) {
            w.blur();
        }
        w.set_window_title(TITLE);
        let theme = self.theme();
        let props = self.gallery.props().clone();
        if let Some(kind) = GpuiComponentKind::from_id(self.gallery.component()) {
            if let Some(component) = self
                .component
                .as_ref()
                .filter(|e| e.read(cx).kind() == kind)
            {
                component.update(cx, |s, cx| s.set_props(props, theme, cx));
            } else {
                let component = cx.new(|cx| NativeComponent::new(kind, props, theme, w, cx));
                cx.subscribe_in(&component, w, |s, _, event: &ComponentAction, w, cx| {
                    s.gallery.dispatch(event.action, event.value.clone());
                    s.sync(w, cx);
                })
                .detach();
                if matches!(
                    kind,
                    GpuiComponentKind::CommandPalette
                        | GpuiComponentKind::Dialog
                        | GpuiComponentKind::Drawer
                        | GpuiComponentKind::Menu
                        | GpuiComponentKind::MagneticDock
                        | GpuiComponentKind::RadialMenu
                ) {
                    w.focus(&gpui::Focusable::focus_handle(component.read(cx), cx));
                }
                self.component = Some(component);
            }
        } else {
            self.component = None;
        }
        cx.notify();
    }
}
impl Render for Preview {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = self.theme();
        div()
            .size_full()
            .flex()
            .justify_center()
            .items_center()
            .bg(rgb(t.background))
            .text_color(rgb(t.text))
            .children(self.component.clone())
            .when(self.gallery.generated(), |d| {
                self.bind_generated_keys(d, cx)
                    .child(self.generated_view(window, cx))
            })
            .when(self.component.is_none() && !self.gallery.generated(), |d| {
                d.child(format!("Unknown component: {}", self.gallery.component()))
            })
    }
}
const TITLE: &str = "GuYanTools Gallery · GPUI";

#[cfg(all(windows, not(test)))]
fn show_gallery(w: &mut Window) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows_sys::Win32::UI::WindowsAndMessaging::{IsWindowVisible, ShowWindowAsync, SW_SHOW};
    // A parent using STARTF_USESHOWWINDOW with SW_HIDE can hide GPUI's first show.
    // Re-show this window once after creation, leaving subsequent minimize/hide events alone.
    if let Ok(handle) = HasWindowHandle::window_handle(w) {
        if let RawWindowHandle::Win32(handle) = handle.as_raw() {
            let hwnd = handle.hwnd.get() as *mut std::ffi::c_void;
            // SAFETY: the handle is borrowed from the live window on its owning UI thread.
            unsafe {
                if IsWindowVisible(hwnd) == 0 {
                    ShowWindowAsync(hwnd, SW_SHOW);
                }
            }
        }
    }
}

pub fn run_gallery() {
    Application::new().run(|cx: &mut App| {
        cx.on_window_closed(|cx| {
            if cx.windows().is_empty() {
                cx.quit()
            }
        })
        .detach();
        cx.open_window(
            WindowOptions {
                titlebar: Some(TitlebarOptions {
                    title: Some(TITLE.into()),
                    ..Default::default()
                }),
                window_bounds: Some(WindowBounds::Windowed(Bounds::centered(
                    None,
                    size(px(640.), px(480.)),
                    cx,
                ))),
                is_resizable: true,
                ..Default::default()
            },
            |w, cx| {
                w.set_window_title(TITLE);

                cx.new(|cx| Preview::new(w, cx))
            },
        )
        .expect("open GPUI gallery");
        cx.activate(true);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use gpui::{Modifiers, TestAppContext, VisualTestContext};
    use serde_json::{json, Value};
    fn load(
        view: &Entity<Preview>,
        cx: &mut VisualTestContext,
        component: &str,
        props: Value,
        dark: bool,
    ) {
        cx.update(|w, cx| {
            view.update(cx, |s, cx| {
                assert!(s
                    .gallery
                    .set_story(json!({"component":component,"props":props,"dark":dark})));
                s.sync(w, cx)
            })
        });
        cx.run_until_parked();
    }
    fn props(view: &Entity<Preview>, cx: &mut VisualTestContext) -> Value {
        cx.update(|_, cx| view.read(cx).gallery.props().clone())
    }
    fn click(cx: &mut VisualTestContext, selector: &'static str) {
        let b = cx
            .debug_bounds(selector)
            .unwrap_or_else(|| panic!("missing {selector}"));
        cx.simulate_click(b.center(), Modifiers::none());
    }
    #[gpui::test]
    async fn catalog_renders_in_both_themes(cx: &mut TestAppContext) {
        let output=std::process::Command::new("node").args(["--input-type=module","-e",r#"import { stories } from "../../../packages/ui-storybook/gallery/catalog.mjs"; console.log(JSON.stringify(stories))"#]).output().expect("Node is needed for the live Storybook catalog test");
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let stories: Vec<Value> = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(stories.len(), GpuiComponentKind::ALL.len());
        let (view, cx) = cx.add_window_view(Preview::new);
        cx.simulate_resize(size(px(640.), px(480.)));
        cx.run_until_parked();
        for story in stories {
            let id = story["id"].as_str().unwrap();
            let kind = GpuiComponentKind::from_id(id).unwrap();
            let selector = kind.selector();
            for dark in [false, true] {
                let mut p = story["props"].clone();
                if dark
                    && matches!(
                        kind,
                        GpuiComponentKind::DatePicker
                            | GpuiComponentKind::TimePicker
                            | GpuiComponentKind::DateTimePicker
                            | GpuiComponentKind::Select
                            | GpuiComponentKind::SuggestInput
                            | GpuiComponentKind::FontPicker
                            | GpuiComponentKind::ColorPicker
                            | GpuiComponentKind::RadialMenu
                    )
                {
                    p["open"] = json!(true)
                }
                let floating_menu = kind == GpuiComponentKind::Menu
                    && guyantools_native_ui_contract::menu::visible(&p);
                load(&view, cx, id, p, dark);
                let viewport = cx.update(|w, _| w.viewport_size());
                let b = if floating_menu {
                    // The in-flow anchor is empty; the panel is positioned in the viewport.
                    let panel = cx.debug_bounds("#menu-panel-0").unwrap();
                    assert!(panel.left() >= px(0.) && panel.top() >= px(0.));
                    assert!(panel.right() <= viewport.width && panel.bottom() <= viewport.height);
                    panel
                } else {
                    let b = cx
                        .debug_bounds(selector)
                        .unwrap_or_else(|| panic!("missing {id}"));
                    assert!(
                        (f32::from(b.center().x - viewport.width / 2.)).abs() <= 2.
                            && (f32::from(b.center().y - viewport.height / 2.)).abs() <= 2.,
                        "{id} {b:?} vs {viewport:?}"
                    );
                    b
                };
                assert!(
                    b.size.width > px(0.) && b.size.height > px(0.),
                    "{id} {b:?}"
                );
            }
        }
    }
    fn generated(view: &Entity<Preview>, cx: &mut VisualTestContext, kind: &str, props: Value) {
        cx.update(|w, cx| {
            view.update(cx, |s, cx| {
                assert!(s.gallery.set_story(
                    json!({"component":kind, "implementation":"generated", "props":props})
                ));
                s.sync(w, cx);
                assert!(s.component.is_none());
            })
        });
        cx.run_until_parked();
    }

    fn key_up(cx: &mut VisualTestContext, key: &str) {
        cx.simulate_event(gpui::KeyUpEvent {
            keystroke: gpui::Keystroke::parse(key).unwrap(),
        });
    }

    #[gpui::test]
    async fn generated_gallery_replaces_the_view_and_round_trips_input(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        generated(
            &view,
            cx,
            "checkbox",
            json!({"checked":false,"indeterminate":true}),
        );
        click(cx, "#generated-mark");
        assert_eq!(
            props(&view, cx),
            json!({"checked":true,"indeterminate":false})
        );
        cx.simulate_keystrokes("space");
        assert_eq!(props(&view, cx)["checked"], true);
        key_up(cx, "space");
        assert_eq!(props(&view, cx)["checked"], false);
        load(&view, cx, "checkbox", json!({"checked":false}), false);
        // Reused test frames retain old debug bounds. Check the mounted entity instead.
        cx.update(|_, cx| {
            let s = view.read(cx);
            assert!(!s.gallery.generated());
            assert_eq!(
                s.component.as_ref().unwrap().read(cx).kind(),
                GpuiComponentKind::Checkbox
            );
        });
        click(cx, "#checkbox");
        assert_eq!(props(&view, cx)["checked"], true);
    }

    #[gpui::test]
    async fn generated_native_input_tracks_the_control_and_cancels_stale_releases(
        cx: &mut TestAppContext,
    ) {
        use gpui::MouseButton::Left;
        use guyantools_native_ui_contract::gallery::input::Visuals;
        let (view, cx) = cx.add_window_view(Preview::new);
        cx.simulate_resize(size(px(640.), px(480.)));
        let state = |cx: &mut VisualTestContext| {
            cx.update(|_, cx| view.read(cx).generated_input.visuals(&Value::Null))
        };
        let outside = gpui::point(px(8.), px(8.));
        for kind in [
            "button",
            "icon-button",
            "switch",
            "radio",
            "checkbox",
            "setting-row",
        ] {
            generated(
                &view,
                cx,
                kind,
                json!({"checked":false,"label":"Save","icon":"+","reducedMotion":true}),
            );
            let action = matches!(kind, "button" | "icon-button");
            let bounds = cx
                .debug_bounds(if action {
                    "#generated-action"
                } else {
                    "#generated-mark"
                })
                .unwrap();
            let point = bounds.center();
            cx.simulate_mouse_move(point, None, Modifiers::none());
            assert!(state(cx).hovered, "{kind} {bounds:?}");
            cx.simulate_mouse_down(point, Left, Modifiers::none());
            assert!(state(cx).pressed && !state(cx).focused, "{kind} {bounds:?}");
            cx.simulate_mouse_move(outside, Left, Modifiers::none());
            assert_eq!(state(cx), Visuals::default());
            cx.simulate_mouse_up(outside, Left, Modifiers::none());
            assert_eq!(props(&view, cx)["checked"], false);
            if kind == "setting-row" {
                assert_eq!(cx.debug_bounds("#generated-target").unwrap(), bounds);
                let text = gpui::point(px(140.), point.y);
                cx.simulate_mouse_move(text, None, Modifiers::none());
                cx.simulate_click(text, Modifiers::none());
                assert_eq!(state(cx), Visuals::default());
                assert_eq!(props(&view, cx)["checked"], false);
            }
            cx.simulate_keystrokes("tab enter");
            assert!(state(cx).focused && state(cx).pressed, "{kind}");
            cx.simulate_event(gpui::KeyDownEvent {
                keystroke: gpui::Keystroke::parse("enter").unwrap(),
                is_held: true,
            });
            assert_eq!(props(&view, cx)["checked"], false);
            key_up(cx, "enter");
            key_up(cx, "enter");
            assert!(state(cx).focused && !state(cx).pressed);
            assert_eq!(props(&view, cx)["checked"], !action, "{kind}");
            cx.simulate_keystrokes("space");
            cx.simulate_click(outside, Modifiers::none());
            key_up(cx, "space");
            assert_eq!(state(cx), Visuals::default());
            assert_eq!(props(&view, cx)["checked"], !action);
        }
        generated(
            &view,
            cx,
            "checkbox",
            json!({"checked":false, "label":"Remember me"}),
        );
        let label = cx.debug_bounds("#generated-label").unwrap().center();
        cx.simulate_mouse_move(label, None, Modifiers::none());
        assert!(state(cx).hovered);
        cx.simulate_click(label, Modifiers::none());
        assert_eq!(props(&view, cx)["checked"], true);
        generated(&view, cx, "switch", json!({"checked":false}));
        let center = cx.debug_bounds("#generated-mark").unwrap().center();
        cx.simulate_mouse_down(center, Left, Modifiers::none());
        generated(&view, cx, "checkbox", json!({"checked":false}));
        cx.simulate_mouse_up(center, Left, Modifiers::none());
        assert_eq!(props(&view, cx)["checked"], false);
        cx.simulate_keystrokes("tab space");
        generated(
            &view,
            cx,
            "checkbox",
            json!({"checked":false,"disabled":true}),
        );
        key_up(cx, "space");
        cx.simulate_click(center, Modifiers::none());
        cx.simulate_keystrokes("tab enter");
        key_up(cx, "enter");
        assert_eq!(props(&view, cx)["checked"], false);
        assert_eq!(state(cx), Visuals::default());
        generated(&view, cx, "checkbox", json!({"checked":false}));
        cx.update(|w, _| w.activate_window());
        cx.simulate_mouse_down(center, Left, Modifiers::none());
        assert!(state(cx).pressed);
        cx.deactivate_window();
        cx.run_until_parked();
        assert_eq!(state(cx), Visuals::default());
        cx.simulate_mouse_up(center, Left, Modifiers::none());
        assert_eq!(props(&view, cx)["checked"], false);
    }

    #[gpui::test]
    async fn clicks_round_trip_through_the_shared_driver(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "checkbox",
            json!({"label":"Auto","checked":false}),
            true,
        );
        click(cx, "#checkbox");
        assert_eq!(props(&view, cx)["checked"], true);
        load(
            &view,
            cx,
            "select",
            json!({"value":"a","options":["a","b"]}),
            false,
        );
        click(cx, "#select");
        assert_eq!(props(&view, cx)["open"], true);
        click(cx, "#option-1");
        assert_eq!(props(&view, cx)["value"], "b");
        assert_eq!(props(&view, cx)["open"], false);
        load(&view, cx, "input", json!({"value":""}), false);
        click(cx, "#input");
        cx.simulate_input("Test界");
        cx.simulate_keystrokes("backspace enter");
        assert_eq!(props(&view, cx)["value"], "Test");
    }

    #[gpui::test]
    async fn selection_and_picker_controls(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "tabs",
            json!({"items":[{"label":"A","value":"a"},{"label":"B","value":"b"},{"label":"Disabled","value":"c","disabled":true}],"value":"a"}),
            false,
        );
        click(cx, "#tab-1");
        assert_eq!(props(&view, cx)["value"], "b");
        cx.simulate_keystrokes("right");
        assert_eq!(props(&view, cx)["value"], "a");
        for (id, selector, initial, expected) in [
            ("date-picker", "#day-25", "2024-02-20", "2024-02-25"),
            ("time-picker", "#minute-5", "09:30", "09:05"),
            (
                "date-time-picker",
                "#hour-1",
                "2024-02-20T09:30",
                "2024-02-20T01:30",
            ),
            ("color-picker", "#swatch-1", "#ff0000", "#00ff00"),
        ] {
            load(
                &view,
                cx,
                id,
                json!({"value":initial,"minuteStep":5,"swatches":["#ff0000","#00ff00"]}),
                true,
            );
            if id != "color-picker" {
                click(cx, "#trigger");
            }
            click(cx, selector);
            assert_eq!(props(&view, cx)["value"], expected, "{id}");
            assert_eq!(props(&view, cx)["open"], false);
        }
        for id in ["range", "slider-field", "compare-slider"] {
            load(
                &view,
                cx,
                id,
                json!({"value":20,"min":0,"max":100,"step":5}),
                false,
            );
            let selector = match id {
                "range" => "#range",
                "slider-field" => "#slider-field",
                _ => "#compare-slider",
            };
            let bounds = cx.debug_bounds(selector).unwrap();
            cx.simulate_click(
                gpui::point(bounds.center().x, bounds.bottom() - px(12.)),
                Modifiers::none(),
            );
            assert_eq!(props(&view, cx)["value"], 50, "{id}");
        }
    }
    #[gpui::test]
    async fn menu_cascades_at_window_edges_and_closes_only_outside(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        cx.simulate_resize(size(px(640.), px(480.)));
        load(
            &view,
            cx,
            "menu",
            json!({"visible":true,"x":628,"y":462,"items":[
                {"label":"Open","icon":"◇"}, {"divider":true},
                {"label":"More","children":[
                    {"label":"Disabled","disabled":true},
                    {"label":"Other","children":[{"id":"remove","label":"Delete","danger":true}]}
                ]}
            ]}),
            false,
        );
        let root = cx.debug_bounds("#menu-panel-0").unwrap();
        // GPUI rounds the anchored layer offset, not the centered host origin.
        let at_anchor = |p: gpui::Point<gpui::Pixels>| {
            (p.x - px(628.)).abs() <= px(0.5) && (p.y - px(462.)).abs() <= px(0.5)
        };
        assert!(at_anchor(root.bottom_right()), "{root:?}");
        let branch = cx.debug_bounds("#menu-row-0-2").unwrap();
        cx.simulate_mouse_move(branch.center(), None, Modifiers::none());
        assert_eq!(props(&view, cx)["menuPath"], json!([2]));
        let child = cx.debug_bounds("#menu-panel-1").unwrap();
        assert!(child.right() <= root.left());
        assert!(child.bottom() <= px(480.));
        click(cx, "#menu-row-1-0");
        assert_eq!(props(&view, cx)["menuPath"], json!([2]));
        click(cx, "#menu-row-1-1");
        assert_eq!(props(&view, cx)["menuPath"], json!([2, 1]));
        assert_eq!(props(&view, cx)["menuFocus"], 0);
        click(cx, "#menu-row-2-0");
        assert_eq!(props(&view, cx)["visible"], false);
        click(cx, "#open");
        assert_eq!(props(&view, cx)["menuPath"], json!([]));
        click(cx, "#menu-row-0-2");
        assert_eq!(props(&view, cx)["menuFocus"], 1);
        cx.simulate_resize(size(px(1080.), px(640.)));
        cx.run_until_parked();
        let root = cx.debug_bounds("#menu-panel-0").unwrap();
        assert!(at_anchor(root.origin), "{root:?}");
        assert!(cx.debug_bounds("#menu-panel-1").unwrap().left() >= root.right());
        cx.simulate_click(gpui::point(px(2.), px(2.)), Modifiers::none());
        assert_eq!(props(&view, cx)["visible"], false);
    }

    #[gpui::test]
    async fn menu_hides_trigger_and_dismisses_at_its_former_position(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        cx.simulate_resize(size(px(640.), px(480.)));
        load(
            &view,
            cx,
            "menu",
            json!({"visible":true,"x":12,"y":12,"items":["Open", "Save"]}),
            false,
        );
        assert!(cx.debug_bounds("#open").is_none());
        cx.simulate_keystrokes("escape");
        let center = cx.debug_bounds("#open").unwrap().center();
        cx.simulate_click(center, Modifiers::none());
        cx.simulate_keystrokes("down");
        assert_eq!(props(&view, cx)["menuFocus"], 0);
        assert!(!cx.debug_bounds("#menu-panel-0").unwrap().contains(&center));
        cx.simulate_click(center, Modifiers::none());
        assert_eq!(props(&view, cx)["visible"], false);
        assert_eq!(cx.debug_bounds("#open").unwrap().center(), center);
    }

    #[gpui::test]
    async fn menu_keyboard_pops_levels_and_picks_scrolled_flat_rows(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "menu",
            json!({"open":true,"items":["First",{"label":"More","children":[
                {"divider":true}, {"label":"Disabled","disabled":true}, "Last"
            ]}]}),
            true,
        );
        cx.simulate_keystrokes("down up right");
        assert_eq!(props(&view, cx)["menuPath"], json!([1]));
        assert_eq!(props(&view, cx)["menuFocus"], 2);
        cx.simulate_keystrokes("left");
        assert_eq!(props(&view, cx)["menuFocus"], 1);
        cx.simulate_keystrokes("space escape");
        assert_eq!(props(&view, cx)["menuPath"], json!([]));
        assert_eq!(props(&view, cx)["open"], true);
        cx.simulate_keystrokes("enter enter");
        assert_eq!(props(&view, cx)["open"], false);
        cx.simulate_keystrokes("space");
        assert_eq!(props(&view, cx)["visible"], true);
        cx.simulate_keystrokes("escape");
        assert_eq!(props(&view, cx)["visible"], false);
        load(
            &view,
            cx,
            "menu",
            json!({"open":true,"maxHeight":50,"items":["A","B","C"]}),
            false,
        );
        cx.simulate_keystrokes("end home");
        assert_eq!(props(&view, cx)["menuFocus"], 0);
        cx.simulate_keystrokes("end");
        assert_eq!(props(&view, cx)["menuFocus"], 2);
        click(cx, "#menu-row-0-2");
        assert_eq!(props(&view, cx)["open"], false);
    }

    #[gpui::test]
    async fn overlay_and_nested_actions(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        for id in ["dialog", "drawer"] {
            load(
                &view,
                cx,
                id,
                json!({"heading":"Settings","open":true,"persistent":true}),
                true,
            );
            click(cx, "#done");
            assert_eq!(props(&view, cx)["open"], false);
            click(cx, "#open");
            cx.simulate_keystrokes("escape");
            assert_eq!(props(&view, cx)["open"], true);
        }
        load(
            &view,
            cx,
            "tree",
            json!({"nodes":[{"id":"root","children":[{"id":"leaf","label":"Leaf"}]}]}),
            false,
        );
        click(cx, "#toggle-root");
        click(cx, "#node-leaf");
        assert_eq!(props(&view, cx)["selectedId"], "leaf");
        load(
            &view,
            cx,
            "transfer-box",
            json!({"items":[{"key":"a","label":"A"},{"key":"b","locked":true}],"modelValue":[]}),
            false,
        );
        click(cx, "#transfer-a");
        assert_eq!(props(&view, cx)["modelValue"], json!(["a"]));
        assert!(cx.debug_bounds("#transfer-b").is_none());
        load(
            &view,
            cx,
            "toast-stack",
            json!({"items":[{"id":"a","message":"A"},{"id":"b","message":"B"}]}),
            false,
        );
        click(cx, "#expand");
        click(cx, "#dismiss-1");
        assert_eq!(props(&view, cx)["items"].as_array().unwrap().len(), 1);
    }
    #[gpui::test]
    async fn drag_reorder_and_motion(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "reorder-list",
            json!({"items":[{"id":"a","label":"A"},{"id":"b","label":"B"}]}),
            false,
        );
        let a = cx.debug_bounds("#drag-0").unwrap().center();
        let b = cx.debug_bounds("#drag-1").unwrap().center();
        cx.simulate_mouse_down(a, gpui::MouseButton::Left, Modifiers::none());
        cx.simulate_mouse_move(b, gpui::MouseButton::Left, Modifiers::none());
        cx.simulate_mouse_up(b, gpui::MouseButton::Left, Modifiers::none());
        assert_eq!(props(&view, cx)["items"][0]["id"], "b");
        load(&view, cx, "morph-icon", json!({"shape":"play"}), true);
        click(cx, "#morph-icon");
        assert_eq!(props(&view, cx)["shape"], "pause");
        load(
            &view,
            cx,
            "radial-menu",
            json!({"open":false,"items":[{"id":"a","label":"A"}]}),
            true,
        );
        click(cx, "#radial-menu");
        click(cx, "#tool-0");
        assert_eq!(props(&view, cx)["open"], false);
    }

    #[gpui::test]
    async fn keyboard_filters_and_disabled_controls(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "checkbox",
            json!({"disabled":true,"checked":false}),
            false,
        );
        click(cx, "#checkbox");
        assert_eq!(props(&view, cx)["checked"], false);
        load(
            &view,
            cx,
            "input",
            json!({"readOnly":true,"value":"Constant"}),
            false,
        );
        click(cx, "#input");
        cx.simulate_input("xyz");
        assert_eq!(props(&view, cx)["value"], "Constant");
        load(
            &view,
            cx,
            "font-picker",
            json!({"options":[{"label":"Consolas","value":"Consolas"},{"label":"Inter","value":"Inter"}],"value":"Consolas"}),
            true,
        );
        click(cx, "#trigger");
        cx.simulate_input("int");
        assert_eq!(props(&view, cx)["query"], "int");
        cx.simulate_keystrokes("enter");
        assert_eq!(props(&view, cx)["value"], "Inter");
        load(
            &view,
            cx,
            "suggest-input",
            json!({"suggestions":["Home","Settings","Plugins"],"value":""}),
            false,
        );
        click(cx, "#suggest-input");
        cx.simulate_input("Set");
        cx.simulate_keystrokes("enter");
        assert_eq!(props(&view, cx)["value"], "Settings");
        load(&view, cx, "textarea", json!({"value":"","rows":3}), true);
        click(cx, "#textarea");
        cx.simulate_input("First");
        cx.simulate_keystrokes("enter");
        cx.simulate_input("Second");
        assert_eq!(props(&view, cx)["value"], "First\nSecond");
    }

    #[gpui::test]
    async fn date_formats_and_local_timestamp_round_trip(cx: &mut TestAppContext) {
        use chrono::{Local, TimeZone};
        let (view, cx) = cx.add_window_view(Preview::new);
        let input = Local
            .with_ymd_and_hms(2026, 11, 14, 9, 30, 0)
            .single()
            .unwrap()
            .timestamp_millis();
        let expected = Local
            .with_ymd_and_hms(2026, 11, 20, 9, 30, 0)
            .single()
            .unwrap()
            .timestamp_millis();
        for (format, output) in [
            ("timestamp", json!(expected)),
            ("datetime-local", json!("2026-11-20T09:30")),
            ("date", json!("2026-11-20")),
            ("sql", json!("2026-11-20 09:30:00")),
        ] {
            load(
                &view,
                cx,
                "date-time-picker",
                json!({"value":input,"valueFormat":format,"open":true}),
                false,
            );
            click(cx, "#day-20");
            assert_eq!(props(&view, cx)["value"], output, "{format}");
        }
        load(
            &view,
            cx,
            "date-time-picker",
            json!({"value":"2026-11-14 09:30:00","valueType":"timestamp","open":true}),
            false,
        );
        click(cx, "#day-20");
        assert_eq!(props(&view, cx)["value"], expected);
        load(
            &view,
            cx,
            "date-picker",
            json!({"value":"2026-11-14","min":"","max":"","open":true}),
            false,
        );
        click(cx, "#day-20");
        assert_eq!(props(&view, cx)["value"], "2026-11-20");
    }
    #[gpui::test]
    async fn tabs_render_the_selected_indicator(cx: &mut TestAppContext) {
        // GPUI retains debug bounds on reused test frames, so check absent children in a new window.
        for variant in ["line", "segmented"] {
            let (view, cx) = cx.add_window_view(Preview::new);
            load(
                &view,
                cx,
                "tabs",
                json!({"variant":variant,"value":"A","items":["A","B"]}),
                false,
            );
            let base = cx.debug_bounds("#tabs").unwrap();
            let tab = cx.debug_bounds("#tab-0").unwrap();
            if variant == "line" {
                assert!(cx.debug_bounds("#segment").is_none());
                let underline = cx.debug_bounds("#underline").unwrap();
                assert_eq!(underline.size.height, px(2.));
                assert_eq!(underline.size.width, tab.size.width);
                assert_eq!(underline.bottom(), base.bottom());
                click(cx, "#tab-1");
                assert!(cx.debug_bounds("#underline").unwrap().left() > underline.left());
            } else {
                assert!(cx.debug_bounds("#underline").is_none());
                assert!(cx.debug_bounds("#segment").is_some());
                assert_eq!(base.size.height - tab.size.height, px(10.));
            }
        }
    }
    fn drag(cx: &mut VisualTestContext, id: &'static str, dx: f32, dy: f32) {
        let start = cx.debug_bounds(id).unwrap().center();
        let end = start + gpui::point(px(dx), px(dy));
        cx.simulate_mouse_down(start, gpui::MouseButton::Left, Modifiers::none());
        cx.simulate_mouse_move(end, gpui::MouseButton::Left, Modifiers::none());
        cx.simulate_mouse_up(end, gpui::MouseButton::Left, Modifiers::none());
    }
    #[gpui::test]
    async fn textarea_grip_respects_resize_axes(cx: &mut TestAppContext) {
        for (mode, x, y) in [
            ("both", 60., 45.),
            ("horizontal", 60., 0.),
            ("vertical", 0., 45.),
            ("none", 0., 0.),
        ] {
            let (view, cx) = cx.add_window_view(Preview::new);
            load(
                &view,
                cx,
                "textarea",
                json!({"resize":mode,"value":"Local notes","rows":3}),
                false,
            );
            let before = cx.debug_bounds("#textarea").unwrap();
            if mode == "none" {
                assert!(cx.debug_bounds("#resize").is_none());
                continue;
            }
            drag(cx, "#resize", 60., 45.);
            let after = cx.debug_bounds("#textarea").unwrap();
            assert_eq!(after.size.width - before.size.width, px(x), "{mode}");
            assert_eq!(after.size.height - before.size.height, px(y), "{mode}");
            assert_eq!(props(&view, cx)["value"], "Local notes");
        }
    }
    #[gpui::test]
    async fn scrollbar_tracks_wheel_thumb_and_keys(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "scrollbar",
            json!({"x":true,"y":true,"alwaysVisible":true}),
            true,
        );
        let before = cx.debug_bounds("#thumb-x").unwrap();
        drag(cx, "#thumb-x", 45., 0.);
        assert!(cx.debug_bounds("#thumb-x").unwrap().left() > before.left());
        drag(cx, "#thumb-y", 0., 45.);
        assert!(props(&view, cx)["scrollTop"].as_f64().unwrap() > 0.);
        cx.simulate_keystrokes("home down");
        assert_eq!(props(&view, cx)["scrollTop"], 36.);
        let center = cx.debug_bounds("#scrollbar").unwrap().center();
        cx.simulate_event(gpui::ScrollWheelEvent {
            position: center,
            delta: gpui::ScrollDelta::Lines(gpui::point(0., -1.)),
            ..Default::default()
        });
        assert_eq!(props(&view, cx)["scrollTop"], 72.);
    }
    #[gpui::test]
    async fn scrollbar_hides_disabled_axes(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "scrollbar",
            json!({"x":false,"y":false,"alwaysVisible":true}),
            false,
        );
        assert!(cx.debug_bounds("#thumb-x").is_none());
        assert!(cx.debug_bounds("#thumb-y").is_none());
    }

    #[gpui::test]
    async fn transfer_bulk_reorder_and_guards(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        cx.simulate_resize(size(px(640.), px(480.)));
        load(
            &view,
            cx,
            "transfer-box",
            json!({"items":[{"key":"a","label":"First"},{"key":"b","locked":true,"label":"Pinned"},{"key":"c","disabled":true,"label":"Blocked"},{"key":"d","label":"Fourth"}],"modelValue":["b"]}),
            false,
        );
        assert!(cx.debug_bounds("#transfer-c").is_none());
        assert!(cx.debug_bounds("#transfer-b").is_none());
        click(cx, "#transfer-add-all");
        assert_eq!(props(&view, cx)["modelValue"], json!(["b", "a", "d"]));
        assert!(cx.debug_bounds("#transfer-down-d").is_none());
        click(cx, "#transfer-up-d");
        assert_eq!(props(&view, cx)["modelValue"], json!(["b", "d", "a"]));
        click(cx, "#transfer-down-d");
        assert_eq!(props(&view, cx)["modelValue"], json!(["b", "a", "d"]));
        let a = cx.debug_bounds("#target-a").unwrap().center();
        let d = cx.debug_bounds("#target-d").unwrap().center();
        drag(cx, "#target-d", 0., f32::from(a.y - d.y));
        assert_eq!(props(&view, cx)["modelValue"], json!(["b", "d", "a"]));
        click(cx, "#transfer-remove-all");
        assert_eq!(props(&view, cx)["modelValue"], json!(["b"]));
        click(cx, "#source-a");
        click(cx, "#add-one");
        assert_eq!(props(&view, cx)["modelValue"], json!(["b", "a"]));
        cx.simulate_keystrokes("delete");
        assert_eq!(props(&view, cx)["modelValue"], json!(["b"]));
    }

    #[gpui::test]
    async fn tree_and_reorder_keyboard_boundaries(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "tree",
            json!({"nodes":[{"id":"root","label":"Workspace","children":[{"id":"a","label":"A","disabled":true},{"id":"b","label":"B"}]}],"expandedIds":[]}),
            false,
        );
        click(cx, "#node-root");
        assert_eq!(props(&view, cx)["expandedIds"], json!(["root"]));
        cx.simulate_keystrokes("right enter");
        assert_eq!(props(&view, cx)["selectedId"], "b");
        cx.simulate_keystrokes("left left");
        assert_eq!(props(&view, cx)["expandedIds"], json!([]));
        load(
            &view,
            cx,
            "reorder-list",
            json!({"items":[{"id":"a","label":"A"},{"id":"b","label":"B"}]}),
            true,
        );
        click(cx, "#drag-0");
        cx.simulate_keystrokes("up");
        assert_eq!(props(&view, cx)["items"][0]["id"], "a");
        cx.simulate_keystrokes("down down");
        assert_eq!(props(&view, cx)["items"][0]["id"], "b");
    }

    #[gpui::test]
    async fn transfer_drag_uses_visible_order(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "transfer-box",
            json!({"items":[{"key":"a","label":"A"},{"key":"b","label":"B"},{"key":"c","label":"C"}],"modelValue":["missing","b","b","a"]}),
            true,
        );
        let a = cx.debug_bounds("#target-a").unwrap().center();
        let b = cx.debug_bounds("#target-b").unwrap().center();
        assert!(b.y < a.y);
        drag(cx, "#target-a", 0., f32::from(b.y - a.y));
        assert_eq!(props(&view, cx)["modelValue"], json!(["a", "b"]));
        let c = cx.debug_bounds("#source-c").unwrap().center();
        drag(cx, "#source-c", f32::from(a.x - c.x), 0.);
        assert_eq!(props(&view, cx)["modelValue"], json!(["a", "b", "c"]));
        let c = cx.debug_bounds("#target-c").unwrap().center();
        let left = cx.debug_bounds("#source").unwrap().center();
        drag(cx, "#target-c", f32::from(left.x - c.x), 0.);
        assert_eq!(props(&view, cx)["modelValue"], json!(["a", "b"]));
    }

    #[gpui::test]
    async fn tree_drag_zones_context_and_cancel(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "tree",
            json!({"nodes":[{"id":"a","label":"A","data":{"src":1}},{"id":"b","label":"B"},{"id":"c","label":"C","disabled":true}]}),
            false,
        );
        let component = cx.update(|_, cx| view.read(cx).component.clone().unwrap());
        let mut events = cx.events(&component);
        let a = cx.debug_bounds("#node-a").unwrap().center();
        let b = cx.debug_bounds("#node-b").unwrap().center();
        for (offset, position) in [(-13., "before"), (0., "inside"), (13., "after")] {
            drag(cx, "#node-a", 0., f32::from(b.y - a.y) + offset);
            let start = events.try_recv().unwrap();
            assert_eq!(start.action, "dragstart");
            assert_eq!(start.value["node"]["id"], "a");
            let drop = events.try_recv().unwrap();
            assert_eq!(drop.action, "drop");
            assert_eq!(drop.value["position"], position);
            assert_eq!(drop.value["node"]["id"], "b");
            assert_eq!(drop.value["draggedNode"]["data"]["src"], 1);
            assert_eq!(events.try_recv().unwrap().action, "dragend");
            assert!(events.try_recv().is_err());
        }
        for dy in [0., 2. * f32::from(b.y - a.y)] {
            drag(cx, "#node-a", 12., dy);
            assert_eq!(events.try_recv().unwrap().action, "dragstart");
            assert_eq!(events.try_recv().unwrap().action, "dragend");
            assert!(events.try_recv().is_err())
        }
        cx.simulate_mouse_down(b, gpui::MouseButton::Right, Modifiers::none());
        cx.simulate_mouse_up(b, gpui::MouseButton::Right, Modifiers::none());
        let menu = events.try_recv().unwrap();
        assert_eq!(menu.action, "contextmenu");
        assert_eq!(menu.value, "b");
        click(cx, "#node-menu");
        assert_eq!(events.try_recv().unwrap().action, "activate");
        cx.simulate_keystrokes("shift-f10 escape");
        assert_eq!(events.try_recv().unwrap().action, "contextmenu");
        assert!(events.try_recv().is_err());
    }
    #[gpui::test]
    async fn inline_color_edit_and_swatches(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "color-picker",
            json!({"label":"Accent","value":"#66ccff","allowTransparent":true,"allowEmpty":true,"swatches":["#abcdef","#abcdef"]}),
            true,
        );
        let bounds = cx.debug_bounds("#color-picker").unwrap();
        let input = cx.debug_bounds("#color-input").unwrap();
        assert!(
            input.bottom() <= bounds.bottom() && input.right() <= bounds.right(),
            "{input:?} outside {bounds:?}"
        );
        click(cx, "#color-input");
        cx.update(|w, cx| {
            assert!(gpui::Focusable::focus_handle(
                view.read(cx).component.as_ref().unwrap().read(cx),
                cx
            )
            .is_focused(w))
        });
        cx.simulate_keystrokes("ctrl-a");
        cx.simulate_input("#7");
        assert_eq!(props(&view, cx)["value"], "#66ccff");
        cx.simulate_input("aF");
        assert_eq!(props(&view, cx)["value"], "#7aF");
        cx.simulate_input("06a");
        assert_eq!(props(&view, cx)["value"], "#7aF06a");
        cx.simulate_keystrokes("ctrl-a");
        cx.simulate_input("oops");
        cx.simulate_keystrokes("enter");
        assert_eq!(props(&view, cx)["value"], "#7aF06a");
        click(cx, "#swatch-0");
        assert_eq!(props(&view, cx)["value"], "transparent");
        click(cx, "#swatch-1");
        assert_eq!(props(&view, cx)["value"], "#abcdef");
        click(cx, "#clear");
        assert_eq!(props(&view, cx)["value"], "");
    }
    #[gpui::test]
    async fn reduced_motion_preserves_hold_and_wheel(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "action-confirm",
            json!({"holdMs":200,"label":"Hold","reducedMotion":true}),
            true,
        );
        let component = cx.update(|_, cx| view.read(cx).component.clone().unwrap());
        let mut events = cx.events(&component);
        let p = cx.debug_bounds("#action-confirm").unwrap().center();
        click(cx, "#action-confirm");
        cx.executor().advance_clock(Duration::from_millis(240));
        cx.run_until_parked();
        assert!(events.try_recv().is_err());
        cx.simulate_mouse_down(p, gpui::MouseButton::Left, Modifiers::none());
        cx.executor().advance_clock(Duration::from_millis(220));
        cx.run_until_parked();
        assert_eq!(events.try_recv().unwrap().action, "confirm");
        cx.simulate_mouse_up(p, gpui::MouseButton::Left, Modifiers::none());
        assert!(events.try_recv().is_err());
        load(
            &view,
            cx,
            "scrollbar",
            json!({"y":true,"smoothWheel":true,"reducedMotion":true}),
            true,
        );
        let position = cx.debug_bounds("#scrollbar").unwrap().center();
        cx.simulate_event(gpui::ScrollWheelEvent {
            position,
            delta: gpui::ScrollDelta::Lines(gpui::point(0., -2.)),
            ..Default::default()
        });
        assert_eq!(props(&view, cx)["scrollTop"], 72.);
    }

    #[gpui::test]
    async fn standalone_node_drop_and_escape(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "tree-node-item",
            json!({"node":{"id":"root","children":[{"id":"a","label":"A"},{"id":"b","label":"B"}]},"expandedIds":["root"]}),
            true,
        );
        let component = cx.update(|_, cx| view.read(cx).component.clone().unwrap());
        let mut events = cx.events(&component);
        let a = cx.debug_bounds("#node-a").unwrap().center();
        let b = cx.debug_bounds("#node-b").unwrap().center();
        cx.simulate_mouse_down(a, gpui::MouseButton::Left, Modifiers::none());
        cx.simulate_mouse_move(b, gpui::MouseButton::Left, Modifiers::none());
        cx.simulate_keystrokes("escape");
        cx.simulate_mouse_up(b, gpui::MouseButton::Left, Modifiers::none());
        assert_eq!(events.try_recv().unwrap().action, "dragstart");
        assert_eq!(events.try_recv().unwrap().action, "dragend");
        assert!(events.try_recv().is_err());
        drag(cx, "#node-a", 0., f32::from(b.y - a.y));
        assert_eq!(events.try_recv().unwrap().action, "dragstart");
        let drop = events.try_recv().unwrap();
        assert_eq!(drop.action, "node-drop");
        assert_eq!(drop.value["node"]["id"], "b");
        assert_eq!(drop.value["position"], "inside");
        assert!(drop.value.get("draggedNode").is_none());
        assert_eq!(events.try_recv().unwrap().action, "dragend");
    }

    #[gpui::test]
    async fn transfer_source_keeps_all_rows_and_skips_selected_items(cx: &mut TestAppContext) {
        let (view, cx) = cx.add_window_view(Preview::new);
        load(
            &view,
            cx,
            "transfer-box",
            json!({"items":[{"key":"one","label":"First"},{"key":"two","label":"Pinned","locked":true},{"key":"three","label":"Disabled","disabled":true},{"key":"four","label":"Fourth"}],"modelValue":["two"]}),
            false,
        );
        assert!(cx.debug_bounds("#source-count-4").is_some());
        assert!(cx.debug_bounds("#target-count-1").is_some());
        let source = cx.debug_bounds("#source").unwrap();
        let mut bottom = source.top();
        for selector in [
            "#source-one",
            "#source-two",
            "#source-three",
            "#source-four",
        ] {
            let row = cx.debug_bounds(selector).unwrap();
            assert!(row.top() >= bottom && row.bottom() <= source.bottom());
            bottom = row.bottom();
        }
        click(cx, "#transfer-one");
        assert_eq!(props(&view, cx)["modelValue"], json!(["two", "one"]));
        let a = cx.debug_bounds("#source-one").unwrap().center();
        let b = cx.debug_bounds("#target-one").unwrap().center();
        drag(
            cx,
            "#source-one",
            f32::from(b.x - a.x),
            f32::from(b.y - a.y),
        );
        assert_eq!(props(&view, cx)["modelValue"], json!(["two", "one"]));
        cx.simulate_keystrokes("left enter");
        assert_eq!(
            props(&view, cx)["modelValue"],
            json!(["two", "one", "four"])
        );
    }

    #[test]
    fn tree_input_targets_toolbar_panel_header_and_ignores_card_blank_space() {
        let button = |x: f32, index: usize, disabled: bool| {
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
        };

        let toolbar = Scene {
            width: 200.,
            height: 40.,
            items: vec![button(0., 0, false), button(160., 1, false)],
        };
        let mut input = TreeInput::default();
        input.set_scene(&toolbar);
        input.pointer(Some((20., 20.)));
        input.mouse(true);
        assert_eq!(input.mouse(false), Some(0));
        input.pointer(Some((180., 20.)));
        input.mouse(true);
        assert_eq!(input.mouse(false), Some(1));
        input.pointer(Some((100., 20.)));
        input.mouse(true);
        assert_eq!(input.mouse(false), None);
        assert_eq!(input.handle(Event::KeyDown(Key::Tab)), None);
        assert_eq!(input.handle(Event::KeyDown(Key::Space)), None);
        assert_eq!(input.handle(Event::KeyUp(Key::Space)), Some(0));
        assert_eq!(input.handle(Event::KeyDown(Key::Tab)), None);
        assert_eq!(input.handle(Event::KeyDown(Key::Enter)), None);
        assert_eq!(input.handle(Event::KeyUp(Key::Enter)), Some(1));

        let panel_header = Scene {
            width: 200.,
            height: 40.,
            items: vec![button(155., 0, false)],
        };
        input.set_scene(&panel_header);
        input.pointer(Some((175., 20.)));
        input.mouse(true);
        assert_eq!(input.mouse(false), Some(0));

        let card = Scene {
            width: 200.,
            height: 80.,
            items: vec![guyantools_native_ui_contract::gallery::tree::Item {
                x: 0.,
                y: 0.,
                width: 200.,
                height: 80.,
                kind: TreeKind::Box {
                    fill: guyantools_native_ui_contract::gallery::tree::Ink::Surface,
                    border: 1.,
                    radius: 8.,
                    shadow: 1,
                },
            }],
        };
        input.set_scene(&card);
        input.pointer(Some((100., 40.)));
        input.mouse(true);
        assert_eq!(input.mouse(false), None);
    }

    #[gpui::test]
    async fn generated_tree_mounts_toolbar_panel_and_card_without_blank_activation(
        cx: &mut TestAppContext,
    ) {
        let (view, cx) = cx.add_window_view(Preview::new);
        generated(
            &view,
            cx,
            "toolbar",
            json!({
                "items": [{"label":"New"}, {"label":"Refresh"}],
                "density": "compact",
                "wrap": true
            }),
        );
        let first = cx.debug_bounds("#generated-tree-button-0").unwrap();
        let second = cx.debug_bounds("#generated-tree-button-1").unwrap();
        assert!(first.left() < second.left());
        click(cx, "#generated-tree-button-0");

        generated(
            &view,
            cx,
            "panel-header",
            json!({
                "heading": "Files",
                "subtitle": "Local workspace",
                "actionLabel": "Add"
            }),
        );
        assert!(cx.debug_bounds("#generated-tree-button-0").is_some());

        generated(
            &view,
            cx,
            "card",
            json!({
                "heading": "Workspace",
                "description": "No pending changes"
            }),
        );
        let before = props(&view, cx);
        let card = cx.debug_bounds("#generated-tree").unwrap();
        cx.update(|_, cx| assert!(view.read(cx).generated_tree_input.buttons.is_empty()));
        cx.simulate_click(card.center(), Modifiers::none());
        assert_eq!(props(&view, cx), before);
    }
}
