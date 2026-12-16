use super::*;
impl NativeComponent {
    pub(super) fn toggle(&self, cx: &Cx) -> Div {
        let t = self.theme;
        let checked = self.yes("checked");
        let mixed = self.kind == Checkbox && self.yes("indeterminate");
        let fill = if checked || mixed {
            t.primary_action
        } else {
            t.surface
        };
        let mark = match self.kind {
            Switch | SettingRow => row()
                .w(px(40.))
                .h(px(23.))
                .rounded_full()
                .p(px(3.))
                .bg(rgb(if checked {
                    t.primary_action
                } else {
                    mix(t.surface, t.text, 0.23)
                }))
                .when(checked, |d| d.justify_end())
                .child(
                    div()
                        .size(px(17.))
                        .rounded_full()
                        .bg(rgb(0xffffff))
                        .shadow_sm(),
                ),
            Radio => center()
                .size(px(18.))
                .rounded_full()
                .border_1()
                .border_color(rgb(if checked { t.primary } else { t.muted }))
                .when(checked, |d| {
                    d.child(div().size(px(10.)).rounded_full().bg(rgb(t.primary)))
                }),
            _ => center()
                .size(px(18.))
                .rounded(px(4.))
                .bg(rgb(fill))
                .border_1()
                .border_color(rgb(if checked || mixed { t.primary } else { t.muted }))
                .text_color(rgb(t.action_text))
                .child(if mixed {
                    "−"
                } else if checked {
                    "✓"
                } else {
                    ""
                }),
        };
        self.activate(
            row()
                .rounded_md()
                .p_1()
                .child(mark)
                .when(self.kind != SettingRow, |d| d.child(self.get("label", ""))),
            cx,
        )
    }
    fn choices(&self) -> Vec<&Value> {
        let source = match self.kind {
            FontPicker | Select => "options",
            SuggestInput => "suggestions",
            _ => "items",
        };
        let q = if self.kind == SuggestInput {
            self.get("value", "")
        } else {
            self.get("query", "")
        }
        .to_lowercase();
        list(&self.props[source])
            .iter()
            .filter(|item| q.is_empty() || label(item).to_lowercase().contains(&q))
            .collect()
    }
    pub(super) fn navigate(&mut self, k: &str, cx: &mut Cx) {
        let confirm = matches!(k, "enter" | "space");
        let back = matches!(k, "up" | "left");
        let step = |current: usize, n: usize| match k {
            "home" => 0,
            "end" => n - 1,
            _ if back => (current + n - 1) % n,
            _ => (current + 1) % n,
        };
        match self.kind {
            Range | CompareSlider | SliderField => {
                if !confirm {
                    let (min, max) = self.limits();
                    let v = match k {
                        "home" => min,
                        "end" => max,
                        _ => {
                            self.num("value", min)
                                + self.num("step", 1.) * if back { -1. } else { 1. }
                        }
                    };
                    self.send("change", json!(v.clamp(min, max)), cx)
                }
            }
            Select | FontPicker | RadialMenu | Menu if !self.open() => {
                self.send("activate", Value::Null, cx)
            }
            Tree | TreeNodeItem => self.tree_key(k, cx),
            ReorderList => {
                let n = list(&self.props["items"]).len();
                if n == 0 {
                    return;
                }
                let from = self.cursor.min(n - 1);
                let to = match k {
                    "up" => from.saturating_sub(1),
                    "down" => (from + 1).min(n - 1),
                    "home" => 0,
                    "end" => n - 1,
                    _ => from,
                };
                if from != to {
                    self.cursor = to;
                    self.send("reorder", json!({"from":from,"to":to}), cx)
                }
            }
            Tabs | Select | CommandPalette | FontPicker | MagneticDock | RadialMenu
            | SuggestInput | Menu => {
                let items = self.choices();
                let n = items.len();
                if n == 0 {
                    return;
                }
                let mut index = if self.kind == Tabs {
                    items
                        .iter()
                        .position(|i| key(i) == self.props["value"])
                        .unwrap_or(0)
                } else {
                    self.cursor.min(n - 1)
                };
                if !confirm {
                    for _ in 0..n {
                        index = step(index, n);
                        if !flag(&items[index]["disabled"]) {
                            break;
                        }
                    }
                }
                if flag(&items[index]["disabled"]) {
                    return;
                }
                let value = key(items[index]);

                self.cursor = index;
                self.scroll.scroll_to_item(index);
                if self.kind == Menu && confirm {
                    self.send("gt-click", value, cx);
                    self.send("close", json!("select"), cx)
                } else if self.kind == Tabs || confirm {
                    self.send(
                        if matches!(self.kind, Tabs | Select | SuggestInput | FontPicker) {
                            "change"
                        } else {
                            "activate"
                        },
                        value,
                        cx,
                    )
                } else {
                    cx.notify()
                }
            }
            MorphIcon | ProgressRing | LiquidProgress | AnimatedNumber | ActivityWave
            | SkeletonMorph | StreamText | StatusBeacon | SharedLayout | AnimatedTimeline
                if confirm =>
            {
                self.send("advance", Value::Null, cx)
            }
            Card if !self.yes("interactive") => (),
            _ if confirm => self.send("activate", Value::Null, cx),
            _ => (),
        }
    }
    fn options(&self, cx: &Cx) -> Div {
        let t = self.theme;
        let items = self.choices();
        let commands = self.kind == CommandPalette;
        let options = column()
            .id("options")
            .gap_0()
            .max_h(px(175.))
            .track_scroll(&self.scroll)
            .overflow_y_scroll()
            .when(items.is_empty(), |d| {
                d.child(self.subtle("No matches".into()))
            })
            .children(items.into_iter().enumerate().map(|(i, item)| {
                let selected = key(item) == self.props["value"];
                let name = label(item);
                let item_row = row()
                    .h(px(33.))
                    .flex_none()
                    .px_2()
                    .rounded_md()
                    .when(self.cursor == i, |d| d.bg(rgb(self.tint())))
                    .when(self.kind == FontPicker, |d| d.font_family(name.clone()))
                    .when(commands, |d| d.child(string(&item["icon"])))
                    .child(div().flex_1().truncate().child(name))
                    .when(selected, |d| d.text_color(rgb(t.primary)).child("✓"));
                if flag(&item["disabled"]) {
                    item_row.opacity(0.45).into_any_element()
                } else {
                    self.click(
                        item_row,
                        format!("option-{i}"),
                        if commands { "activate" } else { "change" },
                        key(item),
                        cx,
                    )
                    .into_any_element()
                }
            }));
        self.panel().p_1().shadow_md().child(options)
    }
    fn selection(&self, w: &Window, cx: &Cx) -> Div {
        let commands = self.kind == CommandPalette;
        let suggest = self.kind == SuggestInput;
        let field = if self.editable() {
            let editor = self.editor(w, cx);
            div()
                .id("search")
                .when(suggest && !self.open(), |d| {
                    d.on_click(cx.listener(|s, _, _, cx| s.send("open", Value::Null, cx)))
                })
                .child(editor)
                .into_any_element()
        } else {
            let value = self
                .choices()
                .into_iter()
                .find(|i| key(i) == self.props["value"])
                .map(label)
                .unwrap_or_else(|| self.get("placeholder", "Select…"));
            self.trigger(value, cx).into_any_element()
        };
        column()
            .gap_1()
            .w(px(280.))
            .child(field)
            .when(commands || self.open(), |d| d.child(self.options(cx)))
    }
    pub(super) fn trigger(&self, label: String, cx: &Cx) -> Stateful<Div> {
        let t = self.theme;
        let base = row()
            .flex_1()
            .min_w_0()
            .h(px(self.height()))
            .px_3()
            .rounded_md()
            .bg(rgb(t.surface))
            .border_1()
            .border_color(rgb(if self.open() { t.primary } else { t.border }))
            .child(div().flex_1().truncate().child(label))
            .child(if self.open() { "⌃" } else { "⌄" });
        self.click(base, "trigger", "activate", Value::Null, cx)
    }
    fn limits(&self) -> (f32, f32) {
        let min = self.num("min", 0.);
        (min, self.num("max", 100.).max(min))
    }
    fn slide(&mut self, x: Pixels, cx: &mut Cx) {
        let b = self.track.get();
        if b.size.width <= px(0.) {
            return;
        }
        let f = ((x - b.left()) / b.size.width).clamp(0., 1.);
        let (min, max) = self.limits();
        self.send("change", json!(min + (max - min) * f), cx)
    }
    fn slider(&self, cx: &Cx) -> Div {
        let t = self.theme;
        let (min, max) = self.limits();
        let v = self.num("value", min).clamp(min, max);
        let ratio = (v - min) / (max - min).max(f32::EPSILON);
        let track = self.track.clone();
        let compare = self.kind == CompareSlider;
        let bar = if compare {
            self.compare(ratio)
        } else {
            div()
                .relative()
                .w_full()
                .h(px(6.))
                .rounded_full()
                .bg(rgb(t.border))
                .child(
                    div()
                        .w(relative(ratio))
                        .h_full()
                        .rounded_full()
                        .bg(rgb(t.primary)),
                )
                .child(
                    div()
                        .absolute()
                        .left(relative(ratio))
                        .ml(px(-8.))
                        .top(px(-5.))
                        .size(px(16.))
                        .rounded_full()
                        .border_2()
                        .border_color(rgb(t.primary))
                        .bg(rgb(t.surface))
                        .shadow_sm(),
                )
        };
        column()
            .w(px(320.))
            .when(self.kind == SliderField, |d| {
                d.child(
                    row()
                        .justify_between()
                        .child(self.get("label", ""))
                        .child(title(format!("{v}{}", self.get("unit", "")))),
                )
            })
            .child(
                center()
                    .w_full()
                    .h(px(if compare { 180. } else { 32. }))
                    .cursor_pointer()
                    .child(bar)
                    .on_children_prepainted(move |b, _, _| {
                        if let Some(b) = b.first() {
                            track.set(*b)
                        }
                    })
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(|s, e: &gpui::MouseDownEvent, _, cx| {
                            s.drag = Some(0);
                            s.slide(e.position.x, cx)
                        }),
                    )
                    .on_mouse_move(cx.listener(|s, e: &gpui::MouseMoveEvent, _, cx| {
                        if s.drag.is_some() {
                            s.slide(e.position.x, cx)
                        }
                    }))
                    .on_mouse_up(MouseButton::Left, cx.listener(|s, _, _, _| s.drag = None))
                    .on_mouse_up_out(MouseButton::Left, cx.listener(|s, _, _, _| s.drag = None)),
            )
    }
    pub(super) fn choose_file(&self, cx: &mut Cx) {
        let paths = cx.prompt_for_paths(gpui::PathPromptOptions {
            files: true,
            directories: false,
            multiple: self.yes("multiple"),
            prompt: None,
        });
        cx.spawn(async move |view, cx| {
            if let Ok(Ok(Some(paths))) = paths.await {
                view.update(cx, |s, cx| {
                    let names = paths
                        .iter()
                        .filter_map(|p| p.file_name()?.to_str())
                        .filter(|file| {
                            let accept = s.get("accept", "");
                            accept.is_empty()
                                || accept.split(",").any(|ext| {
                                    let ext = ext.trim().to_lowercase();
                                    !ext.starts_with(".") || file.to_lowercase().ends_with(&ext)
                                })
                        })
                        .collect::<Vec<_>>();
                    if !names.is_empty() {
                        s.send("change", json!(names), cx)
                    } else {
                        s.send("gt-error", json!({"accept":s.props["accept"]}), cx)
                    }
                })
                .ok();
            }
        })
        .detach();
    }
    pub(super) fn forms(&self, w: &Window, cx: &Cx) -> Div {
        let t = self.theme;
        match self.kind {
            Input | Textarea => self.editor(w, cx),
            Field => column()
                .when(self.props["layout"] == "horizontal", |d| {
                    d.flex_row().items_center()
                })
                .child(
                    row()
                        .child(title(self.get("label", "")))
                        .when(self.yes("required"), |d| {
                            d.child(div().text_color(rgb(t.danger)).child("*"))
                        }),
                )
                .child(self.editor(w, cx))
                .child(if self.get("error", "").is_empty() {
                    self.subtle(self.get("hint", ""))
                } else {
                    self.subtle(self.get("error", "")).text_color(rgb(t.danger))
                }),
            Checkbox | Radio | Switch => self.toggle(cx),
            Select | FontPicker | SuggestInput | CommandPalette => self.selection(w, cx),
            Range | CompareSlider | SliderField => self.slider(cx),
            FileInput => column()
                .child(self.button(
                    "choose",
                    self.get("label", "Choose file"),
                    "secondary",
                    "activate",
                    cx,
                ))
                .child(
                    self.subtle(
                        list(&self.props["value"])
                            .iter()
                            .map(string)
                            .collect::<Vec<_>>()
                            .join(", "),
                    ),
                ),
            Tabs => {
                let segmented = self.props["variant"] == "segmented";
                let stretch = self.yes("stretch");
                let (h, pad) = match self.props["size"].as_str() {
                    Some("sm") => (30., 10.),
                    Some("lg") => (42., 18.),
                    _ => (40., 18.),
                };
                let active = mix(t.surface, t.primary_action, 0.22);
                row()
                    .gap(px(8.))
                    .when(stretch, |d| d.w(px(440.)).max_w_full())
                    .when(segmented, |d| {
                        d.p(px(4.))
                            .border_1()
                            .border_color(rgb(t.border))
                            .rounded(px(6.))
                            .bg(rgb(mix(t.surface, t.primary_action, 0.06)))
                    })
                    .when(!segmented, |d| d.border_b_1().border_color(rgb(t.border)))
                    .children(self.choices().into_iter().enumerate().map(|(i, item)| {
                        let selected = key(item) == self.props["value"];
                        let base = center()
                            .relative()
                            .h(px(h))
                            .px(px(pad))
                            .when(stretch, |d| d.flex_1())
                            .text_color(rgb(if selected { t.text } else { t.muted }))
                            .font_weight(FontWeight::SEMIBOLD)
                            .when(!(selected && segmented), |d| d.child(label(item)))
                            .when(selected && segmented, |d| {
                                d.rounded(px(2.)).bg(rgb(active)).child(
                                    div()
                                        .id("segment")
                                        .debug_selector(|| "#segment".into())
                                        .relative()
                                        .child(label(item)),
                                )
                            })
                            .when(selected && !segmented, |d| {
                                d.child(
                                    div()
                                        .id("underline")
                                        .debug_selector(|| "#underline".into())
                                        .absolute()
                                        .left_0()
                                        .right_0()
                                        .bottom(px(-1.))
                                        .h(px(2.))
                                        .bg(rgb(t.primary)),
                                )
                            });
                        if flag(&item["disabled"]) || self.disabled() {
                            base.opacity(0.5).into_any_element()
                        } else {
                            base.id(("tab", i))
                                .debug_selector(|| format!("#tab-{i}"))
                                .cursor_pointer()
                                .hover(move |d| d.text_color(rgb(t.text)))
                                .on_click({
                                    let value = key(item);
                                    cx.listener(move |s, _, _, cx| {
                                        s.send("change", value.clone(), cx)
                                    })
                                })
                                .into_any_element()
                        }
                    }))
            }
            _ => unreachable!(),
        }
    }
}
