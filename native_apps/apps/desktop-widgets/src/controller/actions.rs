use super::*;

impl Controller {
    pub(super) fn panel_action(
        &mut self,
        key: &str,
        value: i32,
        text: &str,
        now: Instant,
    ) -> Result<(), PlatformError> {
        let i = value as usize;
        let current = self.selected;
        match key {
            "dismiss" => {
                self.cancel_assignment();
                if self.preview {
                    self.close(now)?;
                } else {
                    self.flush();
                    self.panel.hide()?;
                }
            }
            "page" => {
                self.sync_selection();
                self.form();
                if value == 1 {
                    self.edit_rule(self.panel.global::<Desk>().get_rule_index());
                }
                if value == 6 {
                    self.key_fields();
                }
            }
            "toggle" => {
                self.set_showing(!self.showing, false);
            }
            "show-desktop" => self.request(Job::ShowDesktop),
            "refresh" => {
                self.refresh()?;
                self.notice(
                    if self.preview {
                        "预览模式使用示例文件"
                    } else {
                        "已请求刷新分组，原文件位置不变"
                    },
                    false,
                );
            }
            "desktop" => {
                if let Some(path) = self.desktop.clone() {
                    self.request(Job::Open(path));
                }
            }
            "arrange" => {
                self.arrange(true);
                self.sync_faces();
                self.save_later();
                self.notice("已重新摆放未锁定的组件", false);
            }
            "choose" => {
                if let Some(c) = self.layout.cards.get(i) {
                    self.selected = c.id;
                    self.sync_selection();
                    self.form();
                }
            }
            "scope" => {
                self.individual = value == 1;
                self.sync_selection();
                self.form();
            }
            "assign" | "mark-assign" | "filter-assign" | "select-results" | "cancel-assign"
            | "apply-assign" => {
                self.assign_action(key, value, text)?;
            }
            "add-folder" => self.request(Job::Pick(Picker::Folder(None))),
            "remap" => self.request(Job::Pick(Picker::Folder(Some(current)))),
            "picture" => self.request(Job::Pick(Picker::Picture(
                self.individual.then_some(current),
            ))),
            "choose-rule" => self.edit_rule(value),
            "backup" => self.backup(false),
            "delete-backup" => {
                if let Some(i) = self.history.0.iter().position(|b| b.id == value) {
                    let mut next = self.history.clone();
                    next.0.remove(i);
                    self.change_history(next);
                }
            }
            "restore" => {
                if let Some(b) = self.history.0.iter().find(|b| b.id == value) {
                    self.apply_layout(b.layout.clone())?;
                } else {
                    self.notice("该快照已过期，请重新选择", true);
                }
            }
            "import-layout" | "import-rules" => self.request(Job::Import(
                Box::new(self.layout.clone()),
                key == "import-rules",
            )),
            "cancel-import" => {
                self.pending_import = None;
                self.panel.global::<Desk>().set_confirm_action("".into());
                self.panel.global::<Desk>().set_confirm("".into());
                self.notice("已取消导入", false);
            }
            "apply-import" => {
                self.panel.global::<Desk>().set_confirm_action("".into());
                self.panel.global::<Desk>().set_confirm("".into());
                if let Some(next) = self.pending_import.take() {
                    self.apply_layout(next)?;
                }
            }
            "export-layout" | "export-rules" => self.request(Job::Export(
                Box::new(self.layout.clone()),
                key == "export-rules",
            )),
            "preview" | "include" | "check-all" | "cancel-transfer" | "move" | "undo"
            | "finish" => self.file_action(key, i),
            "shortcuts" => {
                let d = self.panel.global::<Desk>();
                let toggle = d.get_toggle_key().trim().to_owned();
                let refresh = d.get_scan_key().trim().to_owned();
                if (!toggle.is_empty() && toggle.eq_ignore_ascii_case(&refresh))
                    || toggle.len() > 64
                    || refresh.len() > 64
                {
                    self.notice("请输入两个不同的有效快捷键", true);
                } else {
                    self.request(Job::Keys([toggle, refresh]));
                }
            }
            "reset-theme" | "color" | "custom-color" | "opacity" | "radius" | "shade"
            | "opaque" | "cover" | "clear-picture" | "icons" | "text-size" | "font" | "shadow"
            | "border" | "title" | "tabs-bottom" | "title-bottom" | "title-size" | "tab-size"
            | "blur" | "color-mode" | "material" => {
                self.style(key, value, text);
            }
            "detach-box" => self.detach_box(current)?,
            "box-view" | "box-order" | "box-click-through" => {
                if let Err(message) = self.box_presentation(current, key, value) {
                    self.notice(message, true);
                }
            }
            "add-extension" => {
                let key = if text.is_empty() {
                    self.cards.key(value).unwrap_or_default()
                } else {
                    text.to_string()
                };
                if let Err(message) = self.add_card(&key) {
                    self.notice(message, true);
                }
            }
            "reconnect-extension" => {
                if let Err(message) = self.reconnect_card(value as Id) {
                    self.notice(message, true);
                }
            }
            "extension-action" => {
                if let Some(action) = self
                    .layout
                    .card(current)
                    .and_then(|card| self.cards.action(card, value))
                {
                    let _ = self.dispatch_card_action(current, &action);
                }
            }
            "presets" | "add-box" | "remove" | "dissolve-box" | "box-hover-expand" | "rename"
            | "save-note" | "visible" | "lock" | "fold" | "rule-up" | "rule-down"
            | "rule-enabled" | "save-rule" | "delete-rule" | "clear-pins" => {
                self.edit(key, value, text, None)?;
            }
            _ => self.option(key, value)?,
        }
        Ok(())
    }

