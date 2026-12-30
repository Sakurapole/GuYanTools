use super::*;

impl Controller {
    pub(super) fn update_panel_material(&mut self) {
        // Winit may defer HWND creation until the event loop has resumed.
        self.pending_panel_material = self.panel.window().is_visible()
            && !view::window_material(&self.panel, self.images.host_material);
    }

    pub(super) fn apply_appearance(&mut self, dark: bool, material: Material) {
        if (self.images.host_dark, self.images.host_material) == (dark, material) {
            return;
        }
        self.images.host_dark = dark;
        self.images.host_material = material;
        view::theme(&self.panel, dark);
        self.update_panel_material();
        if let Some(dialog) = &self.dissolve {
            view::theme(&dialog.ui, dark);
            view::window_material(&dialog.ui, material);
        }
        // Theme events must not rebind the file model, rewrite the editor or
        // advance the layout revision of either settings client.
        let motion = self.motion();
        for card in &self.layout.cards {
            if let Some(widget) = self.widgets.get(&card.id) {
                let look = card.look.as_ref().unwrap_or(&self.layout.look);
                widget.apply_skin(self.images.skin(look), motion);
            }
        }
        let desk = self.panel.global::<Desk>();
        let look = self
            .layout
            .card(self.selected)
            .filter(|_| self.individual || desk.get_page() != 2)
            .and_then(|card| card.look.as_ref())
            .unwrap_or(&self.layout.look);
        desk.set_skin(self.images.skin(look));
    }

    pub(super) fn arrange(&mut self, reset: bool) {
        let mut occupied = vec![];
        let inactive: Vec<_> = self
            .layout
            .box_stacks
            .iter()
            .flat_map(|s| {
                let active = s
                    .members
                    .iter()
                    .copied()
                    .find(|&id| self.layout.card(id).is_some_and(|c| self.layout.shown(c)))
                    .unwrap_or(s.active);
                s.members.iter().copied().filter(move |&id| id != active)
            })
            .collect();
        for card in &self.layout.cards {
            if inactive.contains(&card.id)
                || (card.kind == Kind::Plugin && self.cards.owner(card).is_none())
            {
                continue;
            }
            if card.pos.work_width != 0 && (!reset || card.locked) {
                occupied.push(
                    selected(&self.screens, &card.pos.monitor)
                        .fit(&card.pos, self.layout.options.adapt),
                );
            }
        }
        for card in &mut self.layout.cards {
            if inactive.contains(&card.id)
                || (card.kind == Kind::Plugin && self.cards.owner(card).is_none())
            {
                continue;
            }
            if card.pos.work_width == 0 || (reset && !card.locked) {
                let preferred = selected(&self.screens, &card.pos.monitor);
                // Try the preferred work area first. Fill another display before
                // overlapping an existing card, including locked cards.
                let mut best = None;
                for screen in std::iter::once(preferred)
                    .chain(self.screens.iter().filter(|s| s.id != preferred.id))
                {
                    let pos = screen.free(card.pos.clone(), &occupied);
                    let rect = screen.fit(&pos, false);
                    let cost = occupied
                        .iter()
                        .map(|other| {
                            let (dx, dy) = rect.overlap(*other);
                            i64::from(dx.max(0)) * i64::from(dy.max(0))
                        })
                        .sum::<i64>();
                    if best.as_ref().is_none_or(|(score, _, _)| cost < *score) {
                        best = Some((cost, pos, rect));
                    }
                    if cost == 0 {
                        break;
                    }
                }
                if let Some((_, pos, rect)) = best {
                    card.pos = pos;
                    occupied.push(rect);
                }
            }
        }
        let shared: Vec<_> = self
            .layout
            .box_stacks
            .iter()
            .filter_map(|s| {
                let id = s
                    .members
                    .iter()
                    .copied()
                    .find(|id| !inactive.contains(id))?;
                Some((id, self.layout.card(id)?.pos.clone()))
            })
            .collect();
        for (id, pos) in shared {
            self.layout.set_position(id, pos);
        }
    }

