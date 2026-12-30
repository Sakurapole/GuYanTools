use super::*;
use crate::placement::{snap_move, Rect, ResizeEdge, CARD_SNAP_DISTANCE};

impl Controller {
    #[cfg(not(windows))]
    pub(super) fn desktop_drop_area(&self, point: Point, _: bool) -> bool {
        self.desktop_scanned && platform::desktop_blank(point)
    }

    pub(super) fn queue_drop(&mut self, id: Id, paths: Vec<PathBuf>) -> Result<(), PlatformError> {
        if !self
            .layout
            .card(id)
            .is_some_and(|c| self.layout.shown(c) && c.kind == Kind::Desktop && !c.click_through)
        {
            return Ok(());
        }
        // The Explorer drop can arrive ahead of the first scan or a rename notification.
        // Never trust a dropped path as a source without finding it in a fresh listing.
        let on_desktop = |p: &PathBuf| {
            p.parent().is_some_and(|parent| {
                [self.desktop.as_deref(), self.shared_desktop.as_deref()]
                    .into_iter()
                    .flatten()
                    .any(|root| parent.as_os_str().eq_ignore_ascii_case(root.as_os_str()))
            })
        };
        let paths: Vec<_> = paths.into_iter().filter(on_desktop).take(512).collect();
        if paths.is_empty() {
            self.notice(
                "只接受个人桌面和公共桌面的项目。其他目录请用映射文件夹。",
                true,
            );
            return Ok(());
        }
        let pending = self.pending_drops.entry(id).or_default();
        pending.extend(
            paths
                .into_iter()
                .take(512usize.saturating_sub(pending.len())),
        );
        self.scan();
        Ok(())
    }

    pub(super) fn drop_file(&mut self, target: Id, path: PathBuf) -> Result<(), PlatformError> {
        self.drop_files(target, vec![path])
    }

    pub(super) fn drop_files(
        &mut self,
        target: Id,
        paths: Vec<PathBuf>,
    ) -> Result<(), PlatformError> {
        let valid_target = target == 0
            || self
                .layout
                .card(target)
                .is_some_and(|c| self.layout.shown(c) && c.kind == Kind::Desktop);
        if !valid_target || self.read_only {
            return Ok(());
        }
        let mut next = self.layout.clone();
        let mut added = 0;
        let mut matched = false;
        let keys = paths
            .iter()
            .map(|p| p.to_string_lossy().to_lowercase())
            .collect::<std::collections::HashSet<_>>();
        for item in &self.snapshot.desktop.entries {
            if (!item.hidden || self.layout.options.hidden)
                && keys.contains(&item.path.to_string_lossy().to_lowercase())
            {
                matched = true;
                if next.pins.insert(item.assignment_key().into_owned(), target) != Some(target) {
                    added += 1;
                }
            }
        }
        if target == 0
            && self.snapshot.desktop.entries.iter().any(|item| {
                item.archived.is_some()
                    && keys.contains(&item.path.to_string_lossy().to_lowercase())
            })
        {
            self.notice("已归档的文件需先撤销实际移动，才能放回桌面", true);
            return Ok(());
        }
        if !matched {
            self.notice("项目已移除或不在受管理的桌面上，请刷新后重试", true);
            return Ok(());
        }
        if added == 0 {
            return Ok(());
        }
        if let Err(message) = next.validate() {
            self.notice(message, true);
            return Ok(());
        }
        self.layout = next;
        if let Some(w) = self.widgets.get_mut(&target) {
            w.nav.tab = 0;
            w.nav.start = 0;
            w.nav.first = 0;
            w.ui.set_scroll_offset(0.);
        }
        self.invalidate_move();
        self.rebuild()?;
        self.save_later();
        let status = if target == 0 {
            format!("已从收纳盒移出 {added} 项")
        } else {
            format!("已将 {added} 项加入收纳盒")
        };
        self.notice(&status, false);
        Ok(())
    }

