use crate::{theme_tokens, ComponentAction, GpuiComponentKind, GpuiTheme, NativeComponent};
use gpui::{
    div, prelude::*, px, rgb, size, App, Application, Bounds, Context, Entity, Timer,
    TitlebarOptions, Window, WindowBounds, WindowOptions,
};
use guyantools_native_ui_contract::gallery::Gallery;
use guyantools_ui_tokens::ThemeMode;
use std::time::Duration;

struct Preview {
    gallery: Gallery,
    component: Option<Entity<NativeComponent>>,
}
impl Preview {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut s = Self {
            gallery: Gallery::new(),
            component: None,
        };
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
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let t = self.theme();
        div()
            .size_full()
            .flex()
            .justify_center()
            .items_center()
            .bg(rgb(t.background))
            .text_color(rgb(t.text))
            .children(self.component.clone())
            .when(self.component.is_none(), |d| {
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
                load(&view, cx, id, p, dark);
                let b = cx
                    .debug_bounds(selector)
                    .unwrap_or_else(|| panic!("missing {id}"));
                let viewport = cx.update(|w, _| w.viewport_size());
                assert!(
                    (f32::from(b.center().x - viewport.width / 2.)).abs() <= 2.
                        && (f32::from(b.center().y - viewport.height / 2.)).abs() <= 2.,
                    "{id} {b:?} vs {viewport:?}"
                );
                assert!(
                    b.size.width > px(0.) && b.size.height > px(0.),
                    "{id} {b:?}"
                );
            }
        }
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
}
