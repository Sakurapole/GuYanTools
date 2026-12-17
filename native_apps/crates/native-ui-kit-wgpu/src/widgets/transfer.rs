use super::*;

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Row {
    key: Value,
    index: Option<usize>,
    locked: bool,
}

#[derive(Default)]
pub(super) struct TransferState {
    source: Value,
    target: Value,
    clicked: Option<(Value, Instant)>,
    panels: [Option<Rect>; 2],
    offsets: [usize; 2],
    limits: [usize; 2],
    slots: Vec<(Rect, usize)>,
    count: usize,
}
impl TransferState {
    pub(super) fn changed(&mut self) {
        self.clicked = None;
    }
    pub(super) fn wheel(&mut self, pos: Option<(f32, f32)>, delta: f32) {
        let Some((x, y)) = pos else { return };
        for (i, panel) in self.panels.iter().enumerate() {
            if panel.is_some_and(|r| r.contains(x, y)) {
                self.offsets[i] = self.offsets[i]
                    .saturating_add_signed(if delta < 0. { 1 } else { -1 })
                    .min(self.limits[i]);
            }
        }
    }
    pub(super) fn select(&mut self, row: Row) -> Vec<Action> {
        if row.index.is_some() {
            self.target = row.key;
            self.clicked = None;
        } else {
            self.source = row.key.clone();
            if self
                .clicked
                .take()
                .is_some_and(|(key, time)| key == row.key && time.elapsed().as_millis() < 450)
            {
                self.target = row.key.clone();
                return vec![action("transfer", row.key)];
            }
            self.clicked = Some((row.key, Instant::now()));
        }
        vec![]
    }
    pub(super) fn activated(&mut self, a: &Action) {
        self.clicked = None;
        match a.name {
            "transfer-remove-all" => self.target = Value::Null,
            "transfer" | "transfer-up" | "transfer-down" => self.target = a.value.clone(),
            _ => {}
        }
    }
    fn insertion(&self, y: f32) -> usize {
        self.slots
            .iter()
            .find_map(|(r, i)| (y <= r.cy()).then_some(*i))
            .unwrap_or_else(|| self.slots.last().map_or(self.count, |(_, i)| i + 1))
    }
    pub(super) fn drop_row(&mut self, row: &Row, pos: Option<(f32, f32)>) -> Vec<Action> {
        self.clicked = None;
        let Some((x, y)) = pos else { return vec![] };
        if self.panels[0].is_some_and(|r| r.contains(x, y)) && row.index.is_some() && !row.locked {
            self.target = Value::Null;
            self.source = row.key.clone();
            return vec![action("transfer", row.key.clone())];
        }
        if !self.panels[1].is_some_and(|r| r.contains(x, y)) {
            return vec![];
        }
        let mut out = vec![];
        let mut to = self.insertion(y);
        let from = if let Some(index) = row.index {
            if index < to {
                to -= 1
            }
            index
        } else {
            // The controlled transfer appends first. Move the new item only for a positional drop.
            out.push(action("transfer", row.key.clone()));
            self.count
        };
        self.target = row.key.clone();
        if from != to {
            out.push(action("transfer-move", json!({"from":from,"to":to})))
        }
        out
    }
}