    pub(super) fn file_menu(
        &mut self,
        id: Id,
        index: i32,
        paths: &[PathBuf],
        point: Point,
    ) -> Result<(), PlatformError> {
        #[cfg(not(windows))]
        let _ = (id, index, paths, point);
        #[cfg(windows)]
        if !self.preview && !self.read_only {
            let Some(card) = self
                .layout
                .card(id)
                .filter(|card| self.layout.shown(card) && card.kind.files() && !card.click_through)
            else {
                return Ok(());
            };
            let Some(widget) = self.widgets.get(&id) else {
                return Ok(());
            };
            // A scan can change the list between the pointer event and this
            // handler. Never open a Shell menu for the item that replaced it.
            if paths.is_empty() || widget.nav.visible.paths_for(index as usize) != paths {
                self.notice("项目列表已更新，请重新右键点击", true);
                return Ok(());
            };
            let Some(owner) = widget.native_handle().filter(|hwnd| *hwnd != 0) else {
                return Ok(());
            };
            let mut extras = Vec::new();
            if paths.len() == 1 {
                extras.push(("location", "打开所在目录"));
            }
            let mut pins = Vec::new();
            if card.kind == Kind::Desktop {
                if paths.len() > 1 {
                    extras.push(("release-files", "移出收纳盒"));
                }
                pins = widget.nav.visible.picked_pin_keys(&self.layout.pins);
                if !pins.is_empty() {
                    extras.push(("unpin-file", "恢复规则分组"));
                }
            }
            let outcome = if crate::shell_menu::same_folder(paths.iter().map(PathBuf::as_path)) {
                crate::shell_menu::open(owner, paths, point, &extras)
            } else {
                // The user and public desktop directories may share one box.
                // Offer virtual grouping only when no common Shell menu exists.
                extras.push(("clear-files", "取消选择"));
                Ok(platform::popup(widget.ui.window(), Some(owner), &extras)
                    .and_then(|action| extras.iter().position(|(key, _)| *key == action)))
            };
            self.shell.gesture.reset(platform::left_button_down());
            match outcome {
                Ok(Some(choice)) if extras[choice].0 == "release-files" => {
                    self.drop_files(0, paths.to_vec())?;
                }
                Ok(Some(choice)) if extras[choice].0 == "clear-files" => {
                    widget.nav.visible.pick("clear-files", 0);
                    widget.ui.set_selected(-1);
                    widget.ui.set_selected_count(0);
                }
                Ok(Some(choice)) if extras[choice].0 == "unpin-file" && paths.len() > 1 => {
                    for key in pins {
                        self.layout.pins.remove(&key);
                    }
                    self.invalidate_move();
                    self.rebuild()?;
                    self.save_later();
                }
                Ok(Some(choice)) => self.card_action(id, extras[choice].0, index, Some(point))?,
                Ok(None) => (),
                Err(message) => self.notice(message, true),
            }
        }
        Ok(())
    }