    /// Both panels and the on-card menu work against the same cached group.
    /// Neither a view switch nor a sort changes ownership or the Explorer layer.
    pub(super) fn box_presentation(
        &mut self,
        id: Id,
        key: &str,
        value: i32,
    ) -> Result<(), &'static str> {
        if self.read_only {
            return Err("DESKTOP_READ_ONLY");
        }
        let card = self.layout.card_mut(id).ok_or("DESKTOP_STALE")?;
        if !card.kind.files() && !(key == "box-click-through" && card.kind == Kind::Plugin) {
            return Err("DESKTOP_INPUT_INVALID");
        }
        match key {
            "box-click-through" if (0..=1).contains(&value) => {
                if card.click_through == (value == 1) {
                    return Ok(());
                }
                card.click_through = value == 1;
                self.update_faces(|candidate| candidate == id);
                self.save_later();
                return Ok(());
            }
            "box-view" if (0..=1).contains(&value) => {
                if card.list_view == (value == 1) {
                    return Ok(());
                }
                card.list_view = value == 1;
            }
            "box-order" => {
                let &(order, _) = FileOrder::CHOICES
                    .get(value as usize)
                    .ok_or("DESKTOP_INPUT_INVALID")?;
                if card.file_order == order {
                    return Ok(());
                }
                card.file_order = order;
                self.sort_box(id);
            }
            _ => return Err("DESKTOP_INPUT_INVALID"),
        }
        if let Some(widget) = self.widgets.get_mut(&id) {
            widget.nav.first = 0;
            widget.ui.set_scroll_offset(0.);
        }
        self.update_faces(|candidate| candidate == id);
        self.save_later();
        Ok(())
    }

    fn sort_box(&mut self, id: Id) {
        if let (Some(group), Some(card)) = (self.groups.get_mut(&id), self.layout.card(id)) {
            group.sort(card.effective_order(&self.layout.options));
        }
    }

    pub(super) fn edit(
        &mut self,
        key: &str,
        value: i32,
        text: &str,
        note: Option<&str>,
    ) -> Result<(), PlatformError> {
        let mut next = self.layout.clone();
        let mut selected = self.selected;
        let mut rule = None;
        let mut refresh_form = false;
        let i = value as usize;
        let index = self.panel.global::<Desk>().get_rule_index();
        match key {
            "presets" => {
                match next.add_presets() {
                    Ok(id) => selected = id,
                    Err(message) => {
                        self.notice(message, true);
                        return Ok(());
                    }
                }
                rule = Some(0);
                refresh_form = true;
                self.set_showing(true, false);
            }
            "add-box" => {
                let kind = Kind::Desktop;
                match next.add(kind) {
                    Err(e) => {
                        self.notice(e, true);
                        return Ok(());
                    }
                    Ok(id) => selected = id,
                }
                self.set_showing(true, false);
                refresh_form = true;
            }
            "remove" => {
                if value as Id != selected {
                    return Ok(());
                }
                let removal = if next.card(selected).is_some_and(|c| c.kind == Kind::Desktop) {
                    self.snapshot.dissolve_box(&mut next, selected)
                } else {
                    next.remove(selected)
                };
                if let Err(e) = removal {
                    self.notice(e, true);
                    return Ok(());
                }
                self.pending_drops.remove(&selected);
                selected = next.selection();
                refresh_form = true;
            }
            "dissolve-box" if !self.read_only => {
                let id = value as Id;
                if let Err(reason) = self.snapshot.dissolve_box(&mut next, id) {
                    self.notice(reason, true);
                    return Ok(());
                }
                self.pending_drops.remove(&id);
                if selected == id {
                    selected = next.selection();
                }
                refresh_form = true;
            }
            "save-card" | "rename" | "save-note" | "visible" | "lock" | "fold"
            | "box-hover-expand" => {
                let Some(c) = next.card_mut(selected) else {
                    return Ok(());
                };
                match key {
                    "save-card" | "rename" => {
                        if !label(text, 32) {
                            self.notice("组件名称需要 1 到 32 个字符", true);
                            return Ok(());
                        }
                        if let Some(body) = note {
                            if !self.cards.editable(c) || body.chars().count() > 1500 {
                                self.notice("组件文本最多 1500 字", true);
                                return Ok(());
                            }
                            c.note = body.into();
                        }
                        c.title = text.trim().into();
                    }
                    "save-note" => {
                        if !self.cards.editable(c) || text.chars().count() > 1500 {
                            self.notice("组件文本最多 1500 字", true);
                            return Ok(());
                        }
                        c.note = text.into();
                    }
                    "visible" => {
                        c.visible = !c.visible;
                        if c.visible {
                            self.set_showing(true, false);
                        }
                    }
                    "lock" => c.locked = !c.locked,
                    "box-hover-expand" if c.kind == Kind::Desktop => {
                        c.hover_expand = match value {
                            1 => Some(true),
                            2 => Some(false),
                            _ => None,
                        };
                    }
                    "box-hover-expand" => return Ok(()),
                    _ => c.folded = !c.folded,
                }
            }
            "rule-up" | "rule-down" => {
                let dest = if key == "rule-up" {
                    i.saturating_sub(1)
                } else {
                    i.saturating_add(1)
                };
                if i >= next.rules.len() || dest >= next.rules.len() {
                    return Ok(());
                }
                next.rules.swap(i, dest);
                rule = Some(dest as i32);
            }
            "rule-enabled" => {
                if let Some(r) = next.rules.get_mut(i) {
                    r.enabled = !r.enabled;
                }
            }
            "save-rule" => {
                let d = self.panel.global::<Desk>();
                let Some(target) = next
                    .cards
                    .iter()
                    .filter(|c| c.kind == Kind::Desktop)
                    .nth(d.get_destination() as usize)
                    .map(|c| c.id)
                else {
                    self.notice("请先选择有效的目标盒子", true);
                    return Ok(());
                };
                let mut updated =
                    Rule::new(d.get_rule_title().trim(), d.get_suffix().trim(), target);
                updated.pattern = d.get_pattern().trim().into();
                if let Some(old) = next.rules.get_mut(index as usize) {
                    updated.enabled = old.enabled;
                    *old = updated;
                    rule = Some(index);
                } else {
                    rule = Some(next.rules.len() as i32);
                    next.rules.push(updated);
                }
            }
            "delete-rule" if i < next.rules.len() => {
                next.rules.remove(i);
                rule = Some((next.rules.len() as i32 - 1).min(value));
            }
            "clear-pins" => next.pins.clear(),
            _ => return Ok(()),
        }
        if let Err(e) = next.validate() {
            self.notice(e, true);
            return Ok(());
        }
        self.selected = selected;
        if selected == 0 {
            self.individual = false;
        }
        self.layout = next;
        self.arrange(false);
        self.invalidate_move();
        self.rebuild()?;
        self.save_later();
        if refresh_form {
            self.form();
        }
        if matches!(key, "add-box" | "remove" | "dissolve-box" | "presets") {
            self.scan();
        }
        if key == "presets" {
            let message = if self.preview {
                "已按类型分组，可在整理规则中修改"
            } else {
                "已按类型分组，点击“查看桌面”可查看收纳盒"
            };
            self.notice(message, false);
        } else if !self.preview && matches!(key, "add-box") {
            self.notice("组件已创建，点击右上角“查看桌面”可查看", false);
        } else if key == "dissolve-box" {
            self.notice("收纳盒已解散，文件路径保持不变", false);
        }
        if let Some(r) = rule {
            self.edit_rule(r);
        }
        if matches!(
            key,
            "save-rule" | "rule-up" | "rule-down" | "delete-rule" | "clear-pins" | "rule-enabled"
        ) {
            self.notice("分组已更新，原文件位置不变", false);
        } else if matches!(key, "save-card" | "rename" | "save-note") {
            self.notice("已更新组件内容", false);
        }
        Ok(())
    }

    fn apply_layout(&mut self, next: Layout) -> Result<(), PlatformError> {
        if self.read_only || self.busy || self.pending_history.is_some() {
            self.notice("快照仍在保存或存储不可用，请稍后重试", true);
        } else if self.preview {
            self.replace(next)?;
        } else {
            self.cancel_drag();
            self.flush();
            self.request(Job::Apply(Box::new(self.layout.clone()), Box::new(next)));
        }
        Ok(())
    }

    pub(super) fn replace(&mut self, layout: Layout) -> Result<(), PlatformError> {
        self.rename = None;
        self.dissolve = None;
        if let Err(e) = layout.validate() {
            self.notice(e, true);
            return Ok(());
        }
        let old_keys = [
            self.layout.options.toggle_key.clone(),
            self.layout.options.refresh_key.clone(),
        ];
        self.cancel_assignment();
        self.layout = layout;
        self.layout.migrate_plugins();
        self.cards.reset_views();
        self.bind_cards();
        self.individual = false;
        self.sync_desktop(false);
        self.selected = self.layout.selection();
        self.drag = None;
        self.snapshot.folders.clear();
        self.pending_drops.clear();
        for w in self.widgets.values_mut() {
            w.ui.set_scroll_offset(0.);
            w.nav = Navigation::default();
        }
        self.arrange(false);
        self.invalidate_move();
        self.rebuild()?;
        self.form();
        self.edit_rule(0);
        if old_keys
            != [
                self.layout.options.toggle_key.clone(),
                self.layout.options.refresh_key.clone(),
            ]
        {
            // Clear old bindings even when both restored values are empty.
            self.request(Job::Keys([
                self.layout.options.toggle_key.clone(),
                self.layout.options.refresh_key.clone(),
            ]));
        }
        self.key_fields();
        self.scan();
        self.save_later();
        self.notice("已应用配置，文件和撤销记录保持不变", false);
        Ok(())
    }

    fn style(&mut self, key: &str, value: i32, text: &str) {
        let mut look = self.current_look().clone();
        match key {
            "reset-theme" => look = Look::default(),
            "color" => {
                look.palette = value.clamp(0, 5);
                look.custom_color = None;
            }
            "custom-color" => {
                let Some(rgb) = parse_rgb(text) else {
                    self.notice("请输入有效的背景色，例如 #4085CD 或 #48C", true);
                    return;
                };
                look.custom_color = Some(format!("#{rgb:06X}"));
            }
            "color-mode" => {
                look.color_mode = match value {
                    1 => ColorMode::Light,
                    2 => ColorMode::Dark,
                    _ => ColorMode::FollowApp,
                }
            }
            "material" => {
                look.material = match value {
                    1 => Material::Normal,
                    2 => Material::Acrylic,
                    3 => Material::LiquidGlass,
                    _ => Material::FollowApp,
                }
            }
            "opacity" => look.opacity = value.clamp(30, 100),
            "radius" => look.radius = value.clamp(0, 30),
            "shade" => look.title_shade = value.clamp(0, 50),
            "blur" => look.blur = value.clamp(0, 16),
            "title-bottom" => look.title_bottom = !look.title_bottom,
            "title-size" => look.title_size = value.clamp(11, 22),
            "tab-size" => look.tab_size = value.clamp(10, 16),
            "opaque" => look.hover_opaque = !look.hover_opaque,
            "clear-picture" => look.picture = None,
            "cover" => look.cover = !look.cover,
            "icons" => look.icon_size = value.clamp(24, 54),
            "text-size" => look.font_size = value.clamp(11, 18),
            "font" => {
                if !label(text, 64) {
                    self.notice("请输入有效字体名称", true);
                    return;
                }
                look.font = text.trim().into();
            }
            "shadow" => look.shadow = !look.shadow,
            "border" => look.border = !look.border,
            "title" => look.title_bar = !look.title_bar,
            "tabs-bottom" => look.tabs_bottom = !look.tabs_bottom,
            _ => return,
        }
        if self.individual {
            if let Some(c) = self.layout.card_mut(self.selected) {
                c.look = (key != "reset-theme").then_some(look);
            }
        } else {
            self.layout.look = look;
        }
        if key == "reset-theme" {
            self.form();
        }
        self.images.retain_backgrounds(&self.layout);
        self.sync_faces();
        self.save_later();
    }

    fn option(&mut self, key: &str, value: i32) -> Result<(), PlatformError> {
        let o = &mut self.layout.options;
        match key {
            "watch" => o.watch = !o.watch,
            "desktop-menu" if !self.preview && !self.read_only => o.desktop_menu = !o.desktop_menu,
            "double-click" if !self.preview && !self.read_only => o.double_click = !o.double_click,
            "group-folders" => o.group_folders = !o.group_folders,
            "collect" => o.collect_unmatched = !o.collect_unmatched,
            "hidden" => o.hidden = !o.hidden,
            "hover-expand" => o.hover_expand = !o.hover_expand,
            "hover-tabs" => o.hover_tabs = !o.hover_tabs,
            "navigate" => o.navigate = !o.navigate,
            "animations" => o.animations = !o.animations,
            "native-menu" => o.native_menu = !o.native_menu,
            "snap" => o.snap = !o.snap,
            "adapt" => o.adapt = !o.adapt,
            "sort" => o.sort = value.clamp(0, 2),
            "daily" => o.daily = !o.daily,
            "keep" => o.keep_days = value.clamp(1, 30),
            _ => return Ok(()),
        }
        if key == "watch" && o.watch {
            self.scan();
        } else if key == "watch" {
            let _ = self.io.scans.send(crate::watch::Command::Pause);
        }
        if matches!(key, "desktop-menu" | "double-click") {
            self.sync_desktop(false);
        }
        if key == "daily" {
            self.last_day = 0;
        }
        if key == "collect" {
            self.invalidate_move();
        }
        if key == "sort" {
            let inherited: Vec<_> = self
                .layout
                .cards
                .iter()
                .filter(|c| c.kind.files() && c.file_order.is_none())
                .map(|c| c.id)
                .collect();
            for &id in &inherited {
                self.sort_box(id);
            }
            self.update_faces(|id| inherited.contains(&id));
        } else if matches!(key, "hidden" | "collect" | "group-folders") {
            self.rebuild()?;
        } else {
            self.sync_faces();
        }
        self.save_later();
        Ok(())
    }
}
