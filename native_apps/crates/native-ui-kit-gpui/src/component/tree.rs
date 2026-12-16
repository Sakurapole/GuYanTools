use super::*;
#[derive(Default)]
pub(super) struct TreeState {
    press: Option<(Value, Point<Pixels>)>,
    dragging: bool,
    drop: Option<(Value, &'static str)>,
    suppress_click: bool,
    pub(super) menu: Option<(Value, Point<Pixels>)>,
}
impl NativeComponent {
    fn tree_rows(&self) -> Vec<(&Value, usize)> {
        fn visit<'a>(
            out: &mut Vec<(&'a Value, usize)>,
            nodes: &'a [Value],
            depth: usize,
            expanded: &[Value],
        ) {
            for node in nodes {
                out.push((node, depth));
                if expanded.contains(&node["id"]) {
                    visit(out, list(&node["children"]), depth + 1, expanded);
                }
            }
        }
        let nodes = if self.kind == TreeNodeItem {
            std::slice::from_ref(&self.props["node"])
        } else {
            list(&self.props["nodes"])
        };
        let mut rows = Vec::new();
        visit(
            &mut rows,
            nodes,
            self.num("level", 0.) as usize,
            list(&self.props["expandedIds"]),
        );
        rows
    }
    pub(super) fn tree_key(&mut self, k: &str, cx: &mut Cx) {
        let rows = self.tree_rows();
        let enabled: Vec<_> = rows
            .iter()
            .enumerate()
            .filter(|(_, (node, _))| !flag(&node["disabled"]))
            .collect();
        if enabled.is_empty() {
            return;
        }
        let i = enabled
            .iter()
            .position(|(_, (node, _))| node["id"] == self.active_key)
            .or_else(|| {
                enabled
                    .iter()
                    .position(|(_, (node, _))| node["id"] == self.props["selectedId"])
            })
            .unwrap_or(0);
        let (_, (node, level)) = enabled[i];
        let id = node["id"].clone();
        let branch = !list(&node["children"]).is_empty();
        let expanded = list(&self.props["expandedIds"]).contains(&id);
        let mut action = None;
        let next = match k {
            "home" => 0,
            "end" => enabled.len() - 1,
            "up" => i.saturating_sub(1),
            "down" => (i + 1).min(enabled.len() - 1),
            "right" if branch && !expanded => {
                action = Some("toggle");
                i
            }
            "right" if expanded && enabled.get(i + 1).is_some_and(|(_, (_, d))| d > level) => i + 1,
            "left" if expanded => {
                action = Some("toggle");
                i
            }
            "left" => enabled[..i]
                .iter()
                .rposition(|(_, (_, d))| d < level)
                .unwrap_or(i),
            "enter" | "space" => {
                action = Some(if branch && !flag(&node["selectable"]) {
                    "toggle"
                } else if k == "enter" {
                    "activate"
                } else {
                    "select"
                });
                i
            }
            _ => i,
        };
        let (row, (node, _)) = enabled[next];
        self.active_key = node["id"].clone();
        self.scroll.scroll_to_item(row);
        if let Some(name) = action {
            self.send(name, id, cx)
        }
        cx.notify()
    }
    fn node(&self, node: &Value, level: usize, cx: &Cx) -> Div {
        let id = node["id"].clone();
        let branch = !list(&node["children"]).is_empty();
        let expanded = list(&self.props["expandedIds"]).contains(&id);
        let disabled = flag(&node["disabled"]);
        let selectable = node["selectable"].as_bool().unwrap_or(!branch);
        let name = string(&id);
        let t = self.theme;
        let hint = self
            .tree
            .drop
            .as_ref()
            .filter(|(target, _)| target == &id)
            .map(|(_, p)| *p);
        let mut entry = row()
            .flex_none()
            .pl(px(level as f32 * self.num("indentSize", 16.)))
            .gap_1()
            .rounded_md()
            .h(px(32.))
            .when(self.props["selectedId"] == id, |d| d.bg(rgb(self.tint())))
            .when(hint == Some("inside"), |d| {
                d.bg(rgb(mix(t.surface, t.primary, 0.32)))
            })
            .when(hint == Some("before"), |d| {
                d.border_t_2().border_color(rgb(t.primary))
            })
            .when(hint == Some("after"), |d| {
                d.border_b_2().border_color(rgb(t.primary))
            })
            .when(self.active_key == id, |d| {
                d.border_1().border_color(rgb(t.primary))
            });
        let caret = center().size(px(22.)).rounded_sm().child(if !branch {
            ""
        } else if expanded {
            "⌄"
        } else {
            "›"
        });
        entry = if branch && !disabled {
            entry.child(self.click(caret, format!("toggle-{name}"), "toggle", id.clone(), cx))
        } else {
            entry.child(caret)
        };
        entry = entry
            .child(if node["kind"] == "folder" {
                "▣"
            } else {
                "▤"
            })
            .child(label(node));
        if disabled {
            return entry.opacity(0.45);
        }
        let context = id.clone();
        let source = id.clone();
        div().flex_none().child(
            entry
                .id(gpui::SharedString::from(format!("node-{name}")))
                .debug_selector(|| format!("#node-{name}"))
                .cursor_pointer()
                .hover(move |d| d.bg(rgb(t.surface_muted)))
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(move |s, e: &gpui::MouseDownEvent, _, cx| {
                        s.tree.menu = None;
                        s.tree.suppress_click = false;
                        s.tree.press = Some((source.clone(), e.position));
                        cx.notify()
                    }),
                )
                .on_mouse_down(
                    MouseButton::Right,
                    cx.listener(move |s, e: &gpui::MouseDownEvent, w, cx| {
                        w.focus(&s.focus);
                        s.open_tree_menu(context.clone(), e.position, cx)
                    }),
                )
                .on_click(cx.listener(move |s, e: &gpui::ClickEvent, _, cx| {
                    if s.tree.suppress_click {
                        return;
                    }
                    let action = if branch && !selectable {
                        "toggle"
                    } else if e.click_count() > 1 {
                        "activate"
                    } else {
                        "select"
                    };
                    s.send(action, id.clone(), cx)
                })),
        )
    }
    fn tree_hit(&self, p: Point<Pixels>) -> Option<(Value, &'static str)> {
        if !self.scroll.bounds().contains(&p) {
            return None;
        }
        let local = p - self.scroll.offset();
        self.tree_rows()
            .into_iter()
            .enumerate()
            .find_map(|(index, (node, _))| {
                let bounds = self.scroll.bounds_for_item(index)?;
                if !bounds.contains(&local) || flag(&node["disabled"]) {
                    return None;
                }
                let fraction = (local.y - bounds.top()) / bounds.size.height;
                Some((
                    node.clone(),
                    if fraction < 0.28 {
                        "before"
                    } else if fraction > 0.72 {
                        "after"
                    } else {
                        "inside"
                    },
                ))
            })
    }
    fn visible_node(&self, id: &Value) -> Option<&Value> {
        self.tree_rows()
            .into_iter()
            .find(|(n, _)| n["id"] == *id && !flag(&n["disabled"]))
            .map(|(n, _)| n)
    }
    pub(super) fn move_tree_drag(&mut self, p: Point<Pixels>, cx: &mut Cx) {
        let Some((id, start)) = self.tree.press.clone() else {
            return;
        };
        if !self.tree.dragging {
            if (f32::from(p.x - start.x)).hypot(f32::from(p.y - start.y)) < 4. {
                return;
            }
            let Some(node) = self.visible_node(&id) else {
                return;
            };
            let detail = json!({"node":node});
            self.tree.dragging = true;
            self.tree.suppress_click = true;
            self.send("dragstart", detail, cx);
        }
        let drop = self
            .tree_hit(p)
            .filter(|(n, _)| n["id"] != id)
            .map(|(n, zone)| (n["id"].clone(), zone));
        if self.tree.drop != drop {
            self.tree.drop = drop;
            cx.notify()
        }
    }
    pub(super) fn end_tree_drag(&mut self, p: Point<Pixels>, cx: &mut Cx) {
        if self.tree.dragging {
            if let (Some((id, _)), Some((node, position))) = (&self.tree.press, self.tree_hit(p)) {
                if node["id"] != *id {
                    if let Some(source) = self.visible_node(id) {
                        let mut detail = json!({"node":node,"position":position,"event":{"clientX":f32::from(p.x),"clientY":f32::from(p.y)}});
                        let name = if self.kind == Tree {
                            detail["draggedNode"] = source.clone();
                            "drop"
                        } else {
                            "node-drop"
                        };
                        self.send(name, detail, cx);
                    }
                }
            }
        }
        self.cancel_tree_drag(cx)
    }
    pub(super) fn cancel_tree_drag(&mut self, cx: &mut Cx) {
        self.tree.press = None;
        self.tree.drop = None;
        if std::mem::take(&mut self.tree.dragging) {
            self.send("dragend", Value::Null, cx)
        }
    }
    fn open_tree_menu(&mut self, id: Value, p: Point<Pixels>, cx: &mut Cx) {
        self.cancel_tree_drag(cx);
        self.tree.menu = Some((id.clone(), p - self.scroll.bounds().origin));
        self.send("contextmenu", id, cx)
    }
    fn menu_command(&self, id: &Value) -> Option<(&'static str, &'static str)> {
        let node = self.visible_node(id)?;
        Some(if !list(&node["children"]).is_empty() {
            (
                "toggle",
                if list(&self.props["expandedIds"]).contains(id) {
                    "Collapse"
                } else {
                    "Expand"
                },
            )
        } else if node["selectable"] == false {
            return None;
        } else {
            ("activate", "Open")
        })
    }
    pub(super) fn tree_shortcut(&mut self, event: &KeyDownEvent, cx: &mut Cx) -> bool {
        let k = event.keystroke.key.as_str();
        if k == "escape" {
            self.cancel_tree_drag(cx);
            self.tree.menu = None;
            cx.notify();
            return true;
        }
        if k == "contextmenu" || k == "apps" || k == "f10" && event.keystroke.modifiers.shift {
            let rows = self.tree_rows();
            let mut enabled = rows
                .iter()
                .enumerate()
                .filter(|(_, (n, _))| !flag(&n["disabled"]));
            if let Some((i, (node, _))) = enabled
                .clone()
                .find(|(_, (n, _))| n["id"] == self.active_key)
                .or_else(|| enabled.next())
            {
                if let Some(bounds) = self.scroll.bounds_for_item(i) {
                    self.open_tree_menu(
                        node["id"].clone(),
                        bounds.center() + self.scroll.offset(),
                        cx,
                    )
                }
            }
            return true;
        }
        if let Some((id, _)) = self.tree.menu.clone() {
            if matches!(k, "enter" | "space") {
                self.tree.menu = None;
                if let Some((action, _)) = self.menu_command(&id) {
                    self.send(action, id, cx)
                }
                return true;
            }
        }
        false
    }
    pub(super) fn tree_view(&self, cx: &Cx) -> Div {
        let nodes = self.tree_rows();
        let list = column()
            .gap_0()
            .id("nodes")
            .max_h(px(300.))
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .children(
                nodes
                    .iter()
                    .map(|(node, depth)| self.node(node, *depth, cx)),
            )
            .when(nodes.is_empty(), |d| {
                d.child(self.subtle(self.get("emptyText", "")))
            });
        let mut panel = self.panel().relative().w(px(304.)).child(list);
        if let Some((id, p)) = &self.tree.menu {
            if let Some((action, text)) = self.menu_command(id) {
                let id = id.clone();
                let t = self.theme;
                let menu = row()
                    .id("node-menu")
                    .debug_selector(|| "#node-menu".into())
                    .absolute()
                    .left(p.x.clamp(px(0.), px(174.)))
                    .top(p.y.clamp(px(0.), px(266.)))
                    .w(px(122.))
                    .h(px(36.))
                    .px_3()
                    .bg(rgb(t.surface))
                    .border_1()
                    .border_color(rgb(t.border))
                    .rounded_md()
                    .shadow_md()
                    .cursor_pointer()
                    .occlude()
                    .hover(move |d| d.bg(rgb(t.surface_muted)))
                    .child(text)
                    .on_mouse_down_out(cx.listener(|s, _, _, cx| {
                        s.tree.menu = None;
                        cx.notify()
                    }))
                    .on_click(cx.listener(move |s, _, _, cx| {
                        s.tree.menu = None;
                        s.send(action, id.clone(), cx)
                    }));
                panel = panel.child(menu)
            }
        }
        panel
    }
}