    pub(super) fn card_action(
        &mut self,
        id: Id,
        key: &str,
        index: i32,
        point: Option<Point>,
    ) -> Result<(), PlatformError> {
        if !matches!(key, "box-tab" | "viewport") {
            self.last_tab_click = None;
        }
        let motion = self.motion();
        let Some(card) = self.layout.card(id).cloned() else {
            return Ok(());
        };
        let Some(w) = self.widgets.get_mut(&id) else {
            return Ok(());
        };
        let item = w.nav.visible.get(index as usize).cloned();
        match key {
            "extension-action" if card.kind == Kind::Plugin => {
                let action = self.cards.action(&card, index);
                if let Some(action) = action {
                    let _ = self.dispatch_card_action(id, &action);
                }
            }
            "rename-box" if !self.read_only && self.layout.shown(&card) => {
                self.begin_rename(&card)?;
            }
            "activate-box" => self.activate_box(id, index as Id)?,
            "box-tab" => {
                let member = index as Id;
                let Some(start) = point else { return Ok(()) };
                // Both clicks can be queued on the old HWND before the
                // controller processes the first tab switch.
                if !self.layout.shown(&card)
                    && !(self
                        .layout
                        .card(member)
                        .is_some_and(|m| self.layout.shown(m))
                        && self.last_tab_click.is_some_and(|(last, at, time)| {
                            member == last
                                && desktop::double_click(
                                    at,
                                    start,
                                    time.elapsed(),
                                    platform::double_click_limits(),
                                )
                        }))
                {
                    return Ok(());
                }
                if !self
                    .layout
                    .stack(id)
                    .is_some_and(|s| s.members.contains(&member))
                    || !self.layout.card(member).is_some_and(|c| c.visible)
                {
                    return Ok(());
                }
                let screen = selected(&self.screens, &card.pos.monitor);
                let bounds = w
                    .placed
                    .unwrap_or_else(|| screen.fit(&card.pos, self.layout.options.adapt));
                let bottom = card.look.as_ref().unwrap_or(&self.layout.look).title_bottom;
                let strip = bounds.title_bar(screen.physical(view::HEADER_HEIGHT), bottom);
                self.drag = Some(Drag {
                    id,
                    handle: Handle::BoxTab(member),
                    start,
                    bounds: strip,
                    initial_scale: screen.scale,
                    original: None,
                    active: false,
                    target: None,
                    #[cfg(windows)]
                    desktop: None,
                });
            }
            "toggle-input"
                if !self.read_only && (card.kind.files() || card.kind == Kind::Plugin) =>
            {
                if let Err(message) =
                    self.box_presentation(id, "box-click-through", i32::from(!card.click_through))
                {
                    self.notice(message, true);
                }
            }
            "detach-box" => self.detach_box(id)?,
            "box-order" if card.kind.files() && !self.read_only => {
                if let Err(message) = self.box_presentation(id, key, index) {
                    self.notice(message, true);
                }
            }
            "order-menu" if card.kind.files() && !self.read_only => {
                let labels: Vec<_> = FileOrder::CHOICES
                    .iter()
                    .enumerate()
                    .map(|(i, (key, label))| {
                        let mark = if *key == card.file_order {
                            "✓  "
                        } else {
                            "    "
                        };
                        (i.to_string(), format!("{mark}{label}"))
                    })
                    .collect();
                let choices: Vec<_> = labels
                    .iter()
                    .map(|(key, name)| (key.as_str(), name.as_str()))
                    .collect();
                if let Some(choice) = platform::popup(w.ui.window(), w.native_handle(), &choices)
                    .and_then(|key| key.parse().ok())
                {
                    self.card_action(id, "box-order", choice, point)?;
                }
            }
            "toggle-list" if card.kind.files() && !self.read_only => {
                if let Err(message) =
                    self.box_presentation(id, "box-view", i32::from(!card.list_view))
                {
                    self.notice(message, true);
                }
            }
            "native-menu" => {
                let mut entries = vec![
                    ("settings", "组件设置"),
                    (
                        "lock",
                        if card.locked {
                            "解锁位置"
                        } else {
                            "锁定位置"
                        },
                    ),
                    ("hide", "隐藏组件"),
                ];
                if card.kind.files() && !self.read_only {
                    entries.push((
                        "toggle-list",
                        if card.list_view {
                            "切换为网格"
                        } else {
                            "切换为列表"
                        },
                    ));
                    entries.push(("order-menu", "排序方式…"));
                    entries.push((
                        "toggle-input",
                        if card.click_through {
                            "关闭点击穿透"
                        } else {
                            "开启点击穿透"
                        },
                    ));
                }
                if card.kind == Kind::Plugin && !self.read_only {
                    entries.push((
                        "toggle-input",
                        if card.click_through {
                            "关闭点击穿透"
                        } else {
                            "开启点击穿透"
                        },
                    ));
                }
                if card.kind == Kind::Desktop {
                    entries.push(("ask-dissolve-box", "解散收纳盒"));
                }
                if self.layout.stack(id).is_some() {
                    entries.push(("detach-box", "从合并盒中分离"));
                }
                if let Some(action) = platform::popup(w.ui.window(), w.native_handle(), &entries) {
                    self.card_action(id, &action, index, point)?;
                }
            }
            "ask-dissolve-box" if card.kind == Kind::Desktop && id != 0 && !self.read_only => {
                self.ask_dissolve(&card)?;
            }
            "settings" => {
                self.cancel_assignment();
                self.selected = id;
                self.sync_selection();
                self.form();
                self.panel.global::<Desk>().set_page(0);
                self.open()?;
            }
            "fold" | "lock" | "hide" => {
                w.expanded_by_hover = false;
                if let Some(c) = self.layout.card_mut(id) {
                    match key {
                        "fold" => c.folded = !c.folded,
                        "lock" => c.locked = !c.locked,
                        _ => c.visible = false,
                    }
                }
                if key == "hide" {
                    self.rebuild()?;
                } else {
                    self.sync_faces();
                }
                self.save_later();
                if key == "hide" && self.layout.cards.iter().all(|c| !c.visible) {
                    self.open()?;
                }
            }
            "move" | "size" | "size-left" | "size-right" | "size-bottom" | "size-bottom-left" => {
                let Some(start) = point else {
                    return Ok(());
                };
                let handle = match key {
                    "move" if !card.locked => Handle::Move,
                    _ if !card.locked && !card.folded && !card.click_through && !self.read_only => {
                        let edge = match key {
                            "size" => ResizeEdge::BottomRight,
                            "size-left" if card.kind.files() => ResizeEdge::Left,
                            "size-right" if card.kind.files() => ResizeEdge::Right,
                            "size-bottom" if card.kind.files() => ResizeEdge::Bottom,
                            "size-bottom-left" if card.kind.files() => ResizeEdge::BottomLeft,
                            _ => return Ok(()),
                        };
                        Handle::Resize(edge)
                    }
                    _ => return Ok(()),
                };
                self.drag = Some(self.card_drag(&card, start, handle));
            }
            "viewport" => {
                w.nav.scroll_to(index.max(0) as usize);
                w.nav.refresh_icons(&mut self.images);
                self.trim_icons();
            }
            "tab" | "tabs" => {
                match key {
                    "tab" => {
                        w.nav.tab = index.max(0) as usize;
                        w.nav.first = 0;
                    }
                    _ => w.nav.start = w.nav.start.saturating_add_signed(index as isize),
                }
                w.sync(&card, &self.layout, &self.groups, &mut self.images, motion);
                self.trim_icons();
            }
            "open-file" | "location" => {
                let Some(item) = item else {
                    return Ok(());
                };
                if self.preview {
                    self.notice("独立预览不会打开示例文件", false);
                    return Ok(());
                }
                if key == "open-file"
                    && self.layout.options.navigate
                    && card.kind == Kind::Folder
                    && item.directory
                    && !item.linked
                {
                    w.nav = Navigation {
                        folder: Some(item.path),
                        ..Default::default()
                    };
                    self.snapshot.folders.remove(&id);
                    self.rebuild()?;
                    self.scan();
                } else if key == "location" {
                    if let Some(dir) = item.path.parent() {
                        self.request(Job::Open(dir.to_owned()));
                    }
                } else {
                    self.request(Job::Open(item.path));
                }
            }
            "back" => {
                if let (Some(path), Some(base)) = (&w.nav.folder, &card.folder) {
                    if let Some(parent) = path.parent().filter(|p| p.starts_with(base)) {
                        w.nav = Navigation {
                            folder: Some(parent.to_owned()),
                            ..Default::default()
                        };
                        self.snapshot.folders.remove(&id);
                        self.rebuild()?;
                        self.scan();
                    }
                }
            }
            "unpin-file" if card.kind == Kind::Desktop => {
                if let Some(item) = item {
                    self.layout.pins.remove(item.assignment_key().as_ref());
                    self.invalidate_move();
                    self.rebuild()?;
                    self.save_later();
                }
            }
            _ => (),
        }
        Ok(())
    }