    pub(super) fn rebuild(&mut self) -> Result<(), PlatformError> {
        self.groups = self.snapshot.groups(&self.layout);
        for (id, widget) in &mut self.widgets {
            if self.layout.card(*id).is_none() {
                widget.hide()?;
                self.snapshot.folders.remove(id);
                if self.drag.as_ref().is_some_and(|d| d.id == *id) {
                    self.drag = None;
                }
            }
        }
        self.widgets.retain(|id, _| self.layout.card(*id).is_some());
        for c in &self.layout.cards {
            if let std::collections::btree_map::Entry::Vacant(entry) = self.widgets.entry(c.id) {
                let widget = Widget::new(c, self.io.tx.clone(), !self.preview)?;
                entry.insert(widget);
            }
        }
        self.images.retain_backgrounds(&self.layout);
        #[cfg(windows)]
        self.refresh_desktop_layer()?;
        self.sync_faces();
        self.sync_card_names();
        Ok(())
    }

    pub(super) fn sync_card_names(&self) {
        let d = self.panel.global::<Desk>();
        d.set_card_names(view::model(
            self.layout
                .cards
                .iter()
                .map(|c| SharedString::from(c.title.as_str())),
        ));
        d.set_rules(view::rules(&self.layout));
        d.set_boxes(view::model(
            self.layout
                .cards
                .iter()
                .filter(|c| c.kind == Kind::Desktop)
                .map(|c| SharedString::from(c.title.as_str())),
        ));
        d.set_pin_count(self.layout.pins.len() as i32);
    }

    pub(super) fn trim_icons(&mut self) {
        self.images.retain_icons(
            self.widgets
                .values()
                .flat_map(|w| w.nav.viewport().map(|f| (f.path.clone(), w.nav.icon_px))),
        );
    }

    /// Preserve free-form layouts on the saved desktop. If a resolution change
    /// packs distinct cards over one another, make a temporary column layout
    /// when there is room for every one of them. No work on pointer motion.
    pub(super) fn fit_card_groups(&mut self) {
        for w in self.widgets.values_mut() {
            w.fitted = None;
        }
        if !self.layout.options.adapt {
            return;
        }
        for screen in &self.screens {
            let cards: Vec<_> = self
                .layout
                .cards
                .iter()
                .filter(|card| {
                    self.layout.shown(card)
                        && (card.kind != Kind::Plugin || self.cards.owner(card).is_some())
                        && selected(&self.screens, &card.pos.monitor).id == screen.id
                })
                .collect();
            let work = screen.work;
            if cards.len() < 2
                || !cards.iter().any(|card| {
                    card.pos.monitor != screen.id
                        || card.pos.work_width != screen.logical(work.w)
                        || card.pos.work_height != screen.logical(work.h)
                })
            {
                continue;
            }
            let mut boxes: Vec<_> = cards
                .iter()
                .map(|card| (card.id, screen.fit(&card.pos, true)))
                .collect();
            if !boxes.iter().enumerate().any(|(i, (_, a))| {
                boxes[..i].iter().any(|(_, b)| {
                    let (x, y) = a.overlap(*b);
                    x > 0 && y > 0
                })
            }) {
                continue;
            }
            boxes.sort_by_key(|(_, r)| (-r.x, r.y));
            let width = boxes.iter().map(|(_, r)| r.w).max().unwrap();
            let height = boxes.iter().map(|(_, r)| r.h).max().unwrap();
            let Some((gap, rows)) = [screen.physical(12), 0].into_iter().find_map(|gap| {
                let cols = (work.w + gap) / (width + gap);
                let rows = (work.h + gap) / (height + gap);
                (cols * rows >= boxes.len() as i32).then_some((gap, rows))
            }) else {
                continue;
            };
            for (index, (id, mut rect)) in boxes.into_iter().enumerate() {
                let i = index as i32;
                rect.x = work.x + work.w - rect.w - (i / rows) * (width + gap);
                rect.y = work.y + (i % rows) * (height + gap);
                if let Some(w) = self.widgets.get_mut(&id) {
                    w.fitted = Some(rect);
                }
            }
        }
    }

