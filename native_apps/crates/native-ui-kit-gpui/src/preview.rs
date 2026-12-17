use crate::{theme_tokens, ComponentAction, GpuiComponentKind as Kind, GpuiTheme, NativeComponent};
use gpui::{
    div, prelude::*, px, rgb, size, App, Application, Bounds, Context, Entity, Window,
    WindowBounds, WindowOptions,
};
use guyantools_native_ui_contract::{component_ids::P0_COMPONENT_IDS, gallery::Gallery};
use guyantools_ui_tokens::ThemeMode;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

type Events = Arc<Mutex<Vec<String>>>;
fn sample(kind: Kind) -> Value {
    use Kind::*;
    match kind {
        Text => json!({"value":"GuYanTools"}),
        Button => json!({"label":"Save changes","variant":"primary"}),
        IconButton => json!({"icon":"+","label":"Add"}),
        Card => {
            json!({"heading":"Connection status","description":"Saved locally.","footer":"Just now"})
        }
        PanelHeader => json!({"heading":"Files","subtitle":"Local workspace","actionLabel":"Add"}),
        Input => json!({"value":"Workbench"}),
        Checkbox => json!({"label":"Enable notifications","checked":true}),
        Switch => json!({"checked":true}),
        Tabs => json!({"items":["Overview","Activity"],"value":"Overview"}),
        Menu => json!({"label":"Actions","items":[
            {"id":"open","label":"Open"},
            {"id":"more","label":"More","children":[
                {"id":"copy","label":"Copy path"},
                {"divider":true},
                {"id":"delete","label":"Delete","danger":true,"disabled":true}
            ]}
        ]}),
        MenuItem => json!({"label":"Menu action"}),
        Tooltip => json!({"content":"Helpful context","label":"Hover target"}),
        Dialog => json!({"heading":"Settings","description":"Dialog content"}),
        Select => json!({"options":["Standard","Compact"],"value":"Standard"}),
        SettingRow => {
            json!({"label":"Automatic sync","hint":"Sync recent configuration","checked":true})
        }
        _ => json!({}),
    }
}
struct Example {
    control: Entity<NativeComponent>,
    gallery: Gallery,
}
impl Example {
    fn new(
        kind: Kind,
        t: GpuiTheme,
        events: Option<Events>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let mut gallery = Gallery::default();
        let props = sample(kind);
        gallery.set_story(json!({"component":kind.id(),"props":props}));
        let control = cx.new(|cx| NativeComponent::new(kind, props, t, w, cx));
        cx.subscribe(
            &control,
            move |view, control, event: &ComponentAction, cx| {
                if kind == Kind::Menu {
                    // The local event log records public events, never internal hover/key actions.
                    let mut props = control.read(cx).props().clone();
                    let emitted = guyantools_native_ui_contract::menu::apply(
                        &mut props,
                        event.action,
                        event.value.clone(),
                    );
                    if let Some(log) = &events {
                        log.lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .extend(emitted.into_iter().map(|(name, _)| name));
                    }
                    control.update(cx, |s, cx| s.set_props(props, t, cx));
                    return;
                }
                view.gallery.dispatch(event.action, event.value.clone());
                if let Some(log) = &events {
                    let name = match event.action {
                        "activate"
                            if matches!(kind, Kind::Checkbox | Kind::Switch | Kind::SettingRow) =>
                        {
                            "change"
                        }
                        "activate" => "click",
                        name => name,
                    };
                    log.lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .push(format!("gt-{name}"));
                }
                control.update(cx, |s, cx| s.set_props(view.gallery.props().clone(), t, cx));
            },
        )
        .detach();
        Self { control, gallery }
    }
}
impl Render for Example {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        self.control.clone()
    }
}
#[derive(IntoElement)]
struct Sample {
    id: &'static str,
    kind: Kind,
    theme: GpuiTheme,
}
impl RenderOnce for Sample {
    fn render(self, w: &mut Window, cx: &mut App) -> impl IntoElement {
        w.use_keyed_state(self.id, cx, |w, cx| {
            Example::new(self.kind, self.theme, None, w, cx)
        })
    }
}
pub fn render_component(id: &'static str, kind: Kind) -> impl IntoElement {
    render_component_with_theme(id, kind, theme_tokens(ThemeMode::Light))
}
pub fn render_component_with_theme(
    id: &'static str,
    kind: Kind,
    theme: GpuiTheme,
) -> impl IntoElement {
    Sample { id, kind, theme }
}

pub struct P0Gallery {
    examples: Vec<Entity<Example>>,
}
impl P0Gallery {
    pub fn new(w: &mut Window, cx: &mut Context<Self>) -> Self {
        Self::new_with_events(w, cx, Arc::default())
    }
    pub fn new_with_events(w: &mut Window, cx: &mut Context<Self>, events: Events) -> Self {
        let examples = P0_COMPONENT_IDS
            .iter()
            .map(|id| {
                cx.new(|cx| {
                    Example::new(
                        Kind::from_id(id).unwrap(),
                        theme_tokens(ThemeMode::Light),
                        Some(events.clone()),
                        w,
                        cx,
                    )
                })
            })
            .collect();
        Self { examples }
    }
}
impl Render for P0Gallery {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let t = theme_tokens(ThemeMode::Light);
        div()
            .id("gpui-kit-root")
            .debug_selector(|| "#gpui-kit-root".into())
            .size_full()
            .overflow_y_scroll()
            .bg(rgb(t.background))
            .text_color(rgb(t.text))
            .p_5()
            .flex()
            .flex_col()
            .items_center()
            .gap_4()
            .children(
                self.examples
                    .iter()
                    .map(|example| div().flex_none().child(example.clone())),
            )
    }
}
pub fn run_preview() {
    Application::new().run(|cx: &mut App| {
        cx.on_window_closed(|cx| {
            if cx.windows().is_empty() {
                cx.quit()
            }
        })
        .detach();
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(Bounds::centered(
                    None,
                    size(px(540.), px(780.)),
                    cx,
                ))),
                ..Default::default()
            },
            |w, cx| cx.new(|cx| P0Gallery::new(w, cx)),
        )
        .expect("open GPUI preview");
        cx.activate(true);
    });
}

#[cfg(test)]
#[gpui::test]
async fn menu_preview_logs_only_public_events(cx: &mut gpui::TestAppContext) {
    let events = Events::default();
    let log = events.clone();
    let (_view, cx) = cx.add_window_view(move |w, cx| P0Gallery::new_with_events(w, cx, log));
    cx.simulate_resize(size(px(800.), px(1200.)));
    cx.run_until_parked();
    let trigger = cx.debug_bounds("#menu").unwrap();
    cx.simulate_click(trigger.center(), gpui::Modifiers::none());
    let branch = cx.debug_bounds("#menu-row-0-1").unwrap();
    cx.simulate_mouse_move(branch.center(), None, gpui::Modifiers::none());
    let leaf = cx.debug_bounds("#menu-row-1-0").unwrap();
    assert_eq!(*events.lock().unwrap(), ["gt-open-change"]);
    cx.simulate_click(leaf.center(), gpui::Modifiers::none());
    assert_eq!(
        *events.lock().unwrap(),
        ["gt-open-change", "gt-click", "gt-close"]
    );
}