    pub(super) fn begin_file_drag(
        &mut self,
        id: Id,
        index: i32,
        paths: Vec<PathBuf>,
        start: Point,
    ) {
        let Some(card) = self.layout.card(id).filter(|card| {
            !self.read_only
                && card.kind == Kind::Desktop
                && !card.click_through
                && self.layout.shown(card)
        }) else {
            return;
        };
        let Some(item) = self
            .widgets
            .get(&id)
            .and_then(|w| w.nav.visible.get(index as usize))
        else {
            return;
        };
        if paths.first() != Some(&item.path) {
            return;
        }
        self.drag = Some(self.card_drag(card, start, Handle::File(item.clone(), paths)));
    }

    fn card_drag(&self, card: &Card, start: Point, handle: Handle) -> Drag {
        let screen = selected(&self.screens, &card.pos.monitor);
        let bounds = self.widgets[&card.id]
            .fitted
            .unwrap_or_else(|| screen.fit(&card.pos, self.layout.options.adapt));
        #[cfg(windows)]
        let desktop = match &handle {
            Handle::File(item, _) => self.desktop_drag_from_box(item),
            _ => None,
        };
        Drag {
            id: card.id,
            handle,
            start,
            bounds,
            original: Some(card.pos.clone()),
            initial_scale: screen.scale,
            active: false,
            target: None,
            #[cfg(windows)]
            desktop,
        }
    }