    pub(super) fn sync_faces(&mut self) {
        self.fit_card_groups();
        self.update_faces(|_| true);
    }

    pub(super) fn update_faces(&mut self, update: impl Fn(Id) -> bool) {
        self.bridge.changed();
        self.trim_icons();
        let motion = self.motion();
        self.panel.global::<UiTheme>().set_reduced_motion(!motion);
        let d = self.panel.global::<Desk>();
        d.set_reduced(!self.system_motion);
        d.set_prefs((&self.layout.options).into());
        d.set_showing(self.showing);
        let mut count = 0;
        for c in &self.layout.cards {
            if c.kind == Kind::Desktop {
                count += self.groups.get(&c.id).map_or(0, |g| g.items.len());
            }
            if !update(c.id) {
                continue;
            }
            if let Some(widget) = self.widgets.get_mut(&c.id) {
                let screen = selected(&self.screens, &c.pos.monitor);
                widget.nav.scale = screen.scale;
                widget.nav.work_size =
                    Some((screen.logical(screen.work.w), screen.logical(screen.work.h)));
                widget.sync(c, &self.layout, &self.groups, &mut self.images, motion);
                widget.available = c.kind != Kind::Plugin || self.cards.owner(c).is_some();
                if c.kind == Kind::Plugin {
                    widget.ui.set_content(self.cards.content(c));
                }
            }
        }
        d.set_summary(if self.layout.cards.is_empty() {
            "从一个空盒开始，或按文件类型整理桌面。".into()
        } else {
            format!(
                "{} 个组件，已收纳 {} 个桌面项目。{}",
                self.layout.cards.len(),
                count,
                if self.preview {
                    "使用示例文件预览。"
                } else {
                    "双击标题或标签原地改名，拖动左右或底边缩放。"
                }
            )
            .into()
        });
        d.set_cards(view::model(
            self.layout
                .cards
                .iter()
                .map(|c| view::card_row(c, &self.groups)),
        ));
        if self.panel.window().is_visible() || self.preview || update(self.selected) {
            self.sync_selection();
        }
    }

    pub(super) fn sync_selection(&mut self) {
        let d = self.panel.global::<Desk>();
        let Some(card) = self.layout.card(self.selected) else {
            // Removing the last user-created box leaves an empty desktop
            // layout. Clear the form instead of keeping the deleted card's
            // stale values on screen.
            d.set_card(crate::CardRow {
                id: 0,
                title: "".into(),
                kind: "".into(),
                detail: "".into(),
                visible: false,
                locked: false,
                folded: false,
            });
            d.set_name("".into());
            d.set_note("".into());
            d.set_can_remove(false);
            d.set_individual(false);
            d.set_overridden(false);
            d.set_box_hover_expand(0);
            d.set_box_merged(false);
            d.set_location("请先新建收纳盒".into());
            let sample = Layout {
                look: self.layout.look.clone(),
                ..Default::default()
            };
            let groups = examples().groups(&sample);
            let mut images = Images::new(self.io.images.clone(), true);
            d.set_face(Navigation::default().face(
                &sample.cards[0],
                &sample,
                &groups,
                &mut images,
                true,
            ));
            d.set_skin(self.images.skin(&self.layout.look));
            d.set_palette(self.layout.look.palette);
            d.set_font_name(self.layout.look.font.as_str().into());
            return;
        };
        let look = if self.individual || d.get_page() != 2 {
            card.look.as_ref().unwrap_or(&self.layout.look)
        } else {
            &self.layout.look
        };
        d.set_palette(look.palette);
        d.set_skin(self.images.skin(look));
        d.set_card_index(
            self.layout
                .cards
                .iter()
                .position(|c| c.id == self.selected)
                .unwrap_or_default() as i32,
        );
        d.set_card(view::card_row(card, &self.groups));
        d.set_content(self.cards.content(card));
        d.set_box_hover_expand(match card.hover_expand {
            Some(true) => 1,
            Some(false) => 2,
            None => 0,
        });
        d.set_box_merged(self.layout.stack(card.id).is_some());
        d.set_can_remove(
            // A user-created box can be removed even when it is the only box.
            // Only the built-in desktop surface is protected from deletion.
            !card.surface,
        );
        d.set_individual(self.individual);
        d.set_overridden(card.look.is_some());
        d.set_location(card.folder.as_ref().map_or_else(
            || "请选择本机文件夹".into(),
            |p| p.display().to_string().into(),
        ));
        let mut example = card.clone();
        example.look = Some(look.clone());
        d.set_face(Navigation::default().face(
            &example,
            &self.layout,
            &self.groups,
            &mut self.images,
            true,
        ));
    }

