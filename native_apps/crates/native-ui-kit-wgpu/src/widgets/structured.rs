use super::*;
use std::f32::consts::TAU;
impl Ui<'_> {
    pub(super) fn structured(&mut self) {
        let p = self.p;
        let t = self.c.t;
        let heading = text(p, "heading", text(p, "title", text(p, "label", "")));
        let desc = text(p, "description", text(p, "hint", text(p, "subtitle", "")));
        let items = array(p, "items");
        let compact = p["compact"] == true;
        let a = text(p, "actionLabel", "");
        let aw = measure(a, 14.) + 28.;
        match self.k {
            PanelHeader | SettingRow | Card => {
                let card = self.k == Card;
                let r = self.area(400., if card { 140. } else { 78. });
                let dimension = |key| match text(p, key, "md") {
                    "none" => 0.,
                    "sm" => 6.,
                    "lg" => 20.,
                    _ => 12.,
                };
                let radius = dimension("radius");
                if self.k != PanelHeader {
                    if p["variant"] == "elevated" {
                        self.c.panel(r, radius, true)
                    }
                    self.c.round(
                        r,
                        radius,
                        if p["variant"] == "muted" {
                            t.surface_muted
                        } else {
                            t.surface
                        },
                    );
                    if p["bordered"] != false {
                        self.c.border(r, radius, t.border)
                    }
                }
                if card && p["interactive"] == true {
                    self.hit(r, click("activate"));
                }
                if p["hoverable"] == true && self.hot(r) {
                    self.c.border(r, radius, t.primary)
                }
                let b = r.inset(dimension("padding"));
                let reserve = if card {
                    0.
                } else if self.k == PanelHeader {
                    aw + 16.
                } else {
                    132.
                };
                self.c.text(
                    b.sub(0., 0., b.width - reserve, 26.),
                    heading,
                    16.,
                    t.text,
                    false,
                );
                self.c.muted(
                    b.sub(0., if card { 42. } else { 26. }, b.width - reserve, 24.),
                    desc,
                );
                if card {
                    self.c.round(b.row(b.height - 34., 1.), 0., t.border);
                    self.c
                        .muted(b.row(b.height - 24., 24.), text(p, "footer", ""))
                } else if self.k == SettingRow {
                    let target = b.sub(b.width - 48., 6., 48., 42.);
                    self.hit(target, click("activate"));
                    self.switch(target, p["checked"] == true);
                    self.c
                        .muted(b.sub(b.width - 120., 6., 70., 42.), text(p, "value", ""))
                } else if !a.is_empty() {
                    self.button(
                        b.sub(b.width - aw, 12., aw, 30.),
                        a,
                        "secondary",
                        click("activate"),
                    )
                }
            }
            Toolbar => {
                let h = if p["density"] == "compact" { 30. } else { 36. };
                let r = self.area(420., h + 20.);
                self.c.panel(r, 8., false);
                let mut x = r.x + 10.;
                for (i, item) in items.iter().enumerate() {
                    let w = measure(label(item), 14.) + 28.;
                    if i + 1 == items.len() {
                        x = r.right() - 10. - w
                    }
                    self.button(
                        rect(x, r.y + 10., w, h),
                        label(item),
                        "secondary",
                        emit("activate", item["id"].clone()),
                    );
                    x += w + 8.;
                }
            }
            StateCard | EmptyState => {
                let r = self.area(350., if compact { 138. } else { 192. });
                if self.k == StateCard {
                    self.c.panel(r, 12., false)
                }
                let center = r.cy() - if a.is_empty() { 0. } else { 22. };
                let icon = rect(r.cx() - 15., center - 46., 30., 30.);
                match text(p, "state", "empty") {
                    "loading" => {
                        let phase = self.s.phase() * 5.;
                        self.c.arc(icon, phase, phase + 4.5, 3., t.primary)
                    }
                    "error" => {
                        self.c
                            .circle(icon.cx(), icon.cy(), 16., t.danger.alpha(0.16));
                        self.c.text(icon, "!", 21., t.danger, true)
                    }
                    "info" => {
                        self.c
                            .circle(icon.cx(), icon.cy(), 16., t.primary.alpha(0.16));
                        self.c.center(icon, "i")
                    }
                    _ => {
                        self.c.arc(icon, 0., TAU, 2., t.primary);
                        self.c.line(
                            &[(icon.x + 8., icon.cy()), (icon.right() - 8., icon.cy())],
                            2.,
                            t.primary,
                        )
                    }
                }
                self.c.text(
                    rect(r.x, center - 7., r.width, 26.),
                    heading,
                    17.,
                    t.text,
                    true,
                );
                self.c.text(
                    rect(r.x, center + 21., r.width, 22.),
                    desc,
                    13.,
                    t.text.alpha(0.66),
                    true,
                );
                if !a.is_empty() {
                    self.button(
                        rect(r.cx() - aw / 2., center + 50., aw, 30.),
                        a,
                        "secondary",
                        click("activate"),
                    )
                }
            }
            TransferBox => self.transfer_box(),
            Tree | TreeNodeItem => {
                let mut rows = vec![];
                let roots = if self.k == Tree {
                    array(p, "nodes")
                } else {
                    std::slice::from_ref(&p["node"])
                };
                flatten(
                    roots,
                    num(p, "level", 0.) as usize,
                    array(p, "expandedIds"),
                    &mut rows,
                );
                let cap = ((self.c.area.height - 52.) / 36.).max(1.) as usize;
                let r = self.area(320., rows.len().clamp(1, cap) as f32 * 36. + 16.);
                self.c.panel(r, 9., false);
                if rows.is_empty() {
                    self.c.center(r, text(p, "emptyText", "暂无内容"))
                }
                self.s.wheel_area = Some(r);
                self.s.limit = rows.len().saturating_sub(cap);
                self.s.scroll = self.s.scroll.min(self.s.limit);
                for (i, (level, node)) in rows.into_iter().skip(self.s.scroll).take(cap).enumerate()
                {
                    let row = r.inset(8.).row(36. * i as f32, 36.);
                    let id = &node["id"];
                    let disabled = node["disabled"] == true;
                    let expanded = array(p, "expandedIds").contains(id);
                    let x = level as f32 * num(p, "indentSize", 16.);
                    let ink = if disabled { t.text.alpha(0.34) } else { t.text };
                    if &p["selectedId"] == id || !disabled && self.hot(row) {
                        self.c.round(row, 6., t.primary.alpha(0.14))
                    }
                    let toggle = row.sub(x, 0., 26., 36.);
                    if !array(node, "children").is_empty() {
                        if !disabled {
                            self.hit(toggle, emit("toggle", id.clone()));
                        }
                        self.c
                            .text(toggle, if expanded { "⌄" } else { "›" }, 16., ink, true)
                    }
                    let main = row.sub(x + 26., 0., row.width - x - 26., 36.);
                    let folder = !array(node, "children").is_empty();
                    let selectable = node["selectable"].as_bool().unwrap_or(!folder);
                    if !disabled && (folder || selectable) {
                        self.hit(main, Intent::Node(node.clone(), selectable));
                        if self
                            .s
                            .dragging
                            .as_ref()
                            .is_some_and(|source| source["id"] != *id)
                            && self.s.pointer.is_some_and(|(x, y)| main.contains(x, y))
                        {
                            match events::drop_position(main, self.s.pointer.unwrap().1) {
                                "before" => self.c.round(row.row(0., 2.), 1., t.primary),
                                "after" => self.c.round(row.row(34., 2.), 1., t.primary),
                                _ => self.c.border(row, 6., t.primary),
                            }
                        }
                    }
                    if node["kind"] == "folder" {
                        self.c.round(main.sub(0., 12., 18., 13.), 2., t.primary);
                        self.c.round(main.sub(0., 9., 8., 6.), 2., t.primary)
                    } else {
                        controls::file_icon(self.c, main.sub(2., 9., 13., 17.), label(node))
                    }
                    self.c.text(
                        main.sub(28., 0., main.width - 28., 36.),
                        label(node),
                        14.,
                        ink,
                        false,
                    )
                }
            }
            ReorderList => {
                let cap = ((self.c.area.height - 40.) / 48.).max(1.) as usize;
                let r = self.area(310., items.len().min(cap) as f32 * 48.);
                self.s.wheel_area = Some(r);
                self.s.limit = items.len().saturating_sub(cap);
                self.s.scroll = self.s.scroll.min(self.s.limit);
                for (i, item) in items.iter().enumerate().skip(self.s.scroll).take(cap) {
                    let row = r.row((i - self.s.scroll) as f32 * 48., 42.);
                    let hot = self.hit(row, Intent::Reorder(i));
                    self.c.panel(row, 8., false);
                    if hot {
                        self.c.border(row, 8., t.primary)
                    }
                    self.c.muted(row.sub(14., 0., 30., 42.), "☰");
                    self.c.label(
                        row.sub(45., 0., row.width - 55., 42.),
                        &format!("{}   {}", text(item, "icon", ""), label(item)),
                    )
                }
            }
            Scrollbar => {
                let r = self.area(300., 158.);
                self.c.panel(r, 8., false);
                let b = r.inset(8.);
                self.s.wheel_area = Some(r);
                let max = 40. * 30. - b.height;
                let top = num(p, "scrollTop", 0.).clamp(0., max);
                let scroll = if p["smoothWheel"] == true && self.s.pressed.is_none() {
                    self.s.scroll_origin + (top - self.s.scroll_origin) * self.s.transition()
                } else {
                    top
                };
                self.s.scroll_position = scroll;
                for i in 0..40 {
                    let row = b.row(i as f32 * 30. - scroll, 30.);
                    if row.cy() >= r.y + 10. && row.cy() <= r.bottom() - 10. {
                        self.c.label(row, &format!("Workspace / {}", i + 1))
                    }
                }
                if p["y"] == false {
                    return;
                }
                let size = num(p, "size", 6.).clamp(2., 30.);
                let length = b.height * b.height / (40. * 30.);
                self.hit(
                    b.sub(b.width - size - 5., 0., size + 5., b.height),
                    Intent::Scroll(max),
                );
                if p["showOnHover"] != true || p["alwaysVisible"] == true || self.hot(r) {
                    self.c.round(
                        b.sub(
                            b.width - size,
                            scroll / max * (b.height - length),
                            size,
                            length,
                        ),
                        size / 2.,
                        t.text.alpha(0.4),
                    )
                }
            }
            _ => unreachable!(),
        }
    }
}
fn flatten<'a>(
    nodes: &'a [Value],
    level: usize,
    expanded: &[Value],
    rows: &mut Vec<(usize, &'a Value)>,
) {
    for node in nodes {
        rows.push((level, node));
        if expanded.contains(&node["id"]) {
            flatten(array(node, "children"), level + 1, expanded, rows)
        }
    }
}