    pub(super) fn drag_to(
        &mut self,
        cursor: Option<Point>,
        live: bool,
    ) -> Result<(), PlatformError> {
        let Some(mut drag) = self.drag.take() else {
            return Ok(());
        };
        let Some(point) = cursor else {
            self.drag = Some(drag);
            self.cancel_drag();
            return Ok(());
        };
        if let Handle::BoxTab(member) = drag.handle {
            return self.drag_box_tab(drag, member, point, live);
        }
        let card = self.layout.card(drag.id).cloned();
        if card.is_none() && drag.id != 0 {
            self.clear_drop();
            return Ok(());
        }
        let (dx, dy) = drag.delta(point);
        if dx.abs() > 4 || dy.abs() > 4 {
            drag.active = true;
        }
        if drag.active {
            if let Handle::File(item, paths) = &drag.handle {
                let target = self
                    .layout
                    .cards
                    .iter()
                    .find(|c| {
                        c.id != drag.id
                            && c.kind == Kind::Desktop
                            && !c.click_through
                            && self.layout.shown(c)
                            && self.widgets.get(&c.id).is_some_and(|w| {
                                w.placed.is_some_and(|r| r.contains(point)) && w.hit(point)
                            })
                    })
                    .map(|c| c.id);
                if drag.target != target {
                    self.clear_drop();
                    if let Some(w) = target.and_then(|id| self.widgets.get(&id)) {
                        w.ui.set_drop_target(true);
                    }
                    drag.target = target;
                }
                if !live {
                    self.clear_drop();
                    if drag.id != 0 {
                        // A full rescan can arrive between press and release. If
                        // any file left the source box, don't perform a partial drop.
                        let current = self.widgets.get(&drag.id).filter(|_| {
                            card.as_ref().is_some_and(|c| {
                                c.kind == Kind::Desktop && self.layout.shown(c) && !c.click_through
                            })
                        });
                        if !current.is_some_and(|widget| widget.nav.visible.contains_paths(paths)) {
                            self.notice("所选项目已变化，请重新选择", true);
                            return Ok(());
                        }
                    }
                    if let Some(target) = target {
                        if drag.id != 0 && paths.len() > 1 {
                            self.drop_files(target, paths.clone())?;
                        } else if drag.id == 0 {
                            #[cfg(windows)]
                            self.drop_files(target, self.selected_files(&item.path))?;
                        } else {
                            self.drop_file(target, item.path.clone())?;
                        }
                    } else if self.desktop_drop_area(point, drag.id == 0) {
                        #[cfg(windows)]
                        if let Some(desktop) = &drag.desktop {
                            self.place_desktop_icon(
                                desktop,
                                point,
                                (drag.id != 0).then_some(paths.as_slice()),
                            )?;
                        } else if item.archived.is_some() {
                            self.notice("已归档的文件需先撤销实际移动，才能放回桌面", true);
                        } else {
                            self.notice("未找到对应的桌面图标，请刷新后重试", true);
                        }
                        #[cfg(not(windows))]
                        if drag.id != 0 {
                            self.drop_files(0, paths.clone())?;
                        }
                    }
                }
            } else if let Some(card) = card {
                let screen = drag.screen(&self.screens, point, &card.pos.monitor);
                let mut r = drag.bounds;
                if matches!(drag.handle, Handle::Move) {
                    let scale = screen.scale / drag.initial_scale;
                    r.x = point.x - ((drag.start.x - drag.bounds.x) as f32 * scale).round() as i32;
                    r.y = point.y - ((drag.start.y - drag.bounds.y) as f32 * scale).round() as i32;
                    r.w = screen.physical(card.pos.width);
                    r.h = screen.physical(card.pos.height);
                    let title_bottom = card.look.as_ref().unwrap_or(&self.layout.look).title_bottom;
                    let bar = screen.physical(view::HEADER_HEIGHT);
                    let header = r.title_bar(bar, title_bottom);
                    let eligible = card.kind == Kind::Desktop && !card.surface && !self.read_only;
                    let neighbors: Vec<_> = self
                        .layout
                        .cards
                        .iter()
                        .filter(|other| other.id != card.id && self.layout.shown(other))
                        .filter_map(|other| {
                            let widget = self.widgets.get(&other.id)?;
                            let bounds = widget.placed?;
                            let other_screen = selected(&self.screens, &other.pos.monitor);
                            let other_look = other.look.as_ref().unwrap_or(&self.layout.look);
                            let title =
                                (other.kind == Kind::Desktop && !other.surface).then(|| {
                                    bounds.title_bar(
                                        other_screen.physical(view::HEADER_HEIGHT),
                                        other_look.title_bottom,
                                    )
                                });
                            (!widget.unavailable).then_some((other.id, bounds, title))
                        })
                        .collect();
                    let target = eligible
                        .then(|| {
                            neighbors
                                .iter()
                                .filter_map(|&(id, _, title)| {
                                    let (x, y) = header.overlap(title?);
                                    (x >= screen.physical(32) && y >= bar / 3)
                                        .then_some((x * y, id))
                                })
                                .max()
                                .map(|(_, id)| id)
                        })
                        .flatten();
                    if drag.target != target || !live {
                        self.clear_drop();
                        if live {
                            if let Some(widget) = target.and_then(|id| self.widgets.get(&id)) {
                                widget.ui.set_drop_target(true);
                            }
                            if let Some(target) = target.and_then(|id| self.layout.card(id)) {
                                if let Some(source) = self.widgets.get(&card.id) {
                                    source.ui.set_merge_hint(
                                        format!("松开合并到 {}", target.title).into(),
                                    );
                                }
                            }
                        }
                        drag.target = target;
                    }
                    if !live {
                        if let Some(target) =
                            target.filter(|&target| self.layout.merge_boxes(card.id, target))
                        {
                            if let Some(widget) = self.widgets.get_mut(&card.id) {
                                widget.hide()?;
                            }
                            self.selected = target;
                            self.rebuild()?;
                            self.form();
                            self.save_later();
                            self.notice("已合并收纳盒，单击标签切换，拖出标签可分离", false);
                            return Ok(());
                        }
                    }
                    if target.is_none() && self.layout.options.snap {
                        let height = self
                            .widgets
                            .get(&card.id)
                            .and_then(|w| w.placed)
                            .map_or(r.h, |placed| {
                                (placed.h as f32 * screen.scale / drag.initial_scale).round() as i32
                            })
                            .clamp(bar.min(r.h), r.h);
                        let shift = if title_bottom { r.h - height } else { 0 };
                        let shown = Rect {
                            y: r.y + shift,
                            h: height,
                            ..r
                        };
                        let snapped = snap_move(
                            shown,
                            screen.work,
                            neighbors.iter().map(|(_, rect, _)| *rect),
                            screen.physical(CARD_SNAP_DISTANCE),
                        );
                        r.x = snapped.x;
                        r.y = snapped.y - shift;
                    }
                }
                let position = if let Handle::Resize(edge) = drag.handle {
                    let defaults = (264, if card.kind.files() { 216 } else { 164 }, 1600, 1200);
                    let limits = self
                        .cards
                        .owner(&card)
                        .map_or(defaults, |owner| owner.widget.limits());
                    screen.resize(r, edge, (dx, dy), limits)
                } else {
                    screen.capture(r, false)
                };
                let relayout = matches!(drag.handle, Handle::Resize(_))
                    || drag
                        .original
                        .as_ref()
                        .is_some_and(|prior| prior.monitor != position.monitor);
                if let Some(w) = self.widgets.get_mut(&drag.id) {
                    w.fitted = None;
                }
                self.layout.set_position(drag.id, position);
                if !live {
                    // Only the moved card needs fresh viewport metrics when it changes
                    // displays or size. Group membership and Explorer tiles are unchanged.
                    if relayout {
                        self.update_faces(|id| id == drag.id);
                    }
                    self.save_later();
                }
            }
        }
        if live {
            self.drag = Some(drag);
        }
        Ok(())
    }

