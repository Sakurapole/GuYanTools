use super::*;
use gpui::{anchored, deferred};
use guyantools_native_ui_contract::menu::{panels, MenuPanel, MenuRow};

impl NativeComponent {
    pub(super) fn menu_key(&mut self, key: &str, cx: &mut Cx) {
        let key = match key {
            "down" => "ArrowDown",
            "up" => "ArrowUp",
            "left" => "ArrowLeft",
            "right" => "ArrowRight",
            "home" => "Home",
            "end" => "End",
            "enter" => "Enter",
            "space" => " ",
            "escape" => "Escape",
            _ => return,
        };
        if self.open() {
            self.send("menu-key", json!(key), cx);
        } else if matches!(key, "Enter" | " " | "ArrowDown" | "ArrowUp") {
            self.send("open", Value::Null, cx);
        } else {
            return;
        }
        cx.stop_propagation();
    }

    pub(super) fn menu(&mut self, w: &mut Window, cx: &Cx) -> Div {
        if !self.open() {
            let label = self.get("heading", &self.get("title", &self.get("label", "Open")));
            return div().child(self.button("open", label, "secondary", "open", cx));
        }
        if std::mem::take(&mut self.focus_menu_on_open) {
            w.focus(&self.focus);
        }

        let viewport = w.viewport_size();
        let levels = panels(&self.props, viewport.width.into(), viewport.height.into());
        // Paint all levels together outside the host scroll mask.
        let layer = div()
            .relative()
            .flex_none()
            .w(viewport.width)
            .h(viewport.height)
            .when(!self.disabled(), |d| {
                d.occlude().on_any_mouse_down(cx.listener(|s, _, _, cx| {
                    cx.stop_propagation();
                    s.send("close", json!("outside"), cx);
                }))
            })
            .children(
                levels
                    .into_iter()
                    .enumerate()
                    .map(|(depth, panel)| self.menu_panel(depth, panel, cx)),
            );
        div().child(deferred(anchored().position(Point::default()).child(layer)))
    }

    fn menu_panel(&self, depth: usize, panel: MenuPanel, cx: &Cx) -> Stateful<Div> {
        let icons = panel.rows.iter().any(|r| !r.icon.is_empty());
        div()
            .id(("menu-panel", depth))
            .debug_selector(|| format!("#menu-panel-{depth}"))
            .absolute()
            .left(px(panel.x))
            .top(px(panel.y))
            .w(px(panel.width))
            .h(px(panel.height))
            .rounded(px(7.))
            .bg(rgb(self.theme.surface))
            .shadow_md()
            .overflow_hidden()
            // Occlude both the outside listener and any overlapped ancestor panel.
            .occlude()
            .when(!self.disabled(), |d| {
                d.on_any_mouse_down(cx.listener(|s, _, w, _| w.focus(&s.focus)))
            })
            .child(
                div()
                    .absolute()
                    .inset_0()
                    .rounded(px(7.))
                    .border_1()
                    .border_color(rgb(self.theme.border)),
            )
            .children(
                panel
                    .rows
                    .into_iter()
                    .map(|item| self.menu_row(depth, item, icons, cx)),
            )
    }

    fn menu_row(&self, depth: usize, item: MenuRow, icons: bool, cx: &Cx) -> Stateful<Div> {
        let index = item.index;
        let base = row()
            .id(("menu-row", index))
            .debug_selector(|| format!("#menu-row-{depth}-{index}"))
            .absolute()
            .top(px(item.y))
            .h(px(item.height))
            .left(px(5.))
            .right(px(5.))
            .when(!self.disabled(), |d| {
                d.on_hover(cx.listener(move |s, inside: &bool, _, cx| {
                    if *inside {
                        s.send("menu-hover", json!([depth, index]), cx);
                    }
                }))
            });
        if item.divider {
            return base.child(self.line());
        }
        base.px(px(9.))
            .rounded(px(4.))
            .when(item.active || item.expanded, |d| d.bg(rgb(self.tint())))
            .when(item.danger, |d| d.text_color(rgb(self.theme.danger)))
            .when(item.disabled, |d| d.opacity(0.45))
            .when(!item.disabled, |d| {
                d.cursor_pointer().on_click(cx.listener(move |s, _, _, cx| {
                    cx.stop_propagation();
                    s.send("menu-pick", json!([depth, index]), cx);
                }))
            })
            .when(icons, |d| {
                d.child(
                    center()
                        .flex_none()
                        .w(px(18.))
                        .overflow_hidden()
                        .child(item.icon),
                )
            })
            .child(div().min_w_0().flex_1().truncate().child(item.label))
            .when(item.branch, |d| {
                d.child(
                    center()
                        .flex_none()
                        .w(px(12.))
                        .text_size(px(20.))
                        .child(if item.left { "‹" } else { "›" }),
                )
            })
    }
}
