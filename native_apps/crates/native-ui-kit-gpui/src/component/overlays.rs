use super::*;
impl NativeComponent {
    pub(super) fn overlay(&self, w: &Window, cx: &Cx) -> Div {
        let t = self.theme;
        let heading = self.get("heading", &self.get("title", ""));
        let desc = self.get("description", "");
        let opened = self.open();
        let close = || {
            self.click(
                center().size(px(26.)).rounded_md().child("×"),
                "close",
                "close",
                Value::Null,
                cx,
            )
        };
        match self.kind {
            Tooltip => {
                let placement = self.get("placement", "top");
                let left = placement == "left" || placement == "top";
                let bubble = || {
                    div()
                        .rounded_md()
                        .bg(rgb(t.text))
                        .text_color(rgb(t.surface))
                        .px_3()
                        .py_1()
                        .text_size(px(13.))
                        .shadow_md()
                        .child(self.get("content", ""))
                };
                div().child(
                    row()
                        .when(matches!(placement.as_str(), "top" | "bottom"), |d| {
                            d.flex_col()
                        })
                        .when(opened && left, |d| d.child(bubble()))
                        .child(self.button(
                            "target",
                            self.get("label", "Hover"),
                            "secondary",
                            "activate",
                            cx,
                        ))
                        .when(opened && !left, |d| d.child(bubble()))
                        .id("tooltip-hover")
                        .on_hover(cx.listener(|s, hover: &bool, _, cx| {
                            s.hovered = hover.then_some(0);
                            if !hover {
                                s.send("close", Value::Null, cx)
                            } else if !s.open() {
                                let delay = s.num("delay", 250.).max(0.) as u64;
                                cx.spawn(async move |weak, cx| {
                                    gpui::Timer::after(std::time::Duration::from_millis(delay))
                                        .await;
                                    weak.update(cx, |s, cx| {
                                        if s.hovered.is_some() && !s.open() {
                                            s.send("open", Value::Null, cx)
                                        }
                                    })
                                    .ok();
                                })
                                .detach()
                            }
                        })),
                )
            }
            MenuDivider => div().w(px(206.)).py_2().child(self.line()),
            MenuItem => self.activate(
                row()
                    .w(px(194.))
                    .h(px(32.))
                    .px_3()
                    .rounded_md()
                    .when(self.yes("danger"), |d| d.text_color(rgb(t.danger)))
                    .child(self.get("label", "")),
                cx,
            ),
            Disclosure | ExpandableCard => {
                let expanded = if self.kind == Disclosure {
                    opened
                } else {
                    self.yes("expanded")
                };
                self.panel()
                    .w(px(340.))
                    .child(
                        self.click(
                            row()
                                .p_1()
                                .rounded_md()
                                .justify_between()
                                .child(title(heading))
                                .child(if expanded { "⌃" } else { "⌄" }),
                            "summary",
                            "activate",
                            Value::Null,
                            cx,
                        ),
                    )
                    .when(expanded, |d| {
                        d.child(self.line()).child(div().p_1().child(desc))
                    })
            }
            _ if !opened => div().child(self.button(
                "open",
                if heading.is_empty() {
                    self.get("label", "Open")
                } else {
                    heading
                },
                "secondary",
                "activate",
                cx,
            )),
            Menu => {
                let mut menu = self.panel().w(px(208.)).gap_1().p_1().shadow_md();
                for (i, item) in list(&self.props["items"]).iter().enumerate() {
                    if i > 0 {
                        menu = menu.child(self.line())
                    }
                    let base = row()
                        .px_3()
                        .h(px(32.))
                        .rounded_md()
                        .when(self.cursor == i && !flag(&item["disabled"]), |d| {
                            d.bg(rgb(self.tint()))
                        })
                        .child(label(item));
                    let value = key(item);
                    menu = if flag(&item["disabled"]) {
                        menu.child(base.opacity(0.45))
                    } else {
                        menu.child(
                            base.id(("entry", i))
                                .cursor_pointer()
                                .hover(move |d| d.bg(rgb(t.surface_muted)))
                                .on_click(cx.listener(move |s, _, _, cx| {
                                    s.send("gt-click", value.clone(), cx);
                                    s.send("close", json!("select"), cx)
                                })),
                        )
                    };
                }
                menu
            }
            PopupSurface => self
                .panel()
                .w(px(260.))
                .shadow_lg()
                .child(row().justify_between().child(desc).child(close())),
            Drawer | Dialog => {
                let viewport = w.viewport_size();
                let drawer = self.kind == Drawer;
                let pos = self.get("position", "right");
                let side = matches!(pos.as_str(), "left" | "right");
                let width = self
                    .get("width", "320px")
                    .trim_end_matches("px")
                    .parse::<f32>()
                    .unwrap_or(320.)
                    .max(120.);
                let panel = self
                    .panel()
                    .p_5()
                    .gap_4()
                    .shadow_lg()
                    .w(px(if drawer { width } else { 380. }))
                    .max_w_full()
                    .max_h_full()
                    .when(drawer, |d| {
                        d.rounded_none()
                            .when(side, |d| d.h_full())
                            .when(!side, |d| d.w_full())
                    })
                    .child(
                        row()
                            .justify_between()
                            .child(title(heading).text_size(px(17.)))
                            .child(close()),
                    )
                    .child(div().when(drawer && side, |d| d.flex_1()).child(desc))
                    .child(row().justify_end().child(self.button(
                        "done",
                        self.get("actionLabel", "Close"),
                        "primary",
                        "close",
                        cx,
                    )))
                    .id("surface")
                    .on_click(|_, _, cx| cx.stop_propagation());
                div().child(
                    center()
                        .w(viewport.width)
                        .h(viewport.height)
                        .when(
                            self.props[if drawer { "overlay" } else { "modal" }] != false,
                            |d| d.bg(t.overlay),
                        )
                        .when(drawer, |d| match pos.as_str() {
                            "left" => d.justify_start(),
                            "top" => d.items_start(),
                            "bottom" => d.items_end(),
                            _ => d.justify_end(),
                        })
                        .id("mask")
                        .on_click(cx.listener(|s, _, _, cx| s.send("close", json!("mask"), cx)))
                        .child(panel),
                )
            }
            _ => unreachable!(),
        }
    }
}