    fn drag_box_tab(
        &mut self,
        mut drag: Drag,
        member: Id,
        point: Point,
        live: bool,
    ) -> Result<(), PlatformError> {
        let Some(card) = self.layout.card(member).filter(|c| c.visible) else {
            self.clear_drop();
            return Ok(());
        };
        let source_shown = self
            .layout
            .card(drag.id)
            .is_some_and(|c| self.layout.shown(c));
        if !self
            .layout
            .stack(drag.id)
            .is_some_and(|s| s.members.contains(&member))
            || (!source_shown && !self.layout.shown(card))
        {
            self.clear_drop();
            return Ok(());
        }
        let (dx, dy) = drag.delta(point);
        let threshold = (4. * drag.initial_scale).round() as i32;
        drag.active |= dx.abs().max(dy.abs()) > threshold;
        let outside = !drag.bounds.contains(point);
        let separate = source_shown && drag.active && outside && !self.read_only;
        if live {
            // Never modify membership, geometry or the saved layout on move.
            if drag.target.is_some() != separate {
                drag.target = separate.then_some(member);
                if let Some(w) = self.widgets.get(&drag.id) {
                    w.ui.set_merge_hint(if separate {
                        format!("松开分离「{}」", card.title).into()
                    } else {
                        "".into()
                    });
                }
            }
            self.drag = Some(drag);
            return Ok(());
        }
        self.clear_drop();
        let previous = self.last_tab_click.take();
        if !drag.active && !outside {
            // Activating a tab swaps the card HWND. Match releases by box ID
            // and screen coordinates, even across two different HWNDs.
            let now = Instant::now();
            if !self.read_only
                && self.layout.shown(card)
                && previous.is_some_and(|(id, at, time)| {
                    id == member
                        && desktop::double_click(
                            at,
                            point,
                            now.saturating_duration_since(time),
                            platform::double_click_limits(),
                        )
                })
            {
                let card = card.clone();
                return self.begin_rename(&card);
            }
            if !source_shown {
                return Ok(());
            }
            self.last_tab_click = Some((member, point, now));
            return self.activate_box(drag.id, member);
        }
        if separate {
            let screen = drag.screen(&self.screens, point, &card.pos.monitor);
            let mut rect = screen.fit(&card.pos, false);
            let bottom = card.look.as_ref().unwrap_or(&self.layout.look).title_bottom;
            rect.x = point.x - rect.w / 2;
            rect.y = if bottom {
                point.y + screen.physical(22) - rect.h
            } else {
                point.y - screen.physical(22)
            };
            let position = screen.capture(rect, self.layout.options.snap);
            self.layout.detach_box(member);
            self.layout.set_position(member, position);
            self.sync_faces();
            self.save_later();
        }
        Ok(())
    }