    pub(super) fn form(&self) {
        if let Some(c) = self.layout.card(self.selected) {
            let d = self.panel.global::<Desk>();
            d.set_name(c.title.as_str().into());
            d.set_note(c.note.as_str().into());
            d.set_font_name(self.current_look().font.as_str().into());
        }
    }

    pub(super) fn current_look(&self) -> &Look {
        if self.individual {
            if let Some(look) = self
                .layout
                .card(self.selected)
                .and_then(|c| c.look.as_ref())
            {
                return look;
            }
        }
        &self.layout.look
    }

    pub(super) fn edit_rule(&self, index: i32) {
        let d = self.panel.global::<Desk>();
        let rule = self.layout.rules.get(index as usize);
        d.set_rule_index(if rule.is_some() { index } else { -1 });
        d.set_rule_title(rule.map_or("", |r| r.title.as_str()).into());
        d.set_pattern(rule.map_or("*", |r| r.pattern.as_str()).into());
        d.set_suffix(rule.map_or("*", |r| r.suffix.as_str()).into());
        let target = rule.map_or(self.selected, |r| r.target);
        d.set_destination(
            self.layout
                .cards
                .iter()
                .filter(|c| c.kind == Kind::Desktop)
                .position(|c| c.id == target)
                .unwrap_or(0) as i32,
        );
    }

    pub(super) fn key_fields(&self) {
        let d = self.panel.global::<Desk>();
        d.set_toggle_key(self.layout.options.toggle_key.as_str().into());
        d.set_scan_key(self.layout.options.refresh_key.as_str().into());
        d.set_prefs((&self.layout.options).into());
    }

    pub(super) fn sync_keys(&mut self) {
        self.key_fields();
        let o = &self.layout.options;
        if !self.preview && (!o.toggle_key.is_empty() || !o.refresh_key.is_empty()) {
            self.request(Job::Keys([o.toggle_key.clone(), o.refresh_key.clone()]));
        }
    }

    pub(super) fn sync_history(&self) {
        self.panel
            .global::<Desk>()
            .set_backups(view::backups(&self.history));
    }

    pub(super) fn change_history(&mut self, next: History) -> bool {
        if self.pending_history.is_some() || self.read_only {
            self.notice("当前无法更新快照，请稍后重试", true);
            return false;
        }
        if !self.preview {
            self.pending_history = Some(self.history.clone());
            self.send(Job::History(next.clone()));
        }
        self.history = next;
        self.bridge.changed();
        self.sync_history();
        true
    }

    pub(super) fn backup(&mut self, daily: bool) {
        if self.read_only {
            return;
        }
        let mut next = self.history.clone();
        match next.add(&self.layout, &platform::clock(), daily) {
            Ok(true) => {
                if self.change_history(next) && !daily && self.preview {
                    self.notice("已创建当前布局的快照", false);
                }
            }
            Err(e) => self.notice(e, true),
            _ => (),
        }
    }
}
