use super::*;

impl NativeComponent {
    fn transfer_blocked(&self, item: &Value, target: bool) -> bool {
        flag(&item["disabled"])
            || flag(&item["locked"])
            || (!target && list(&self.props["modelValue"]).contains(&item["key"]))
    }
    fn transfer_items(&self, target: bool) -> Vec<&Value> {
        let selected = list(&self.props["modelValue"]);
        let items = list(&self.props["items"]);
        if target {
            // Drag indices follow the same valid, unique key order as the shared gallery.
            let mut seen = std::collections::HashSet::new();
            selected
                .iter()
                .filter(|id| seen.insert(*id))
                .filter_map(|id| items.iter().find(|v| v["key"] == *id))
                .collect()
        } else {
            items.iter().collect()
        }
    }
    fn transfer_drop(&mut self, target: bool, to: Option<usize>, cx: &mut Cx) {
        let Some(origin) = self.drag.take() else {
            return;
        };
        let from_target = origin == 1;
        let selected = self.transfer_items(true);
        let id = self.active_key.clone();
        let from = selected.iter().position(|item| item["key"] == id);
        if from_target != from.is_some()
            || !self
                .transfer_items(from_target)
                .iter()
                .any(|v| v["key"] == id && !self.transfer_blocked(v, from_target))
        {
            return;
        }
        if target != from_target {
            self.send("transfer", id, cx)
        } else if let (Some(from), Some(to)) = (from, to) {
            if from != to && to < selected.len() {
                self.send("transfer-move", json!({"from":from,"to":to}), cx)
            }
        }
        cx.notify();
    }
    pub(super) fn transfer_key(&mut self, e: &KeyDownEvent, cx: &mut Cx) -> bool {
        let k = e.keystroke.key.as_str();
        if !matches!(
            k,
            "enter" | "space" | "home" | "end" | "left" | "right" | "up" | "down" | "delete"
        ) {
            return false;
        }
        let target = list(&self.props["modelValue"]).contains(&self.active_key);
        let side = match k {
            "left" => false,
            "right" => true,
            _ => target,
        };
        let rows = self.transfer_items(side);
        let keys = rows
            .iter()
            .filter(|v| !self.transfer_blocked(v, side))
            .map(|v| v["key"].clone())
            .collect::<Vec<_>>();
        if keys.is_empty() {
            return true;
        }
        let index = keys.iter().position(|id| id == &self.active_key);
        let current = index.unwrap_or(0);
        if side && e.keystroke.modifiers.alt && matches!(k, "up" | "down") {
            if let Some(i) = rows
                .iter()
                .position(|v| v["key"] == self.active_key && !self.transfer_blocked(v, side))
            {
                if k == "up" && i > 0 || k == "down" && i + 1 < rows.len() {
                    self.send(
                        if k == "up" {
                            "transfer-up"
                        } else {
                            "transfer-down"
                        },
                        self.active_key.clone(),
                        cx,
                    )
                }
            }
            return true;
        }
        let next = match k {
            "end" => keys.len() - 1,
            "home" | "left" | "right" => 0,
            "up" => current.saturating_sub(1),
            "down" if index.is_some() => (current + 1).min(keys.len() - 1),
            _ => current,
        };
        self.active_key = keys[next].clone();
        if matches!(k, "enter" | "space") || k == "delete" && side {
            self.send("transfer", self.active_key.clone(), cx)
        }
        cx.notify();
        true
    }
    fn transfer_list(&self, target: bool, items: &[&Value], cx: &Cx) -> Div {
        let t = self.theme;
        let (name, fallback, empty, default_empty, selector) = if target {
            (
                "targetTitle",
                "已选择",
                "targetEmptyText",
                "暂无选择项",
                "target",
            )
        } else {
            (
                "sourceTitle",
                "可选项",
                "sourceEmptyText",
                "暂无可选项",
                "source",
            )
        };
        let mut body = column()
            .gap_1()
            .id(selector)
            .debug_selector(|| format!("#{selector}"))
            .h(px(208.))
            .overflow_y_scroll()
            .when(items.is_empty(), |d| {
                d.child(self.subtle(self.get(empty, default_empty)))
            })
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(move |s, _, _, cx| s.transfer_drop(target, None, cx)),
            );
        for (index, item) in items.iter().enumerate() {
            let id = item["key"].clone();
            let name = string(&id);
            let selected_source = !target && list(&self.props["modelValue"]).contains(&id);
            let active = !selected_source && id == self.active_key;
            let locked = self.transfer_blocked(item, target) || self.disabled();
            let base = row()
                .px_2()
                .gap_1()
                .h(px(42.))
                .flex_none()
                .rounded_md()
                .when(active, |d| d.bg(rgb(self.tint())))
                .child(
                    column()
                        .gap_0()
                        .min_w_0()
                        .flex_1()
                        .child(div().truncate().child(label(item)))
                        .when_some(item["description"].as_str(), |d, text| {
                            d.child(self.subtle(text.to_owned()).truncate())
                        }),
                );
            if locked {
                body = body.child(
                    base.id((selector, index))
                        .debug_selector(|| format!("#{selector}-{name}"))
                        .on_mouse_up(
                            MouseButton::Left,
                            cx.listener(move |s, _, _, cx| {
                                s.transfer_drop(target, Some(index), cx)
                            }),
                        )
                        .opacity(0.55)
                        .child(if selected_source {
                            "已固定"
                        } else if flag(&item["locked"]) {
                            "◆"
                        } else {
                            "−"
                        }),
                );
                continue;
            }
            let picked = id.clone();
            let mut entry = base
                .id((selector, index))
                .debug_selector(|| format!("#{selector}-{name}"))
                .cursor_pointer()
                .hover(move |d| d.bg(rgb(t.surface_muted)))
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(move |s, _, _, cx| {
                        s.active_key = picked.clone();
                        s.drag = Some(usize::from(target));
                        cx.notify()
                    }),
                )
                .on_mouse_up(
                    MouseButton::Left,
                    cx.listener(move |s, _, _, cx| s.transfer_drop(target, Some(index), cx)),
                )
                .on_click(cx.listener({
                    let id = id.clone();
                    move |s, e: &gpui::ClickEvent, _, cx| {
                        if e.click_count() == 2 {
                            s.send("transfer", id.clone(), cx)
                        }
                    }
                }));
            let control = |symbol: &'static str| {
                center()
                    .size(px(21.))
                    .rounded_sm()
                    .text_color(rgb(t.primary))
                    .child(symbol)
            };
            if target {
                for (symbol, action, enabled) in [
                    ("↑", "transfer-up", index > 0),
                    ("↓", "transfer-down", index + 1 < items.len()),
                ] {
                    if enabled {
                        entry = entry.child(self.click(
                            control(symbol),
                            format!("{action}-{name}"),
                            action,
                            id.clone(),
                            cx,
                        ))
                    } else {
                        entry = entry.child(control(symbol).opacity(0.25))
                    }
                }
            }
            entry = entry.child(self.click(
                control(if target { "×" } else { "+" }),
                format!("transfer-{name}"),
                "transfer",
                id,
                cx,
            ));
            body = body.child(entry);
        }
        self.panel()
            .p_2()
            .gap_2()
            .w(px(if target { 228. } else { 205. }))
            .child(
                row()
                    .justify_between()
                    .child(title(self.get(name, fallback)))
                    .child(
                        self.subtle(items.len().to_string())
                            .id(if target {
                                "target-count"
                            } else {
                                "source-count"
                            })
                            .debug_selector(|| format!("#{selector}-count-{}", items.len())),
                    ),
            )
            .child(self.line())
            .child(body)
    }
    pub(super) fn transfer_box(&self, cx: &Cx) -> Div {
        let source = self.transfer_items(false);
        let target = self.transfer_items(true);
        let enabled = |items: &[&Value], side, all| {
            items
                .iter()
                .any(|v| !self.transfer_blocked(v, side) && (all || v["key"] == self.active_key))
        };
        let mut controls = column().w(px(90.));
        for (text, id, action, allowed) in [
            (
                "添加 →",
                "add-one",
                "transfer",
                enabled(&source, false, false),
            ),
            (
                "全部添加",
                "transfer-add-all",
                "transfer-add-all",
                enabled(&source, false, true),
            ),
            (
                "← 移除",
                "remove-one",
                "transfer",
                enabled(&target, true, false),
            ),
            (
                "清空可选",
                "transfer-remove-all",
                "transfer-remove-all",
                enabled(&target, true, true),
            ),
        ] {
            let base = center()
                .h(px(32.))
                .rounded_md()
                .bg(rgb(self.theme.surface))
                .border_1()
                .border_color(rgb(self.theme.border))
                .child(text);
            controls = if allowed {
                controls.child(self.click(
                    base,
                    id,
                    action,
                    if action == "transfer" {
                        self.active_key.clone()
                    } else {
                        Value::Null
                    },
                    cx,
                ))
            } else {
                controls.child(base.opacity(0.4))
            };
        }
        row()
            .gap_3()
            .child(self.transfer_list(false, &source, cx))
            .child(controls)
            .child(self.transfer_list(true, &target, cx))
            .on_mouse_up_out(MouseButton::Left, cx.listener(|s, _, _, _| s.drag = None))
    }
}