    pub(super) fn activate_box(&mut self, current: Id, target: Id) -> Result<(), PlatformError> {
        if current == target || !self.layout.card(target).is_some_and(|c| c.visible) {
            return Ok(());
        }
        let Some(stack) = self
            .layout
            .box_stacks
            .iter_mut()
            .find(|s| s.members.contains(&current) && s.members.contains(&target))
        else {
            return Ok(());
        };
        stack.active = target;
        if let Some(widget) = self.widgets.get_mut(&current) {
            widget.hide()?;
        }
        if let Some(widget) = self.widgets.get_mut(&target) {
            widget.reveal_now();
        }
        self.fit_card_groups();
        self.update_faces(|id| id == target || id == current);
        self.save_later();
        Ok(())
    }

    pub(super) fn detach_box(&mut self, id: Id) -> Result<(), PlatformError> {
        if self.read_only || self.layout.stack(id).is_none() {
            return Ok(());
        }
        let card = self.layout.card(id).unwrap();
        let screen = selected(&self.screens, &card.pos.monitor);
        let occupied: Vec<_> = self
            .layout
            .cards
            .iter()
            .filter(|c| self.layout.shown(c))
            .map(|c| selected(&self.screens, &c.pos.monitor).fit(&c.pos, self.layout.options.adapt))
            .collect();
        let position = screen.free(card.pos.clone(), &occupied);
        self.layout.detach_box(id);
        self.layout.set_position(id, position);
        self.rebuild()?;
        self.save_later();
        Ok(())
    }

