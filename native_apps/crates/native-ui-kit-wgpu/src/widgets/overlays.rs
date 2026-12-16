use super::*;
impl Ui<'_> {
    pub(super) fn overlay(&mut self) {
        let p = self.p;
        let t = self.c.t;
        let heading = text(p, "heading", text(p, "title", ""));
        let description = text(p, "description", "");
        let visible = open(p);
        let title = text(p, "label", heading);
        if matches!(self.k, Menu | Dialog | Drawer | PopupSurface) && !visible {
            let label = if title.is_empty() {
                match self.k {
                    Menu => "Menu",
                    PopupSurface => "Open popup",
                    _ => "Open",
                }
            } else {
                title
            };
            self.button(
                self.area(measure(label, 14.) + 40., 36.),
                label,
                "secondary",
                click("activate"),
            );
            return;
        }
        match self.k {
            Dialog | Drawer => {
                let a = self.c.area;
                let drawer = self.k == Drawer;
                if if drawer {
                    p["overlay"] != false
                } else {
                    p["modal"] != false
                } {
                    self.c.round(a, 0., Color(0.02, 0.08, 0.14, 0.28))
                }
                let r = if drawer {
                    let w = text(p, "width", "")
                        .trim_end_matches("px")
                        .parse::<f32>()
                        .unwrap_or(320.)
                        .clamp(160., a.width.max(160.));
                    let h = a.height.min(248.);
                    match text(p, "position", "right") {
                        "top" => a.row(0., h),
                        "bottom" => a.row(a.height - h, h),
                        "left" => a.sub(0., 0., w, a.height),
                        _ => a.sub(a.width - w, 0., w, a.height),
                    }
                } else {
                    self.area(400., 210.)
                };
                self.popup(r);
                let b = r.inset(20.);
                self.c.text(b.row(0., 32.), heading, 18., t.text, false);
                self.button(
                    b.sub(b.width - 30., 0., 30., 30.),
                    "×",
                    "ghost",
                    emit("close", json!("button")),
                );
                for (i, line) in description.lines().enumerate() {
                    self.c.label(b.row(53. + 24. * i as f32, 24.), line)
                }
                let label = text(p, "actionLabel", "Close");
                let w = measure(label, 14.) + 36.;
                self.button(
                    b.sub(b.width - w, b.height - 36., w, 36.),
                    label,
                    "primary",
                    click("close"),
                );
            }
            Tooltip => {
                let r = self.area(measure(title, 14.) + 30., 30.);
                self.button(r, title, "secondary", click("activate"));
                if visible && !self.disabled() {
                    let msg = text(p, "content", "");
                    let w = measure(msg, 13.) + 24.;
                    let h = 34.;
                    let (dx, dy) = match text(p, "placement", "top") {
                        "bottom" => (0., 1.),
                        "left" => (-1., 0.),
                        "right" => (1., 0.),
                        _ => (0., -1.),
                    };
                    let cx = r.cx() + dx * ((r.width + w) / 2. + 9.);
                    let cy = r.cy() + dy * ((r.height + h) / 2. + 9.);
                    let b = rect(
                        (cx - w / 2.).clamp(4., (self.c.area.width - w - 4.).max(4.)),
                        cy - h / 2.,
                        w,
                        h,
                    );
                    let x = cx - dx * w / 2.;
                    let y = cy - dy * h / 2.;
                    self.c.line(
                        &[
                            (x - dy * 6., y - dx * 6.),
                            (x - dx * 6., y - dy * 6.),
                            (x + dy * 6., y + dx * 6.),
                        ],
                        0.,
                        t.text,
                    );
                    self.c.round(b, 6., t.text);
                    self.c.text(b, msg, 13., t.surface, true);
                }
            }
            Disclosure | ExpandableCard => {
                let expanded = if self.k == Disclosure {
                    visible
                } else {
                    p["expanded"] == true
                };
                let progress = if self.s.previous.is_null() {
                    1.
                } else {
                    self.s.transition()
                };
                let r = self.area(340., 50. + if expanded { 54. * progress } else { 0. });
                self.c.panel(r, 10., false);
                let header = r.row(0., 50.);
                if self.hit(header, click("activate")) {
                    self.c.round(header, 9., t.primary.alpha(0.08))
                }
                self.c.label(header.inset(14.), heading);
                let (x, y) = (header.right() - 22., header.cy());
                let d = if expanded { -2.5 } else { 2.5 };
                self.c
                    .line(&[(x - 5., y - d), (x, y + d), (x + 5., y - d)], 1.6, t.text);
                if expanded && progress > 0.55 {
                    self.c.round(r.row(50., 1.), 0., t.border);
                    self.c
                        .muted(r.sub(14., 54., r.width - 28., 40.), description)
                }
            }
            Menu => {
                let items = array(p, "items");
                let r = self.area(212., 12. + items.len() as f32 * 38.);
                self.popup(r);
                for (i, item) in items.iter().enumerate() {
                    let b = r.inset(6.).row(i as f32 * 38., 36.);
                    if i > 0 {
                        self.c.round(b.row(-1., 1.), 0., t.border)
                    }
                    let disabled = item["disabled"] == true;
                    if !disabled && self.hit(b, emit("activate", item["id"].clone())) {
                        self.c.round(b, 6., t.primary.alpha(0.1))
                    }
                    self.c.text(
                        b.inset(10.),
                        label(item),
                        14.,
                        if disabled {
                            t.text.alpha(0.32)
                        } else if item["danger"] == true {
                            t.danger
                        } else {
                            t.text
                        },
                        false,
                    )
                }
            }
            MenuItem => {
                let r = self.area(200., 36.);
                if self.hit(r, click("activate")) {
                    self.c.round(r, 6., t.primary.alpha(0.1))
                }
                self.c.text(
                    r.inset(8.),
                    title,
                    14.,
                    if p["danger"] == true {
                        t.danger
                    } else {
                        t.text
                    },
                    false,
                )
            }
            MenuDivider => self.c.round(self.area(220., 1.), 0., t.border),
            PopupSurface => {
                let r = self.area(260., 88.);
                self.popup(r);
                self.c.center(r, description)
            }
            _ => unreachable!(),
        }
    }
}
