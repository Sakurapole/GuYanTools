use super::*;
use std::f32::consts::{FRAC_PI_2, TAU};
impl Ui<'_> {
    pub(super) fn motion(&mut self) {
        let p = self.p;
        let t = self.c.t;
        let phase = self.s.phase();
        let f = self.s.transition();
        let elapsed = self.s.elapsed();
        let title = text(p, "label", "");
        let items = array(p, "items");
        let primary = if p["failed"] == true {
            t.danger
        } else {
            t.primary
        };
        let value = num(p, "value", 0.);
        let v = value + (num(&self.s.previous, "value", value) - value) * (1. - f);
        let fraction = (v / 100.).clamp(0., 1.);
        match self.k {
            AnimatedNumber => {
                let r = self.area(360., 58.);
                self.hit(r, click("advance"));
                let precision = num(p, "precision", 0.).clamp(0., 10.) as usize;
                self.c.text(
                    r,
                    &format!(
                        "{}{v:.precision$}{}",
                        text(p, "prefix", ""),
                        text(p, "suffix", "")
                    ),
                    32.,
                    t.text,
                    true,
                )
            }
            MorphIcon => {
                let r = self.area(48., 48.);
                self.hit(r, click("advance"));
                let shape = text(p, "shape", "play");
                let previous = text(&self.s.previous, "shape", shape);
                let paths = |name: &str| match name {
                    "play" => [
                        [(-13., -17.), (15., 0.)],
                        [(15., 0.), (-13., 17.)],
                        [(-13., 17.), (-13., -17.)],
                    ],
                    "check" => [
                        [(-16., 0.), (-5., 12.)],
                        [(-5., 12.), (16., -12.)],
                        [(-5., 12.), (-5., 12.)],
                    ],
                    "pause" => [
                        [(-8., -15.), (-8., 15.)],
                        [(8., -15.), (8., 15.)],
                        [(8., 15.), (8., 15.)],
                    ],
                    "close" => [
                        [(-13., -13.), (13., 13.)],
                        [(-13., 13.), (13., -13.)],
                        [(13., -13.), (13., -13.)],
                    ],
                    _ => [
                        [(-16., 0.), (16., 0.)],
                        [(0., -16.), (0., 16.)],
                        [(0., 16.), (0., 16.)],
                    ],
                };
                for (a, b) in paths(previous).into_iter().zip(paths(shape)) {
                    let pt = |i: usize| {
                        (
                            r.cx() + a[i].0 * (1. - f) + b[i].0 * f,
                            r.cy() + a[i].1 * (1. - f) + b[i].1 * f,
                        )
                    };
                    self.c.line(&[pt(0), pt(1)], 4., primary)
                }
            }
            SharedLayout => {
                let r = self.area(320., 54.);
                self.hit(r, click("advance"));
                let w = r.width / items.len().max(1) as f32;
                for (i, item) in items.iter().enumerate() {
                    let old = array(&self.s.previous, "items")
                        .iter()
                        .position(|v| v == item)
                        .unwrap_or(i);
                    let row = r
                        .sub((i as f32 * f + old as f32 * (1. - f)) * w, 0., w, r.height)
                        .inset(4.);
                    self.c.panel(row, 9., false);
                    self.c.center(row, label(item))
                }
            }
            MagneticDock | RadialMenu => {
                let radial = self.k == RadialMenu;
                let n = items.len().max(1) as f32;
                let r = if radial {
                    self.area(284., 284.)
                } else {
                    self.area(68. * n + 18., 78.)
                };
                if radial {
                    let hub = r.center(52., 52.);
                    self.button(
                        hub,
                        if open(p) { "×" } else { "+" },
                        "primary",
                        click("activate"),
                    );
                    if !open(p) {
                        return;
                    }
                } else {
                    self.c.panel(r, 18., true)
                }
                for (i, item) in items.iter().enumerate() {
                    let a = TAU * i as f32 / n - FRAC_PI_2;
                    let distance = 108. * f;
                    let (x, y) = if radial {
                        (r.cx() + distance * a.cos(), r.cy() + distance * a.sin())
                    } else {
                        (r.x + 9. + (r.width - 18.) * (i as f32 + 0.5) / n, r.cy())
                    };
                    let b = rect(x - 29., y - 28., 58., 56.);
                    let hot = item["disabled"] != true
                        && self.hit(b, emit("activate", item["id"].clone()));
                    let zoom = if self.s.reduced {
                        0.
                    } else if hot {
                        1.
                    } else if !radial {
                        self.s
                            .pointer
                            .map_or(0., |(px, py)| (1. - (px - x).hypot(py - y) / 84.).max(0.))
                    } else {
                        0.
                    };
                    let b = rect(b.x, b.y - zoom * 8., b.width, b.height).inset(-zoom * 3.);
                    if radial {
                        self.c.panel(b, 14., true)
                    }
                    if hot {
                        self.c.round(b, 12., primary.alpha(0.14))
                    }
                    self.c.text(
                        b.row(0., 32.),
                        text(item, "icon", ""),
                        20. + 4. * zoom,
                        primary,
                        true,
                    );
                    self.c.text(b.row(32., 20.), label(item), 12., t.text, true)
                }
            }
            Spotlight => {
                let r = self.area(340., 124.);
                self.c.panel(r, 14., false);
                let b = r.sub(r.width - 94., 44., 74., 36.);
                if self.hot(r) || self.s.focus.is_some() {
                    let (x, y) = self
                        .s
                        .pointer
                        .filter(|&(x, y)| r.contains(x, y))
                        .unwrap_or((b.cx(), b.cy()));
                    for i in 0..22 {
                        let d = i as f32 * 5.;
                        let (x1, y1) = ((x - d).max(r.x), (y - d).max(r.y));
                        self.c.round(
                            rect(
                                x1,
                                y1,
                                (x + d).min(r.right()) - x1,
                                (y + d).min(r.bottom()) - y1,
                            ),
                            d,
                            primary.alpha(0.015),
                        )
                    }
                }
                self.c.label(r.inset(20.), title);
                self.button(
                    b,
                    text(p, "actionLabel", ""),
                    "secondary",
                    click("activate"),
                );
            }
            ProgressRing | LiquidProgress => {
                let r = self.area(126., 126.);
                self.hit(r, click("advance"));
                let b = r.inset(6.);
                if self.k == ProgressRing {
                    self.c.arc(b, 0., TAU, 9., t.border);
                    if fraction > 0. {
                        self.c
                            .arc(b, -FRAC_PI_2, fraction * TAU - FRAC_PI_2, 9., primary)
                    }
                } else {
                    self.c.circle(b.cx(), b.cy(), b.width / 2., t.border);
                    let radius = b.width / 2.;
                    let mut top = vec![];
                    let mut bottom = vec![];
                    for i in 0..=120 {
                        let x = radius * (i as f32 / 60. - 1.);
                        let y = (radius * radius - x * x).max(0.).sqrt();
                        let height = radius * (1. - 2. * fraction)
                            + 4. * (phase * 2. + x * 0.08).sin()
                                * (fraction * (1. - fraction) * 4.);
                        top.push((b.cx() + x, b.cy() + height.clamp(-y, y)));
                        bottom.push((b.cx() + x, b.cy() + y));
                    }
                    top.extend(bottom.into_iter().rev());
                    self.c.line(&top, 0., primary.alpha(0.66));
                }
                self.c
                    .text(r, &format!("{:.0}%", fraction * 100.), 21., t.text, true)
            }
            ActivityWave => {
                let r = self.area(340., 92.);
                self.hit(r, click("advance"));
                let samples = array(p, "samples");
                let w = r.width / samples.len().max(1) as f32;
                for (i, s) in samples.iter().enumerate() {
                    let v = s.as_f64().unwrap_or(0.);
                    let prev = self.s.previous["samples"][i].as_f64().unwrap_or(v);
                    let h = (prev as f32 * (1. - f) + v as f32 * f).clamp(0.02, 1.) * r.height;
                    self.c.round(
                        r.sub(i as f32 * w, (r.height - h) / 2., w * 0.6, h),
                        3.,
                        primary,
                    )
                }
            }
            StreamText => {
                let r = self.area(380., 168.);
                self.s.wheel_area = Some(r);
                self.hit(r, click("advance"));
                self.c.panel(r, 10., false);
                let lines = text(p, "text", "").lines().collect::<Vec<_>>();
                self.s.limit = lines.len().saturating_sub(6);
                let start = self.s.limit.saturating_sub(self.s.scroll);
                for (i, line) in lines.iter().skip(start).take(6).enumerate() {
                    let row = r.inset(14.).row(22. * i as f32, 22.);
                    self.c.label(row, line);
                    if start + i + 1 == lines.len()
                        && p["streaming"] == true
                        && phase.fract() < 0.55
                    {
                        self.c
                            .round(row.sub(measure(line, 14.) + 4., 2., 2., 18.), 1., primary)
                    }
                }
            }
            SkeletonMorph => {
                let count = num(p, "lines", 3.).clamp(1., 12.) as usize;
                let r = self.area(340., (count as f32 * 26.).max(70.));
                self.hit(r, click("advance"));
                if p["loading"] == true {
                    for i in 0..count {
                        let line = r.sub(
                            0.,
                            26. * i as f32,
                            r.width * if i + 1 == count { 0.63 } else { 1. },
                            16.,
                        );
                        self.c.round(
                            line,
                            6.,
                            t.text.alpha(0.1 + 0.045 * (phase * 4. - i as f32).sin()),
                        )
                    }
                } else {
                    self.c.label(r.row(4., 28.), text(p, "heading", ""));
                    self.c.muted(r.row(36., 24.), text(p, "description", ""))
                }
            }
            ToastStack => {
                let expanded = p["expanded"] == true;
                let max = ((self.c.area.height - 100.) / 62.).max(1.) as usize;
                self.s.limit = items.len().saturating_sub(max);
                let n = items.len().min(if expanded { max } else { 3 });
                let r = self.area(340., if expanded { 62. * n as f32 } else { 82. });
                if expanded {
                    self.s.wheel_area = Some(r)
                }
                for (i, item) in items
                    .iter()
                    .skip(if expanded {
                        self.s.scroll.min(self.s.limit)
                    } else {
                        0
                    })
                    .take(n)
                    .enumerate()
                    .rev()
                {
                    let indent = if expanded { 0. } else { i as f32 * 8. };
                    let row = r.sub(
                        indent,
                        i as f32 * if expanded { 62. } else { 10. },
                        r.width - indent * 2.,
                        54.,
                    );
                    self.c.panel(row, 10., true);
                    if !expanded && i != 0 {
                        continue;
                    }
                    self.hit(row, click("activate"));
                    self.c.label(
                        row.sub(14., 0., row.width - 116., 54.),
                        text(item, "message", ""),
                    );
                    if let Some(undo) = item["undoLabel"].as_str() {
                        self.button(
                            row.sub(row.width - 100., 10., 54., 34.),
                            undo,
                            "ghost",
                            emit("dismiss", json!({"id":item["id"],"undo":true})),
                        )
                    }
                    self.button(
                        row.sub(row.width - 40., 10., 32., 34.),
                        "×",
                        "ghost",
                        emit("dismiss", item["id"].clone()),
                    );
                }
                self.button(
                    r.sub(r.width / 2. - 16., r.height + 6., 32., 30.),
                    "+",
                    "secondary",
                    click("advance"),
                )
            }
            ActionConfirm => {
                let r = self.area(measure(title, 14.) + 52., 42.);
                self.button(r, title, "secondary", Intent::Hold);
                if let Some(start) = self.s.hold {
                    if self.s.reduced {
                        self.c.border(r, 6., primary);
                        return;
                    }
                    let q = start.elapsed().as_secs_f32() * 1000. / num(p, "holdMs", 900.).max(1.);
                    self.c.round(
                        r.sub(0., 0., r.width * q.min(1.), r.height),
                        6.,
                        primary.alpha(0.32),
                    )
                }
            }
            AnimatedTimeline => {
                let steps = array(p, "steps");
                let r = self.area(440., 84.);
                self.hit(r, click("advance"));
                let w = r.width / steps.len().max(1) as f32;
                let current = num(p, "current", 0.);
                let progress = current * f + num(&self.s.previous, "current", current) * (1. - f);
                for (i, step) in steps.iter().enumerate() {
                    let b = r.sub(i as f32 * w, 0., w, 42.);
                    let x = b.cx();
                    let y = b.cy();
                    if i + 1 < steps.len() {
                        self.c.round(rect(x, y - 1., w, 2.), 1., t.border);
                        self.c.round(
                            rect(x, y - 1., w * (progress - i as f32).clamp(0., 1.), 2.),
                            1.,
                            primary,
                        )
                    }
                    self.c.circle(
                        x,
                        y,
                        13.,
                        if i as f32 <= current {
                            primary
                        } else {
                            t.surface
                        },
                    );
                    if (i as f32) < current {
                        controls::check(self.c, b, t.surface)
                    } else {
                        self.c.center(b, &(i + 1).to_string())
                    }
                    self.c.text(b.row(42., 26.), label(step), 13., t.text, true)
                }
            }
            CompareSlider => {
                let r = self.area(320., 180.);
                self.hit(r, Intent::Slider);
                landscape(self.c, r, controls::ratio(p))
            }
            StatusBeacon => {
                let state = text(p, "status", "offline");
                let r = self.area(measure(state, 14.) + 42., 34.);
                self.hit(r, click("advance"));
                let ink = match state {
                    "online" => Color(0.09, 0.72, 0.49, 1.),
                    "connecting" => primary,
                    "error" => t.danger,
                    _ => t.text.alpha(0.4),
                };
                if state == "connecting" && !self.s.reduced {
                    self.c.circle(
                        r.x + 14.,
                        r.cy(),
                        6. + 10. * phase.fract(),
                        ink.alpha(0.4 * (1. - phase.fract())),
                    )
                }
                self.c.circle(r.x + 14., r.cy(), 6., ink);
                self.c.label(r.sub(32., 0., r.width - 32., 34.), state)
            }
            CompletionBurst => {
                let r = self.area(measure(title, 14.) + 40., 36.);
                self.button(r, title, "primary", click("advance"));
                let n = num(p, "count", 16.).clamp(1., 100.) as usize;
                if elapsed < 0.7 {
                    for i in 0..n {
                        let a = TAU * i as f32 / n as f32;
                        let d = 26. + elapsed * 156.;
                        self.c.circle(
                            r.cx() + a.cos() * d,
                            r.cy() + a.sin() * d + elapsed * elapsed * 85.,
                            3.,
                            [primary, t.danger, t.primary_action][i % 3].alpha(1. - elapsed / 0.7),
                        )
                    }
                }
            }
            _ => unreachable!(),
        }
    }
}
// Storybook uses the same landscape through a grayscale filter on the left.
fn landscape(c: &mut Canvas, r: Rect, f: f32) {
    let x = r.x + r.width * f;
    let t = c.t;
    c.round(r, 0., color("#8cd9fe", t.surface));
    c.circle(
        r.x + r.width * 232. / 320.,
        r.y + 59.,
        31.,
        color("#fff1ce", t.surface),
    );
    for (hex, pts) in [
        (
            "#318299",
            [
                (0., 146.),
                (65., 50.),
                (155., 135.),
                (210., 90.),
                (320., 162.),
            ],
        ),
        (
            "#134357",
            [
                (0., 95.),
                (81., 134.),
                (136., 80.),
                (257., 149.),
                (320., 112.),
            ],
        ),
    ] {
        let mut points = pts
            .map(|(a, b)| (r.x + a * r.width / 320., r.y + b))
            .to_vec();
        points.extend([(r.right(), r.bottom()), (r.x, r.bottom())]);
        c.line(&points, 0., color(hex, t.surface))
    }
    let scale = c.pixels.width() as f32 / c.area.width;
    let width = c.pixels.width() as usize;
    for row in c
        .pixels
        .data_mut()
        .chunks_exact_mut(width * 4)
        .skip((r.y * scale) as usize)
        .take((r.height * scale) as usize)
    {
        for px in row
            .as_chunks_mut::<4>()
            .0
            .iter_mut()
            .take((x * scale) as usize)
            .skip((r.x * scale) as usize)
        {
            let gray =
                (0.2126 * px[0] as f32 + 0.7152 * px[1] as f32 + 0.0722 * px[2] as f32) as u8;
            px[..3].fill(gray)
        }
    }
    c.round(rect(x - 1., r.y, 2., r.height), 0., t.surface);
    c.circle(x, r.cy(), 15., t.surface);
    c.center(rect(x - 15., r.cy() - 15., 30., 30.), "↔");
}
