use super::*;
impl Ui<'_> {
    pub(super) fn control(&mut self) {
        let p = self.p;
        let t = self.c.t;
        let h = self.height();
        let title = text(p, "label", text(p, "text", text(p, "value", "")));
        let w = measure(title, 14.);
        match self.k {
            Button | IconButton => {
                let icon = self.k == IconButton;
                let label = if icon {
                    text(p, "icon", "+")
                } else if title.is_empty() {
                    "Button"
                } else {
                    title
                };
                let width = if p["block"] == true {
                    self.c.area.width
                } else if icon {
                    h
                } else {
                    measure(label, 14.5) + h - 8.
                };
                self.button(
                    self.area(width, h),
                    label,
                    text(p, "variant", if icon { "ghost" } else { "primary" }),
                    click("activate"),
                );
            }
            Text => self.c.text(
                self.area(w.max(80.), h),
                title,
                14.,
                if p["tone"] == "muted" {
                    t.text.alpha(0.6)
                } else {
                    t.text
                },
                true,
            ),
            Checkbox | Radio | Switch => {
                let size = if self.k == Switch { 40. } else { 18. };
                let r = self.area(size + if w > 0. { w + 9. } else { 0. }, h);
                let hover = self.hit(r, click("activate"));
                let checked = p["checked"] == true;
                let mixed = p["indeterminate"] == true;
                if self.k == Switch {
                    self.switch(r.sub(0., 0., size, h), checked)
                } else {
                    let box_r = r.sub(0., (r.height - 18.) / 2., 18., 18.);
                    let radio = self.k == Radio;
                    let rad = if radio { 9. } else { 4. };
                    self.c.round(
                        box_r,
                        rad,
                        if (checked || mixed) && !radio {
                            t.primary
                        } else {
                            t.surface
                        },
                    );
                    self.c.border(
                        box_r,
                        rad,
                        if checked || mixed || hover {
                            t.primary
                        } else {
                            t.text.alpha(0.34)
                        },
                    );
                    if radio && checked {
                        self.c.circle(box_r.cx(), box_r.cy(), 5., t.primary)
                    } else if mixed {
                        self.c.round(box_r.center(10., 2.), 1., t.surface)
                    } else if checked {
                        check(self.c, box_r, Color(1., 1., 1., 1.))
                    }
                }
                self.c.label(r.sub(size + 9., 0., w + 1., h), title);
            }
            Tabs => {
                let items = array(p, "items");
                let segmented = p["variant"] == "segmented";
                let n = items.len().max(1) as f32;
                let r = self.area(
                    if p["stretch"] == true {
                        self.c.area.width
                    } else {
                        items
                            .iter()
                            .map(|v| measure(label(v), 14.) + 32.)
                            .sum::<f32>()
                            .max(120.)
                    },
                    h,
                );
                if segmented {
                    self.c.round(r, 8., t.border)
                } else {
                    self.c.round(r.row(h - 1., 1.), 0., t.border)
                }
                let mut x = r.x;
                let total = items
                    .iter()
                    .map(|v| measure(label(v), 14.) + 32.)
                    .sum::<f32>();
                for item in items {
                    let width = if p["stretch"] == true {
                        r.width / n
                    } else {
                        (measure(label(item), 14.) + 32.) * r.width / total
                    };
                    let b = rect(x, r.y, width, h);
                    x += width;
                    let active = option(item) == p["value"];
                    let enabled = item["disabled"] != true;
                    let hot = enabled && self.hit(b, emit("change", option(item)));
                    if segmented && active {
                        self.c.round(b.inset(3.), 6., t.surface)
                    } else if hot {
                        self.c.round(b.inset(3.), 6., t.primary.alpha(0.08))
                    }
                    if !segmented && active {
                        self.c.round(b.row(h - 2., 2.), 1., t.primary)
                    }
                    self.c.text(
                        b.inset(2.),
                        label(item),
                        14.,
                        if !enabled {
                            t.text.alpha(0.34)
                        } else if active {
                            t.primary
                        } else {
                            t.text
                        },
                        true,
                    );
                }
            }
            Range | SliderField => {
                let field = self.k == SliderField;
                let r = self.area(320., if field { 68. } else { 32. });
                let v = num(p, "value", 0.);
                if field {
                    self.c.label(r.row(0., 24.), title);
                    let out = format!("{}{}", v, text(p, "unit", ""));
                    let out = text(p, "valueText", &out);
                    let width = measure(out, 14.);
                    self.c
                        .label(r.sub(r.width - width, 0., width + 1., 24.), out)
                }
                let track = r.row(r.height - 32., 32.).inset(8.);
                let hot = self.hit(track, Intent::Slider);
                let fraction = ratio(p);
                let bar = track.center(track.width, 6.);
                self.c.round(bar, 3., t.border);
                self.c
                    .round(rect(bar.x, bar.y, bar.width * fraction, 6.), 3., t.primary);
                let x = bar.x + bar.width * fraction;
                if hot {
                    self.c.circle(x, bar.cy(), 13., t.primary.alpha(0.18))
                }
                self.c.circle(x, bar.cy(), 8., t.primary);
                self.c.circle(x, bar.cy(), 5., t.surface)
            }
            Link => {
                let r = self.area(w + 2., 28.);
                if self.hit(r, click("activate")) || p["underline"] == true {
                    self.c.round(r.row(23., 1.), 0., t.primary)
                }
                self.c.text(r, title, 14., t.primary, true)
            }
            TagChip => {
                let remove = p["removable"] == true;
                let r = self.area(w + if remove { 44. } else { 24. }, 28.);
                let ink = color(text(p, "color", ""), t.primary);
                self.c.round(
                    r,
                    14.,
                    ink.alpha(if p["subtle"] == true { 0.06 } else { 0.14 }),
                );
                self.c.border(r, 14., ink.alpha(0.3));
                self.c
                    .text(r.sub(11., 0., w + 1., 28.), title, 14., ink, false);
                if remove {
                    self.button(
                        r.sub(r.width - 26., 2., 22., 24.),
                        "×",
                        "ghost",
                        click("remove"),
                    )
                }
            }
            FileIcon if p["isDir"] == true => {
                let r = self.area(48., 36.);
                self.c.round(r.sub(0., 0., 22., 14.), 4., t.primary);
                self.c.round(r.row(7., 29.), 5., t.primary_action);
            }
            FileIcon => file_icon(self.c, self.area(48., 56.), text(p, "name", "")),
            FileInput => {
                let names = array(p, "value")
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(", ");
                let name = text(p, "value", &names);
                let label = text(p, "actionLabel", text(p, "label", "Choose file"));
                let r = self.area(measure(label, 14.) + 40., 36.);
                self.button(r, label, "secondary", Intent::PickFile);
                self.c.center(r.sub(-70., 42., r.width + 140., 24.), name)
            }
            _ => unreachable!(),
        }
    }
    pub(super) fn switch(&mut self, r: Rect, checked: bool) {
        let t = self.c.t;
        let track = r.center(40., 22.);
        let old = self.s.previous["checked"].as_bool().unwrap_or(checked) as u8 as f32;
        let f = old + (checked as u8 as f32 - old) * self.s.transition();
        self.c.round(
            track,
            11.,
            if checked {
                t.primary
            } else {
                t.text.alpha(0.24)
            },
        );
        self.c.circle(
            track.x + 11. + 18. * f,
            track.cy(),
            8.,
            Color(1., 1., 1., 1.),
        );
    }
}
pub(super) fn ratio(p: &Value) -> f32 {
    let low = num(p, "min", 0.);
    ((num(p, "value", 0.) - low) / (num(p, "max", 100.) - low).max(f32::EPSILON)).clamp(0., 1.)
}
pub(super) fn check(c: &mut Canvas, r: Rect, ink: Color) {
    c.line(
        &[
            (r.cx() - 5., r.cy()),
            (r.cx() - 1., r.cy() + 4.),
            (r.cx() + 5., r.cy() - 4.),
        ],
        2.,
        ink,
    )
}
pub(super) fn file_icon(c: &mut Canvas, r: Rect, name: &str) {
    let ext = name.rsplit_once('.').map(|(_, s)| s).unwrap_or("");
    let t = c.t;
    let ink = match ext {
        "json" | "js" => Color(0.91, 0.59, 0.12, 1.),
        "png" | "svg" | "jpg" => Color(0.1, 0.7, 0.52, 1.),
        _ => t.primary,
    };
    let (x, y, a, b) = (r.x, r.y, r.right(), r.bottom());
    let d = r.width * 0.33;
    c.line(
        &[(x, y), (a - d, y), (a, y + d), (a, b), (x, b), (x, y)],
        1.5,
        ink,
    );
    c.line(&[(a - d, y), (a - d, y + d), (a, y + d)], 0., ink);
    c.text(
        r.row(r.height * 0.34, r.height * 0.55),
        if ext == "json" { "{ }" } else { ext },
        r.width * 0.34,
        ink,
        true,
    )
}
