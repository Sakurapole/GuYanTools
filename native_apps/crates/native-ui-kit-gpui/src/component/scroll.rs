use super::*;
use std::time::Duration;

const WIDTH: f32 = 300.;
const HEIGHT: f32 = 180.;
const LINE: f32 = 36.;
#[derive(Default)]
pub(super) struct Viewport {
    offset: Point<f32>,
    target: Point<f32>,
    pub(super) drag: Option<ThumbDrag>,
    hover: bool,
    last_scroll: Option<Instant>,
    animating: bool,
}
#[derive(Clone, Copy)]
pub(super) struct ThumbDrag {
    horizontal: bool,
    pointer: Point<Pixels>,
    offset: Point<f32>,
}
#[derive(Clone, Copy)]
struct Axis {
    range: f32,
    length: f32,
    travel: f32,
}
impl Axis {
    fn new(view: f32, range: f32) -> Self {
        let rail = view - 12.;
        let length = (rail * view / (view + range)).max(rail * 0.12);
        Self {
            range,
            length,
            travel: rail - length,
        }
    }
}
impl NativeComponent {
    fn scroll_range(&self) -> Point<f32> {
        let rows = list(&self.props["items"]).len();
        let rows = if rows == 0 { 20 } else { rows };
        point(
            if self.yes("x") {
                (self.num("contentWidth", 540.) - WIDTH).max(0.)
            } else {
                0.
            },
            if self.props["y"] != false {
                (rows as f32 * LINE - HEIGHT).max(0.)
            } else {
                0.
            },
        )
    }
    pub(super) fn sync_scroll(&mut self) {
        let max = self.scroll_range();
        let mut offset = self.viewport.offset;
        if self.props["scrollTop"] != self.previous["scrollTop"] {
            offset.y = self.num("scrollTop", 0.)
        }
        if self.props["scrollLeft"] != self.previous["scrollLeft"] {
            offset.x = self.num("scrollLeft", 0.)
        }
        offset.x = offset.x.clamp(0., max.x);
        offset.y = offset.y.clamp(0., max.y);
        if !self.viewport.animating || self.viewport.offset != offset {
            self.viewport.target = offset;
            self.viewport.offset = offset;
        }
    }
    fn scroll_to(&mut self, next: Point<f32>, smooth: bool, cx: &mut Cx) {
        let smooth = smooth && !self.reduced_motion();
        let max = self.scroll_range();
        let target = point(next.x.clamp(0., max.x), next.y.clamp(0., max.y));
        self.viewport.target = target;
        if smooth && self.viewport.animating {
            return;
        }
        if smooth {
            self.viewport.animating = true;
            cx.spawn(async move |view, cx| loop {
                gpui::Timer::after(Duration::from_millis(16)).await;
                let keep = view
                    .update(cx, |s, cx| {
                        if !s.viewport.animating || s.disabled() {
                            s.viewport.animating = false;
                            return false;
                        }
                        let target = s.viewport.target;
                        if s.reduced_motion() {
                            s.viewport.animating = false;
                            s.apply_scroll(target, cx);
                            return false;
                        }
                        let current = s.viewport.offset;
                        let ease = |a: f32, b: f32| {
                            if (a - b).abs() < 0.75 {
                                b
                            } else {
                                a + (b - a) * 0.32
                            }
                        };
                        let next = point(ease(current.x, target.x), ease(current.y, target.y));
                        s.viewport.animating = next != target;
                        s.apply_scroll(next, cx);
                        s.viewport.animating
                    })
                    .unwrap_or(false);
                if !keep {
                    break;
                }
            })
            .detach();
        } else {
            self.viewport.animating = false;
            self.apply_scroll(target, cx)
        }
    }
    fn apply_scroll(&mut self, offset: Point<f32>, cx: &mut Cx) {
        if offset == self.viewport.offset {
            return;
        }
        self.viewport.offset = offset;
        self.viewport.last_scroll = Some(Instant::now());
        self.send(
            "scroll",
            json!({"scrollTop":offset.y,"scrollLeft":offset.x}),
            cx,
        );
    }
    pub(super) fn drag_scroll(&mut self, p: Point<Pixels>, cx: &mut Cx) {
        let Some(drag) = self.viewport.drag else {
            return;
        };
        let delta = p - drag.pointer;
        let max = self.scroll_range();
        let mut next = drag.offset;
        if drag.horizontal {
            let axis = Axis::new(WIDTH, max.x);
            next.x += f32::from(delta.x) * axis.range / axis.travel.max(1.)
        } else {
            let axis = Axis::new(HEIGHT, max.y);
            next.y += f32::from(delta.y) * axis.range / axis.travel.max(1.)
        }
        self.scroll_to(next, false, cx)
    }
    pub(super) fn scroll_key(&mut self, k: &str, cx: &mut Cx) {
        let mut next = self.viewport.target;
        match k {
            "home" => next = point(0., 0.),
            "end" => next = self.scroll_range(),
            "up" => next.y -= LINE,
            "down" => next.y += LINE,
            "left" => next.x -= LINE,
            "right" => next.x += LINE,
            "pageup" => next.y -= HEIGHT,
            "pagedown" | "space" => next.y += HEIGHT,
            _ => return,
        }
        self.scroll_to(next, false, cx)
    }
    fn rail(&self, horizontal: bool, axis: Axis, cx: &Cx) -> Div {
        let t = self.theme;
        let thickness = self.num("size", 6.).clamp(3., 16.);
        let v = &self.viewport;
        let offset = if horizontal { v.offset.x } else { v.offset.y };
        let start = axis.travel * offset / axis.range;
        let id = if horizontal { "thumb-x" } else { "thumb-y" };
        let hover = color(&self.get("thumbHoverColor", "")).unwrap_or(t.primary);
        let thumb = div()
            .absolute()
            .id(id)
            .debug_selector(|| format!("#{id}"))
            .rounded_full()
            .cursor_pointer()
            .bg(rgb(color(&self.get("thumbColor", "")).unwrap_or(t.muted)))
            .hover(move |d| d.bg(rgb(hover)))
            .when(horizontal, |d| {
                d.left(px(start)).h_full().w(px(axis.length))
            })
            .when(!horizontal, |d| {
                d.top(px(start)).w_full().h(px(axis.length))
            })
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |s, e: &gpui::MouseDownEvent, w, cx| {
                    cx.stop_propagation();
                    w.focus(&s.focus);
                    s.viewport.animating = false;
                    s.viewport.drag = Some(ThumbDrag {
                        horizontal,
                        pointer: e.position,
                        offset: s.viewport.offset,
                    });
                    cx.notify()
                }),
            );
        let bounds = Rc::new(Cell::new(Bounds::<Pixels>::default()));
        let track = bounds.clone();
        div()
            .absolute()
            .rounded_full()
            .when_some(color(&self.get("trackColor", "")), |d, c| d.bg(rgb(c)))
            .when(horizontal, |d| {
                d.bottom(px(2.))
                    .left(px(2.))
                    .w(px(WIDTH - 12.))
                    .h(px(thickness))
            })
            .when(!horizontal, |d| {
                d.top(px(2.))
                    .right(px(2.))
                    .w(px(thickness))
                    .h(px(HEIGHT - 12.))
            })
            .child(thumb)
            .on_children_prepainted(move |b, _, _| {
                if let Some(b) = b.first() {
                    track.set(*b)
                }
            })
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |s, e: &gpui::MouseDownEvent, _, cx| {
                    let mut next = s.viewport.offset;
                    let b = bounds.get();
                    if horizontal {
                        next.x += if e.position.x < b.left() {
                            -WIDTH
                        } else {
                            WIDTH
                        }
                    } else {
                        next.y += if e.position.y < b.top() {
                            -HEIGHT
                        } else {
                            HEIGHT
                        }
                    }
                    s.scroll_to(next, false, cx)
                }),
            )
    }
    pub(super) fn scroll_area(&self, w: &Window, cx: &Cx) -> Div {
        let t = self.theme;
        let v = &self.viewport;
        let max = self.scroll_range();
        let offset = v.offset;
        let items = list(&self.props["items"]);
        let count = if items.is_empty() { 20 } else { items.len() };
        let first = (offset.y / LINE) as usize;
        let last = (first + 7).min(count);
        let show = self.yes("alwaysVisible")
            || self.props["showOnHover"] == false
            || v.hover
            || v.drag.is_some();
        let recent = v
            .last_scroll
            .is_some_and(|i| i.elapsed() < Duration::from_millis(500));
        if recent && !show {
            w.request_animation_frame()
        }
        let content = div()
            .absolute()
            .left(px(-offset.x))
            .top(px(first as f32 * LINE - offset.y))
            .w(px(WIDTH + max.x))
            .children((first..last).map(|i| {
                let name = items.get(i).map(label).unwrap_or_else(|| {
                    format!("{}  {:02}", self.get("label", "Scrollable content"), i + 1)
                });
                row()
                    .h(px(LINE))
                    .px_3()
                    .border_b_1()
                    .border_color(rgb(t.border))
                    .justify_between()
                    .child(name)
                    .when(max.x > 0., |d| {
                        d.child(self.subtle(format!("{} / {count}", i + 1)))
                    })
            }));
        div().child(
            div()
                .relative()
                .id("viewport")
                .w(px(WIDTH))
                .h(px(HEIGHT))
                .overflow_hidden()
                .bg(rgb(t.surface))
                .rounded_md()
                .child(content)
                .when((show || recent) && max.y > 0., |d| {
                    d.child(self.rail(false, Axis::new(HEIGHT, max.y), cx))
                })
                .when((show || recent) && max.x > 0., |d| {
                    d.child(self.rail(true, Axis::new(WIDTH, max.x), cx))
                })
                .on_hover(cx.listener(|s, hover: &bool, _, cx| {
                    s.viewport.hover = *hover;
                    cx.notify()
                }))
                .on_scroll_wheel(cx.listener(move |s, e: &gpui::ScrollWheelEvent, _, cx| {
                    let delta = e.delta.pixel_delta(px(LINE));
                    let mut n = s.viewport.target;
                    if (e.modifiers.shift || max.y == 0.) && max.x > 0. {
                        n.x -= f32::from(delta.y + delta.x)
                    } else {
                        n.y -= f32::from(delta.y);
                        n.x -= f32::from(delta.x)
                    }
                    s.scroll_to(n, s.yes("smoothWheel") && !e.delta.precise(), cx);
                    cx.stop_propagation();
                })),
        )
    }
}
