use super::*;
use gpui::{canvas, PathBuilder};
use std::f32::consts::{FRAC_PI_2, TAU};
#[cfg(windows)]
pub(super) fn system_reduced_motion() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SystemParametersInfoW, SPI_GETCLIENTAREAANIMATION,
    };
    let mut enabled = 1i32;
    // SAFETY: SPI_GETCLIENTAREAANIMATION writes one BOOL into the supplied stack slot.
    let success = unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            (&mut enabled as *mut i32).cast(),
            0,
        )
    };
    success != 0 && enabled == 0
}
#[cfg(not(windows))]
pub(super) fn system_reduced_motion() -> bool {
    false
}

fn paint(
    w: &mut Window,
    origin: Point<Pixels>,
    coords: impl IntoIterator<Item = (f32, f32)>,
    stroke: f32,
    color: u32,
) {
    let mut p = if stroke > 0. {
        PathBuilder::stroke(px(stroke))
    } else {
        PathBuilder::fill()
    };
    let mut points = coords.into_iter();
    let Some((x, y)) = points.next() else { return };
    p.move_to(origin + point(px(x), px(y)));
    for (x, y) in points {
        p.line_to(origin + point(px(x), px(y)))
    }
    if stroke == 0. {
        p.close()
    }
    if let Ok(path) = p.build() {
        w.paint_path(path, rgb(color))
    }
}
fn shape(name: &str) -> [(f32, f32); 6] {
    match name {
        "pause" => [
            (15., 8.),
            (15., 24.),
            (15., 40.),
            (33., 8.),
            (33., 24.),
            (33., 40.),
        ],
        "check" => [
            (5., 24.),
            (12., 31.),
            (19., 38.),
            (19., 38.),
            (31., 24.),
            (43., 10.),
        ],
        "close" => [
            (9., 9.),
            (24., 24.),
            (39., 39.),
            (39., 9.),
            (24., 24.),
            (9., 39.),
        ],
        "plus" => [
            (24., 5.),
            (24., 24.),
            (24., 43.),
            (5., 24.),
            (24., 24.),
            (43., 24.),
        ],
        _ => [
            (11., 6.),
            (41., 24.),
            (11., 42.),
            (11., 42.),
            (11., 24.),
            (11., 6.),
        ],
    }
}
impl NativeComponent {
    pub(super) fn compare(&self, ratio: f32) -> Div {
        let landscape = |gray: bool| {
            canvas(
                |_, _, _| (),
                move |b, _, w, _| {
                    let palette = if gray {
                        [0xc7c7c7, 0xf1f1f1, 0x777777, 0x393939]
                    } else {
                        [0x8cd9fe, 0xfff1ce, 0x318299, 0x134357]
                    };
                    w.paint_quad(gpui::fill(b, rgb(palette[0])));
                    paint(
                        w,
                        b.origin,
                        (0..60).map(|i| {
                            let a = TAU * i as f32 / 60.;
                            (232. + 31. * a.cos(), 59. + 31. * a.sin())
                        }),
                        0.,
                        palette[1],
                    );
                    paint(
                        w,
                        b.origin,
                        [
                            (0., 146.),
                            (65., 50.),
                            (155., 135.),
                            (210., 90.),
                            (320., 162.),
                            (320., 180.),
                            (0., 180.),
                        ],
                        0.,
                        palette[2],
                    );
                    paint(
                        w,
                        b.origin,
                        [
                            (0., 95.),
                            (81., 134.),
                            (136., 80.),
                            (257., 149.),
                            (320., 112.),
                            (320., 180.),
                            (0., 180.),
                        ],
                        0.,
                        palette[3],
                    );
                },
            )
            .flex_none()
            .w(px(320.))
            .h(px(180.))
        };
        div()
            .size_full()
            .relative()
            .overflow_hidden()
            .rounded_lg()
            .child(landscape(false))
            .child(
                div()
                    .absolute()
                    .inset_0()
                    .w(relative(ratio))
                    .overflow_hidden()
                    .child(landscape(true)),
            )
            .child(
                center()
                    .absolute()
                    .left(relative(ratio))
                    .ml(px(-1.))
                    .h_full()
                    .w(px(2.))
                    .bg(rgb(0xffffff))
                    .child(
                        center()
                            .flex_none()
                            .size(px(28.))
                            .rounded_full()
                            .bg(rgb(self.theme.surface))
                            .child("↔"),
                    ),
            )
    }
    fn progress(&self, value: f32, elapsed: f32) -> Div {
        let t = self.theme;
        let ring = self.kind == ProgressRing;
        let ratio = (value / 100.).clamp(0., 1.);
        let accent = if self.yes("failed") {
            t.danger
        } else {
            t.primary
        };
        center()
            .relative()
            .size(px(124.))
            .rounded_full()
            .overflow_hidden()
            .bg(rgb(t.surface))
            .child(
                canvas(
                    |_, _, _| (),
                    move |b, _, w, _| {
                        if ring {
                            for (f, color) in [(1., t.border), (ratio, accent)] {
                                if f > 0. {
                                    paint(
                                        w,
                                        b.origin,
                                        (0..=120).map(|i| {
                                            let angle = TAU * f * i as f32 / 120. - FRAC_PI_2;
                                            (62. + 54. * angle.cos(), 62. + 54. * angle.sin())
                                        }),
                                        9.,
                                        color,
                                    )
                                }
                            }
                        } else {
                            for layer in 0..2 {
                                let pts = (0..=124).map(|i| {
                                    let x = i as f32;
                                    let r = (62. * 62. - (x - 62.).powi(2)).sqrt();
                                    let wave =
                                        (x * 0.08 + elapsed * 3. + layer as f32 * 2.).sin() * 4.;
                                    (x, (124. * (1. - ratio) + wave).clamp(62. - r, 62. + r))
                                });
                                let bottom = (0..=124).rev().map(|i| {
                                    let x = i as f32;
                                    (x, 62. + (62. * 62. - (x - 62.).powi(2)).sqrt())
                                });
                                paint(
                                    w,
                                    b.origin,
                                    pts.chain(bottom),
                                    0.,
                                    mix(t.surface, accent, 0.3 + layer as f32 * 0.25),
                                )
                            }
                        }
                    },
                )
                .absolute()
                .inset_0(),
            )
            .child(title(format!("{value:.0}%")).text_size(px(19.)))
    }
    fn advance(&self, d: Div, cx: &Cx) -> Div {
        div().child(
            d.id("advance")
                .cursor_pointer()
                .on_click(cx.listener(|s, _, _, cx| s.send("advance", Value::Null, cx))),
        )
    }
    fn tools(&self, cx: &Cx) -> Div {
        let radial = self.kind == RadialMenu;
        let t = self.theme;
        let items = list(&self.props["items"]);
        let mut bar = if radial {
            center().size(px(300.)).relative().child(self.button(
                "radial",
                if self.open() { "×" } else { "+" }.into(),
                "primary",
                "activate",
                cx,
            ))
        } else {
            row()
                .h(px(92.))
                .items_end()
                .p_3()
                .shadow_md()
                .rounded_xl()
                .bg(rgb(t.surface))
        };
        if radial && !self.open() {
            return bar;
        }
        for (i, item) in items.iter().enumerate() {
            let angle = TAU * i as f32 / items.len() as f32 - FRAC_PI_2;
            let hot = self.hovered == Some(i);
            let magnify = hot && !self.reduced_motion();
            let width = if magnify { 68. } else { 54. };
            let button = column()
                .gap_1()
                .items_center()
                .justify_center()
                .size(px(width))
                .rounded_lg()
                .bg(rgb(if hot || self.cursor == i {
                    self.tint()
                } else {
                    t.surface_muted
                }))
                .when(radial, |d| {
                    d.absolute()
                        .left(px(150. - width / 2. + 105. * angle.cos()))
                        .top(px(150. - width / 2. + 105. * angle.sin()))
                })
                .child(
                    div()
                        .text_size(px(if magnify { 26. } else { 19. }))
                        .child(string(&item["icon"])),
                )
                .child(self.subtle(label(item)));
            if flag(&item["disabled"]) {
                bar = bar.child(button.opacity(0.4));
                continue;
            }
            bar = bar.child(
                self.click(button, format!("tool-{i}"), "activate", key(item), cx)
                    .on_hover(cx.listener(move |s, h: &bool, _, cx| {
                        s.hovered = h.then_some(i);
                        cx.notify()
                    })),
            );
        }
        bar
    }
    pub(super) fn begin_hold(&mut self, cx: &mut Cx) {
        if self.disabled() || self.hold.is_some() {
            return;
        }
        let start = Instant::now();
        self.hold = Some(start);
        let duration = std::time::Duration::from_millis(self.num("holdMs", 900.).max(1.) as u64);
        // Confirmation timing must survive animation suppression. A release invalidates this press.
        let timer = cx.background_executor().timer(duration);
        cx.spawn(async move |view, cx| {
            timer.await;
            view.update(cx, |s, cx| {
                if s.hold == Some(start) {
                    s.hold = None;
                    s.send("confirm", Value::Null, cx)
                }
            })
            .ok();
        })
        .detach();
        cx.notify()
    }
    fn hold_button(&self, w: &Window, cx: &Cx) -> Div {
        let t = self.theme;
        let f = match self.hold {
            None => 0.,
            Some(_) if self.reduced_motion() => 1.,
            Some(start) => {
                w.request_animation_frame();
                start.elapsed().as_secs_f32() * 1000. / self.num("holdMs", 900.).max(1.)
            }
        };
        center()
            .w(px(184.))
            .h(px(42.))
            .relative()
            .rounded_md()
            .overflow_hidden()
            .border_1()
            .border_color(rgb(t.primary))
            .bg(rgb(t.surface))
            .cursor_pointer()
            .child(
                div()
                    .absolute()
                    .left_0()
                    .h_full()
                    .w(relative(f.min(1.)))
                    .bg(rgb(self.tint())),
            )
            .child(title(self.get("label", "Confirm")))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|s, _, _, cx| {
                    if !s.disabled() {
                        s.begin_hold(cx)
                    }
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|s, _, _, cx| {
                    s.hold = None;
                    cx.notify()
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|s, _, _, cx| {
                    s.hold = None;
                    cx.notify()
                }),
            )
    }
    pub(super) fn motion(&mut self, w: &Window, cx: &mut Cx) -> Div {
        let t = self.theme;
        let reduced = self.reduced_motion();
        let elapsed = if reduced {
            0.
        } else {
            self.started.elapsed().as_secs_f32()
        };
        let f = if reduced {
            1.
        } else {
            1. - (1. - elapsed * 3.).max(0.).powi(3)
        };
        let target = self.num("value", 0.);
        let old = self.previous["value"].as_f64().map_or(target, |v| v as f32);
        let value = old + (target - old) * f;
        if !reduced
            && (f < 1.
                || self.kind == LiquidProgress
                || self.kind == StatusBeacon && self.props["status"] == "connecting"
                || self.kind == SkeletonMorph && self.yes("loading")
                || self.kind == StreamText && self.yes("streaming"))
        {
            w.request_animation_frame()
        }
        let sample = match self.kind {
            ActionConfirm => return self.hold_button(w, cx),
            MagneticDock | RadialMenu => return self.tools(cx),
            ProgressRing | LiquidProgress => self.progress(value, elapsed),
            MorphIcon => {
                let shape_name = self.get("shape", "play");
                let before = shape(self.previous["shape"].as_str().unwrap_or(&shape_name));
                let after = shape(&shape_name);
                center().size(px(64.)).child(
                    canvas(
                        |_, _, _| (),
                        move |b, _, w, _| {
                            for start in [0, 3] {
                                paint(
                                    w,
                                    b.origin,
                                    (start..start + 3).map(|i| {
                                        let (x, y) = before[i];
                                        (x + (after[i].0 - x) * f, y + (after[i].1 - y) * f)
                                    }),
                                    4.,
                                    t.primary,
                                )
                            }
                        },
                    )
                    .size(px(48.)),
                )
            }
            AnimatedNumber => {
                let precision = self.num("precision", 0.).clamp(0., 10.) as usize;
                row()
                    .gap_1()
                    .child(
                        title(format!("{value:.precision$}"))
                            .text_size(px(32.))
                            .line_height(px(42.)),
                    )
                    .child(self.subtle(self.get("suffix", "")))
            }
            ActivityWave => row().gap(px(3.)).h(px(100.)).children(
                list(&self.props["samples"])
                    .iter()
                    .enumerate()
                    .map(|(i, v)| {
                        let v = v.as_f64().unwrap_or_default() as f32;
                        let from = self.previous["samples"][i].as_f64().map_or(v, |p| p as f32);
                        div()
                            .w(px(4.))
                            .h(px(3. + 90. * (from + (v - from) * f).clamp(0., 1.)))
                            .rounded_full()
                            .bg(rgb(t.primary))
                    }),
            ),
            SharedLayout => {
                let items = list(&self.props["items"]);
                let prev = list(&self.previous["items"]);
                div()
                    .relative()
                    .w(px(items.len() as f32 * 88.))
                    .h(px(44.))
                    .children(items.iter().enumerate().map(|(i, v)| {
                        let old = prev.iter().position(|p| p == v).unwrap_or(i);
                        center()
                            .absolute()
                            .left(px((old as f32 * (1. - f) + i as f32 * f) * 88.))
                            .rounded_md()
                            .h(px(42.))
                            .w(px(80.))
                            .bg(rgb(self.tint()))
                            .child(title(label(v)))
                    }))
            }
            Spotlight => {
                let pointer = self.pointer;
                return div().child(
                    self.panel()
                        .w(px(320.))
                        .relative()
                        .overflow_hidden()
                        .child(
                            canvas(
                                |_, _, _| (),
                                move |_, _, w, _| {
                                    if let Some(p) = pointer {
                                        for i in (1..=22).rev() {
                                            let radius = i as f32 * 5.;
                                            paint(
                                                w,
                                                p,
                                                (0..48).map(|j| {
                                                    let a = TAU * j as f32 / 48.;
                                                    (radius * a.cos(), radius * a.sin())
                                                }),
                                                0.,
                                                mix(t.surface, t.primary, (22 - i) as f32 / 80.),
                                            )
                                        }
                                    }
                                },
                            )
                            .absolute()
                            .inset_0(),
                        )
                        .child(row().justify_between().child(self.get("label", "")).child(
                            self.button(
                                "action",
                                self.get("actionLabel", "Open"),
                                "secondary",
                                "activate",
                                cx,
                            ),
                        ))
                        .on_mouse_move(cx.listener(|s, e: &gpui::MouseMoveEvent, _, cx| {
                            if !s.reduced_motion() {
                                s.pointer = Some(e.position);
                                cx.notify()
                            }
                        }))
                        .id("spotlight-surface")
                        .on_hover(cx.listener(|s, inside: &bool, _, cx| {
                            if !inside {
                                s.pointer = None;
                                cx.notify()
                            }
                        })),
                );
            }
            StreamText => {
                let mut text = self.get("text", "");
                if self.yes("streaming") && (reduced || elapsed % 1. < 0.55) {
                    text.push('▍')
                }
                self.panel().w(px(320.)).child(
                    div()
                        .id("stream")
                        .max_h(px(180.))
                        .track_scroll(&self.scroll)
                        .overflow_y_scroll()
                        .child(text),
                )
            }
            SkeletonMorph => {
                let shimmer = (elapsed * 5.).sin() * 0.04 + 0.1;
                if self.yes("loading") {
                    self.panel().w(px(320.)).gap_3().children(
                        (0..self.num("lines", 3.).clamp(1., 12.) as usize).map(|i| {
                            div()
                                .h(px(14.))
                                .w(relative(if i == 0 {
                                    0.55
                                } else if i % 2 == 1 {
                                    1.
                                } else {
                                    0.8
                                }))
                                .rounded_md()
                                .bg(rgb(mix(t.surface, t.text, shimmer)))
                        }),
                    )
                } else {
                    self.panel()
                        .w(px(320.))
                        .opacity(f)
                        .child(title(self.get("heading", "")))
                        .child(self.get("description", ""))
                }
            }
            AnimatedTimeline => {
                let active = self.num("current", 0.) as usize;
                row().children(list(&self.props["steps"]).iter().enumerate().map(|(i, v)| {
                    let c = if i == active && self.yes("failed") {
                        t.danger
                    } else if i <= active {
                        t.primary
                    } else {
                        t.border
                    };
                    row()
                        .when(i > 0, |d| d.child(div().h(px(2.)).w(px(22.)).bg(rgb(c))))
                        .child(
                            center()
                                .size(px(if i == active { 22. + 4. * f } else { 22. }))
                                .border_2()
                                .border_color(rgb(c))
                                .rounded_full()
                                .child(if i < active {
                                    "✓".into()
                                } else {
                                    (i + 1).to_string()
                                }),
                        )
                        .child(label(v))
                }))
            }
            StatusBeacon => {
                let status = self.get("status", "offline");
                let c = match status.as_str() {
                    "connecting" => t.primary,
                    "online" => 0x10b981,
                    "error" => t.danger,
                    _ => t.muted,
                };
                let alpha = if status == "connecting" {
                    0.25 + 0.18 * (elapsed * 5.).sin()
                } else {
                    0.14
                };
                row()
                    .child(
                        center()
                            .size(px(24.))
                            .rounded_full()
                            .bg(rgb(mix(t.background, c, alpha)))
                            .child(div().size(px(10.)).rounded_full().bg(rgb(c))),
                    )
                    .child(status)
            }
            CompletionBurst => {
                let mut burst = center()
                    .relative()
                    .w(px(220.))
                    .h(px(184.))
                    .child(self.button(
                        "complete",
                        self.get("label", "Done"),
                        "primary",
                        "activate",
                        cx,
                    ));
                if let Some(i) = self.burst {
                    let p = i.elapsed().as_secs_f32() * 1.6;
                    if p < 1. {
                        w.request_animation_frame();
                        let n = self.num("count", 16.).clamp(1., 96.) as usize;
                        for i in 0..n {
                            let angle = TAU * i as f32 / n as f32;
                            let r = 25. + p * 68.;
                            burst = burst.child(
                                div()
                                    .absolute()
                                    .size(px(7. - p * 6.))
                                    .left(px(110. + angle.cos() * r))
                                    .top(px(92. + angle.sin() * r))
                                    .bg(rgb([t.primary, 0xffb454, 0x10b981][i % 3]))
                                    .rounded_full(),
                            )
                        }
                    }
                }
                return burst;
            }
            _ => unreachable!(),
        };
        self.advance(sample, cx)
    }
}