    #[cfg(windows)]
    pub(super) fn sync_drag_preview(&mut self, cursor: Option<Point>) {
        if let (
            Some(point),
            Some(Drag {
                handle: Handle::BoxTab(id),
                target,
                initial_scale,
                ..
            }),
        ) = (cursor, self.drag.as_ref())
        {
            if target.is_none() || self.preview {
                self.drag_preview = None;
            } else if let Some(preview) = &self.drag_preview {
                preview.follow(point);
            } else if let Some(card) = self.layout.card(*id) {
                self.drag_preview =
                    crate::surface::DragPreview::tab(&card.title, point, *initial_scale);
            }
            return;
        }
        let source = self.drag.as_ref().and_then(|drag| match &drag.handle {
            Handle::File(item, paths) if drag.active => {
                Some((item, drag.initial_scale, paths.len()))
            }
            _ => None,
        });
        if let (Some(point), Some((item, scale, count))) = (cursor, source) {
            if let Some(preview) = &self.drag_preview {
                preview.follow(point);
            } else if !self.preview {
                self.drag_preview = crate::surface::DragPreview::new(
                    self.images.tile(item, true, (42. * scale).round() as i32),
                    point,
                    scale,
                    count,
                );
            }
        } else {
            self.drag_preview = None;
        }
    }

    pub(super) fn cancel_drag(&mut self) {
        self.last_tab_click = None;
        if let Some(drag) = self.drag.take() {
            if let Some(original) = drag.original {
                self.layout.set_position(drag.id, original);
                self.fit_card_groups();
            }
        }
        #[cfg(windows)]
        {
            self.drag_preview = None;
        }
        self.clear_drop();
    }

    pub(super) fn clear_drop(&self) {
        for w in self.widgets.values() {
            w.ui.set_drop_target(false);
            w.ui.set_merge_hint("".into());
        }
    }
}
