use super::*;
impl NativeComponent {
    pub(super) fn button(
        &self,
        id: &'static str,
        label: String,
        variant: &str,
        action: &'static str,
        cx: &Cx,
    ) -> Stateful<Div> {
        let t = self.theme;
        let (bg, fg, border, hover) = match variant {
            "primary" => (
                t.primary_action,
                t.action_text,
                t.primary_action,
                t.primary_action_hover,
            ),
            "danger" => (
                mix(t.surface, t.danger, 0.1),
                t.danger,
                mix(t.surface, t.danger, 0.25),
                mix(t.surface, t.danger, 0.18),
            ),
            "ghost" => (t.background, t.text, t.background, self.tint()),
            _ => (t.surface_muted, t.text, t.border, self.tint()),
        };
        let focused = self.yes("active");
        let icon = self.kind == IconButton;
        let h = if matches!(self.kind, Button | IconButton) {
            self.height()
        } else {
            30.
        };
        let base = center()
            .h(px(h))
            .px(px(if icon { 0. } else { h - 22. }))
            .gap_2()
            .rounded(px(6.))
            .border_1()
            .font_weight(FontWeight::SEMIBOLD)
            .bg(rgb(if focused { hover } else { bg }))
            .border_color(rgb(if focused { t.primary } else { border }))
            .text_color(rgb(fg))
            .when(icon && self.props["shape"] == "circle", |d| {
                d.rounded_full()
            })
            .when(icon, |d| d.w(px(h)).text_size(px(20.)))
            .when(
                !icon && self.kind == Button && !self.props["icon"].is_null(),
                |d| d.child(self.get("icon", "")),
            )
            .child(label);
        self.click_with_hover(base, id, action, Value::Null, hover, cx)
            .when(!self.disabled(), |d| {
                d.in_focus(move |d| d.border_color(rgb(t.primary)))
            })
    }
    pub(super) fn actions(&self, w: &mut Window, cx: &Cx) -> Div {
        let t = self.theme;
        let heading = self.get("heading", &self.get("title", ""));
        let desc = self.get("description", &self.get("content", ""));
        let action = |fallback| {
            self.button(
                "action",
                self.get("actionLabel", fallback),
                "secondary",
                "activate",
                cx,
            )
        };
        match self.kind {
            Text => div()
                .when(self.props["tone"] == "muted", |d| {
                    d.text_color(rgb(t.muted))
                })
                .child(self.get("value", &self.get("text", &self.get("label", "GuYanTools")))),
            Button | IconButton => {
                let icon = self.kind == IconButton;
                div().when(self.yes("block"), |d| d.w(px(320.))).child(
                    self.button(
                        "press",
                        if icon {
                            self.get("icon", "+")
                        } else {
                            self.get("label", "Save changes")
                        },
                        &self.get("variant", if icon { "secondary" } else { "primary" }),
                        "activate",
                        cx,
                    )
                    .when(self.yes("block"), |d| d.w_full())
                    .when(self.focus.is_focused(w), |d| d.border_color(rgb(t.primary))),
                )
            }
            Card => {
                let pad = match self.props["padding"].as_str() {
                    Some("none") => 0.,
                    Some("sm") => 8.,
                    Some("lg") => 24.,
                    _ => 16.,
                };
                let card = self
                    .panel()
                    .w(px(320.))
                    .p(px(pad))
                    .rounded(px(match self.props["radius"].as_str() {
                        Some("none") => 0.,
                        Some("sm") => 6.,
                        Some("lg") => 14.,
                        _ => 8.,
                    }))
                    .when(self.props["bordered"] == false, |d| d.border_0())
                    .when(self.props["variant"] == "elevated", |d| d.shadow_md())
                    .when(self.props["variant"] == "muted", |d| {
                        d.bg(rgb(t.surface_muted))
                    })
                    .child(title(self.get("header", &heading)))
                    .child(div().child(desc))
                    .when_some(self.props["footer"].as_str(), |d, s| {
                        d.child(self.line()).child(self.subtle(s.into()))
                    });
                if self.yes("interactive") {
                    self.activate(card, cx)
                } else {
                    card.when(self.yes("hoverable"), |d| {
                        d.hover(move |d| d.border_color(rgb(t.primary)).shadow_sm())
                    })
                }
            }
            EmptyState | StateCard => {
                let loading = self.props["state"] == "loading";
                let error = self.props["state"] == "error";
                if loading && !self.reduced_motion() {
                    w.request_animation_frame()
                }
                let mark = if loading && self.reduced_motion() {
                    "◐"
                } else if loading {
                    ["◐", "◓", "◑", "◒"][(self.started.elapsed().as_millis() / 150 % 4) as usize]
                } else if error {
                    "!"
                } else {
                    "◇"
                };
                self.panel()
                    .w(px(340.))
                    .p_6()
                    .when(self.yes("compact"), |d| d.p_3().gap_1())
                    .items_center()
                    .child(
                        center()
                            .size(px(44.))
                            .rounded_full()
                            .bg(rgb(self.tint()))
                            .text_size(px(26.))
                            .text_color(rgb(if error { t.danger } else { t.primary }))
                            .child(mark),
                    )
                    .child(title(heading))
                    .child(self.subtle(desc))
                    .when(
                        self.kind == EmptyState || self.props["actionLabel"].is_string(),
                        |d| d.child(action("Create")),
                    )
            }
            PanelHeader | SettingRow => {
                let setting = self.kind == SettingRow;
                row()
                    .w(px(400.))
                    .max_w_full()
                    .p_3()
                    .gap_3()
                    .when(!setting || self.props["bordered"] != false, |d| {
                        d.border_b_1()
                    })
                    .border_color(rgb(t.border))
                    .child(
                        column()
                            .flex_1()
                            .gap_1()
                            .child(title(if setting {
                                self.get("label", "")
                            } else {
                                heading
                            }))
                            .child(self.subtle(
                                self.get(if setting { "hint" } else { "subtitle" }, &desc),
                            )),
                    )
                    .when(setting, |d| {
                        d.child(self.subtle(string(&self.props["value"])))
                            .child(self.toggle(cx))
                    })
                    .when(!setting, |d| d.child(action("Add")))
            }
            Toolbar => row()
                .w(px(400.))
                .justify_between()
                .bg(rgb(t.surface))
                .rounded_md()
                .border_1()
                .border_color(rgb(t.border))
                .p(px(if self.props["density"] == "compact" {
                    6.
                } else {
                    12.
                }))
                .when(self.yes("wrap"), |d| d.flex_wrap())
                .children(
                    list(&self.props["items"])
                        .iter()
                        .enumerate()
                        .map(|(i, item)| {
                            let button = center()
                                .h(px(30.))
                                .px_3()
                                .rounded_md()
                                .bg(rgb(t.surface_muted))
                                .border_1()
                                .border_color(rgb(t.border))
                                .child(label(item));
                            if flag(&item["disabled"]) {
                                button.opacity(0.45).into_any_element()
                            } else {
                                self.click(
                                    button,
                                    format!("toolbar-{i}"),
                                    "activate",
                                    key(item),
                                    cx,
                                )
                                .into_any_element()
                            }
                        }),
                ),
            Scrollbar => self.scroll_area(w, cx),
            _ => unreachable!(),
        }
    }
}