impl Ui<'_> {
    fn transfer_button(
        &mut self,
        b: Rect,
        title: &str,
        enabled: bool,
        intent: Intent,
        inline: bool,
    ) {
        let opacity = self.c.opacity;
        if !enabled {
            self.c.opacity *= 0.35;
        }
        self.button(
            b,
            title,
            if inline { "ghost" } else { "secondary" },
            if enabled { intent } else { Intent::Disabled },
        );
        self.c.opacity = opacity;
    }
    pub(super) fn transfer_box(&mut self) {
        let p = self.p;
        let t = self.c.t;
        let items = array(p, "items");
        let mut selected = Vec::new();
        for key in array(p, "modelValue") {
            if let Some(item) = items.iter().find(|item| &item["key"] == key) {
                if !selected.contains(&item) {
                    selected.push(item)
                }
            }
        }
        let r = self.area(592., 264.);
        let narrow = r.width < 480.;
        let gap = if narrow { 10. } else { 100. };
        let width = (r.width - gap) / 2.;
        let height = if narrow { r.height - 46. } else { r.height };
        let source = r.sub(0., 0., width, height);
        let target = r.sub(width + gap, 0., width, height);
        let cap = ((height - 52.) / 42.).max(1.) as usize;
        let state = &mut self.s.transfer;
        state.panels = [Some(source), Some(target)];
        state.slots.clear();
        state.count = selected.len();
        let can_add = |item: &Value| item["disabled"] != true && !selected.contains(&item);
        let add = items
            .iter()
            .any(|item| can_add(item) && item["key"] == state.source);
        let remove = selected
            .iter()
            .any(|item| item["locked"] != true && item["key"] == state.target);
        let buttons = [
            ("添加", add, emit("transfer", state.source.clone())),
            (
                "全部添加",
                items.iter().any(can_add),
                click("transfer-add-all"),
            ),
            ("移除", remove, emit("transfer", state.target.clone())),
            (
                "清空可选",
                selected.iter().any(|v| v["locked"] != true),
                click("transfer-remove-all"),
            ),
        ];
        for (side, col) in [source, target].into_iter().enumerate() {
            let right = side == 1;
            let rows = if right {
                selected.clone()
            } else {
                items.iter().collect()
            };
            let b = col.inset(8.);
            self.c.panel(col, 10., false);
            let title = if right {
                text(p, "targetTitle", "已选择")
            } else {
                text(p, "sourceTitle", "可选项")
            };
            self.c.label(b.sub(6., 0., b.width - 44., 30.), title);
            self.c.text(
                b.sub(b.width - 32., 0., 32., 30.),
                &rows.len().to_string(),
                13.,
                t.primary,
                true,
            );
            self.c.round(b.row(34., 1.), 0., t.border);
            if rows.is_empty() {
                self.c.muted(
                    b.row(58., 28.),
                    if right {
                        text(p, "targetEmptyText", "暂无选择项")
                    } else {
                        text(p, "sourceEmptyText", "暂无可选项")
                    },
                )
            }
            let limit = rows.len().saturating_sub(cap);
            self.s.transfer.limits[side] = limit;
            let offset = self.s.transfer.offsets[side].min(limit);
            self.s.transfer.offsets[side] = offset;
            if limit > 0 {
                let h = cap as f32 * 42. / rows.len() as f32;
                self.c.round(
                    b.sub(b.width + 2., 41. + offset as f32 * h, 3., h * cap as f32),
                    2.,
                    t.text.alpha(0.24),
                )
            }
            for (i, item) in rows.iter().enumerate().skip(offset).take(cap) {
                let key = &item["key"];
                let locked = item["locked"] == true;
                let row = b.row(40. + (i - offset) as f32 * 42., 40.);
                let active = if right {
                    &self.s.transfer.target == key
                } else {
                    &self.s.transfer.source == key
                };
                let enabled = right || can_add(item);
                let main = row.sub(
                    0.,
                    0.,
                    row.width
                        - if right {
                            if narrow {
                                60.
                            } else {
                                78.
                            }
                        } else {
                            30.
                        },
                    40.,
                );
                let intent = Intent::TransferRow(Row {
                    key: key.clone(),
                    index: right.then_some(i),
                    locked,
                });
                if enabled && (self.hit(main, intent) || active) {
                    self.c.round(row, 6., t.primary.alpha(0.12))
                }
                let ink = if enabled { t.text } else { t.text.alpha(0.44) };
                if right {
                    self.s.transfer.slots.push((row, i));
                    let order = if narrow { 0. } else { 24. };
                    if !narrow {
                        self.c.text(
                            main.sub(0., 0., order, 40.),
                            &(i + 1).to_string(),
                            12.,
                            t.primary,
                            true,
                        )
                    }
                    self.c.text(
                        main.sub(order, 0., main.width - order, 40.),
                        label(item),
                        13.,
                        ink,
                        false,
                    );
                    let w = (row.width - main.width) / 3.;
                    for (n, (title, ok, name)) in [
                        ("↑", i > 0, "transfer-up"),
                        ("↓", i + 1 < rows.len(), "transfer-down"),
                        (if locked { "◆" } else { "×" }, !locked, "transfer"),
                    ]
                    .into_iter()
                    .enumerate()
                    {
                        self.transfer_button(
                            rect(main.right() + n as f32 * w, row.y + 5., w, 30.),
                            title,
                            ok,
                            emit(name, key.clone()),
                            true,
                        );
                    }
                } else {
                    let desc = text(item, "description", "");
                    self.c.text(
                        main.sub(
                            6.,
                            0.,
                            main.width - 8.,
                            if desc.is_empty() { 40. } else { 21. },
                        ),
                        label(item),
                        14.,
                        ink,
                        false,
                    );
                    if !desc.is_empty() {
                        self.c.muted(main.sub(6., 21., main.width - 8., 18.), desc)
                    }
                    let end = row.sub(row.width - 30., 5., 30., 30.);
                    if enabled {
                        self.transfer_button(end, "→", true, emit("transfer", key.clone()), true)
                    } else if selected.contains(item) {
                        controls::check(self.c, end, t.primary)
                    }
                }
            }
        }
        for (i, (label, enabled, intent)) in buttons.into_iter().enumerate() {
            let b = if narrow {
                r.sub(
                    i as f32 * r.width / 4. + 2.,
                    height + 12.,
                    r.width / 4. - 4.,
                    32.,
                )
            } else {
                rect(r.cx() - 42., r.cy() - 76. + i as f32 * 40., 84., 32.)
            };
            self.transfer_button(b, label, enabled, intent, false);
        }
        if let (Some(Intent::TransferRow(row)), Some((x, y))) = (
            self.s.target(self.s.pressed).map(|t| &t.intent),
            self.s.pointer,
        ) {
            if target.contains(x, y) {
                let slot = self
                    .s
                    .transfer
                    .insertion(y)
                    .saturating_sub(self.s.transfer.offsets[1]);
                self.c.border(target, 10., t.primary);
                self.c.round(
                    target.inset(8.).row(38. + slot as f32 * 42., 2.),
                    1.,
                    t.primary,
                );
            } else if source.contains(x, y) && row.index.is_some() && !row.locked {
                self.c.border(source, 10., t.primary)
            }
        }
    }
}
