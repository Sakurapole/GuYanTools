use super::Preview;
use gpui::{
    canvas, div, prelude::*, Context, DispatchPhase, Div, KeyDownEvent, KeyUpEvent, MouseButton,
    MouseDownEvent, MouseExitEvent, MouseMoveEvent,
};
use guyantools_native_ui_contract::gallery::{
    input::{Event, Key},
    tree,
};
use serde_json::Value;

fn key(name: &str) -> Option<Key> {
    match name {
        "tab" => Some(Key::Tab),
        "space" => Some(Key::Space),
        "enter" | "numpadenter" => Some(Key::Enter),
        "escape" => Some(Key::Escape),
        _ => None,
    }
}

impl Preview {
    pub(in crate::gallery) fn handle_generated(&mut self, event: Event, cx: &mut Context<Self>) {
        if !self.gallery.generated() {
            return;
        }
        if tree::supports(self.gallery.component()) {
            self.handle_tree_generated(event, cx);
            return;
        }
        let before = self.generated_input;
        if self.generated_input.handle(event) {
            self.gallery.dispatch("activate", Value::Null);
        }
        if self.generated_input != before {
            cx.notify();
        }
    }

    // The stage receives Tab after a story change or an outside click. Only the
    // control is a tab stop; a preview focus ring is not native keyboard focus.
    pub(in crate::gallery) fn bind_generated_keys(&self, stage: Div, cx: &Context<Self>) -> Div {
        stage.track_focus(&self.generated_stage).when(
            self.gallery.props()["disabled"] != true,
            |d| {
                d.on_key_down(cx.listener(|s, e: &KeyDownEvent, w, cx| {
                    let Some(key) = key(&e.keystroke.key) else {
                        return;
                    };
                    if e.is_held {
                        return;
                    }
                    if key == Key::Tab {
                        w.focus(&s.generated_focus);
                    }
                    if s.generated_focus.is_focused(w) {
                        s.handle_generated(Event::KeyDown(key), cx);
                        cx.stop_propagation();
                    }
                }))
                .on_key_up(cx.listener(|s, e: &KeyUpEvent, w, cx| {
                    if let Some(key) =
                        key(&e.keystroke.key).filter(|_| s.generated_focus.is_focused(w))
                    {
                        s.handle_generated(Event::KeyUp(key), cx);
                        cx.stop_propagation();
                    }
                }))
            },
        )
    }

    pub(super) fn generated_target(&self, cx: &Context<Self>) -> Div {
        let target = div().flex().flex_none().items_center().relative();
        if self.gallery.props()["disabled"] == true {
            return target;
        }
        let entity = cx.weak_entity();
        target
            .track_focus(&self.generated_focus)
            .cursor_pointer()
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|s, _, w, cx| {
                    w.focus(&s.generated_focus);
                    s.handle_generated(Event::Down(true), cx);
                }),
            )
            .on_mouse_down_out(cx.listener(|s, e: &MouseDownEvent, w, cx| {
                if e.button == MouseButton::Left {
                    w.focus(&s.generated_stage);
                    s.handle_generated(Event::Down(false), cx);
                }
            }))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|s, _, _, cx| {
                    s.handle_generated(Event::Up(true), cx);
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|s, _, _, cx| {
                    s.handle_generated(Event::Up(false), cx);
                }),
            )
            // GPUI suppresses normal hover callbacks during a drag. Track the
            // actual target bounds through capture, including a window exit.
            .child(
                canvas(
                    |_, _, _| (),
                    move |bounds, _, w, _| {
                        let view = entity.clone();
                        w.on_mouse_event(move |e: &MouseMoveEvent, phase, _, cx| {
                            if phase == DispatchPhase::Capture {
                                let _ = view.update(cx, |s, cx| {
                                    s.handle_generated(
                                        Event::Move(bounds.contains(&e.position)),
                                        cx,
                                    );
                                });
                            }
                        });
                        w.on_mouse_event(move |_: &MouseExitEvent, phase, _, cx| {
                            if phase == DispatchPhase::Capture {
                                let _ = entity
                                    .update(cx, |s, cx| s.handle_generated(Event::LeaveWindow, cx));
                            }
                        });
                    },
                )
                .absolute()
                .left_0()
                .top_0()
                .size_full(),
            )
    }
}
