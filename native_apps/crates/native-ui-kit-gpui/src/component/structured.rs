use super::*;
impl NativeComponent {
    fn reorder(&self, cx: &Cx) -> Div {
        let t = self.theme;
        let items = list(&self.props["items"]);
        column()
            .w(px(280.))
            .children(items.iter().enumerate().map(|(i, item)| {
                row()
                    .id(("drag", i))
                    .debug_selector(|| format!("#drag-{i}"))
                    .cursor_pointer()
                    .rounded_md()
                    .border_1()
                    .p_2()
                    .bg(rgb(t.surface))
                    .border_color(rgb(if self.drag == Some(i) || self.cursor == i {
                        t.primary
                    } else {
                        t.border
                    }))
                    .child("⠿")
                    .child(string(&item["icon"]))
                    .child(div().flex_1().child(label(item)))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |s, _, _, cx| {
                            s.drag = Some(i);
                            s.cursor = i;
                            cx.notify()
                        }),
                    )
                    .on_mouse_up(
                        MouseButton::Left,
                        cx.listener(move |s, _, _, cx| {
                            if let Some(from) = s.drag.take() {
                                s.cursor = i;
                                s.send("reorder", json!({"from":from,"to":i}), cx)
                            }
                        }),
                    )
            }))
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|s, _, _, cx| {
                    s.drag = None;
                    cx.notify()
                }),
            )
    }
    fn toasts(&self, cx: &Cx) -> Div {
        let expanded = self.yes("expanded");
        let items = list(&self.props["items"]);
        let mut stack = column().w(px(316.));
        for (i, item) in items
            .iter()
            .take(if expanded { items.len() } else { 1 })
            .enumerate()
        {
            let toast = row()
                .child(div().flex_1().child(label(item)))
                .when_some(item["undoLabel"].as_str(), |d, s| {
                    d.child(self.click(
                        div().child(s.to_owned()),
                        format!("undo-{i}"),
                        "dismiss",
                        json!({"id":key(item),"undo":true}),
                        cx,
                    ))
                })
                .child(self.click(
                    center().size(px(24.)).child("×"),
                    format!("dismiss-{i}"),
                    "dismiss",
                    key(item),
                    cx,
                ));
            stack = stack.child(self.panel().shadow_md().child(toast));
        }
        stack.child(
            row()
                .justify_end()
                .when(items.len() > 1, |d| {
                    d.child(self.button(
                        "expand",
                        format!("{} {}", items.len(), if expanded { "⌃" } else { "⌄" }),
                        "ghost",
                        "activate",
                        cx,
                    ))
                })
                .child(self.button("add", "+".into(), "secondary", "advance", cx)),
        )
    }
    pub(super) fn structured(&self, cx: &Cx) -> Div {
        let t = self.theme;
        match self.kind {
            TagChip => {
                let c = color(&self.get("color", "")).unwrap_or(t.primary);
                row()
                    .px_3()
                    .py_1()
                    .rounded_full()
                    .bg(rgb(mix(
                        t.surface,
                        c,
                        if self.yes("subtle") { 0.07 } else { 0.16 },
                    )))
                    .text_color(rgb(mix(t.text, c, 0.52)))
                    .child(div().size(px(7.)).rounded_full().bg(rgb(c)))
                    .child(self.get("label", ""))
                    .when(self.yes("removable"), |d| {
                        d.child(self.click(
                            center().size(px(18.)).rounded_full().child("×"),
                            "remove",
                            "remove",
                            Value::Null,
                            cx,
                        ))
                    })
            }
            Link => self.activate(
                div()
                    .underline()
                    .text_color(rgb(t.primary))
                    .child(self.get("label", &self.get("href", ""))),
                cx,
            ),
            FileIcon => {
                let name = self.get("name", "");
                let ext = name
                    .rsplit_once(".")
                    .map(|(_, s)| s.to_uppercase())
                    .unwrap_or_default();
                if self.yes("isDir") {
                    column()
                        .gap_0()
                        .child(div().w(px(24.)).h(px(8.)).rounded_t_md().bg(rgb(t.primary)))
                        .child(
                            div()
                                .w(px(58.))
                                .h(px(40.))
                                .rounded_md()
                                .bg(rgb(t.primary_action)),
                        )
                } else {
                    center()
                        .w(px(52.))
                        .h(px(64.))
                        .rounded_md()
                        .border_1()
                        .border_color(rgb(t.primary))
                        .bg(rgb(self.tint()))
                        .flex_col()
                        .gap_1()
                        .child(
                            title(if ext == "JSON" { "{ }" } else { "≡" }.into())
                                .text_size(px(22.)),
                        )
                        .child(self.subtle(ext))
                }
            }
            Tree | TreeNodeItem => self.tree_view(cx),
            TransferBox => self.transfer_box(cx),
            ReorderList => self.reorder(cx),
            ToastStack => self.toasts(cx),
            _ => unreachable!(),
        }
    }
}
