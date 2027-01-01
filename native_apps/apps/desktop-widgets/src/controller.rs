mod actions;
mod assignment;
mod bridge;
mod cards;
mod desktop;
mod dissolve;
mod files;
mod input;
#[cfg(windows)]
mod overlay;
mod rename;
mod sync;
#[cfg(test)]
mod tests;

use crate::{
    backup::History,
    model::*,
    organizer::{Group, Item, Listing, Snapshot},
    placement::{selected, Point, Screen},
    platform,
    transfer::{Batch, Preview},
    view::{self, Images, Navigation},
    window::{Drag, Handle, Scene, Widget},
    worker::{Event, Initial, Job, Picker, Scan, Workers},
    Desk, SettingsWindow, TransferRow, UiTheme,
};
use guyantools_app_sdk::{AppEvent, GuyanApp, WindowAction};
use slint::{winit_030::WinitWindowAccessor, ComponentHandle, PlatformError, SharedString};
use std::{
    collections::BTreeMap,
    path::PathBuf,
    time::{Duration, Instant},
};

#[derive(Default)]
struct Moves {
    journal: Option<Batch>,
    preview: Option<Preview>,
    included: Vec<bool>,
    issues: Vec<String>,
    busy: bool,
    invalidated: bool,
}

pub struct Controller {
    app: GuyanApp,
    bridge: bridge::PanelBridge,
    io: Workers,
    preview: bool,
    host_connected: bool,
    panel: SettingsWindow,
    rename: Option<rename::Editor>,
    last_tab_click: Option<(Id, Point, Instant)>,
    dissolve: Option<dissolve::Dissolve>,
    layout: Layout,
    history: History,
    pending_history: Option<History>,
    pending_import: Option<Layout>,
    widgets: BTreeMap<Id, Widget>,
    desktop_scanned: bool,
    screens: Vec<Screen>,
    selected: Id,
    individual: bool,
    ready: bool,
    read_only: bool,
    pending_panel_material: bool,
    system_motion: bool,
    hidden: bool,
    showing: bool,
    busy: bool,
    quitting: Option<Instant>,
    stopped: bool,
    desktop: Option<PathBuf>,
    shared_desktop: Option<PathBuf>,
    snapshot: Snapshot,
    groups: BTreeMap<Id, Group>,
    moves: Moves,
    assignment: Option<assignment::Assignment>,
    images: Images,
    cards: cards::Catalog,
    drag: Option<Drag>,
    #[cfg(windows)]
    drag_preview: Option<crate::surface::DragPreview>,
    pending_drops: BTreeMap<Id, Vec<PathBuf>>,
    scanning: bool,
    scan_generation: u64,
    scan_again: bool,
    last_day: i32,
    next_clock: Instant,
    next_screens: Instant,
    next_scan: Instant,
    next_desktop_icon_refresh: Option<Instant>,
    next_save: Option<Instant>,
    interval: Duration,
    shell: desktop::Desktop,
}

fn examples() -> Snapshot {
    let entries = [
        "项目资料",
        "工作笔记.md",
        "山野.jpg",
        "行程表.xlsx",
        "设计草图.png",
        "会议记录.docx",
        "归档.zip",
        "阅读清单.pdf",
        "GuYanTools.lnk",
        "浏览器.lnk",
        "绘图.lnk",
        "音乐.lnk",
    ]
    .into_iter()
    .map(|name| Item {
        name: name.into(),
        path: name.into(),
        directory: name == "项目资料",
        hidden: false,
        linked: false,
        archived: None,
        shared: false,
        modified: None,
        bytes: None,
    })
    .collect();
    Snapshot {
        desktop: Listing {
            entries,
            ..Default::default()
        },
        ..Default::default()
    }
}

impl Controller {
    pub fn new(app: GuyanApp, preview: bool) -> Result<Self, PlatformError> {
        let io = Workers::start(app.clone(), preview);
        let panel = SettingsWindow::new()?;
        platform::configure_settings(panel.window());
        let desk = panel.global::<Desk>();
        desk.set_offline(preview);
        desk.set_status("正在加载桌面布局…".into());
        desk.set_colors(view::colors());
        desk.on_hex(|c| format!("#{:06X}", c.as_argb_encoded() & 0xffffff).into());
        desk.on_parse_color(|s| parse_rgb(&s).map(view::color).unwrap_or_default());
        let tx = io.tx.clone();
        desk.on_dispatch(move |key, index, text| {
            let _ = tx.send(Event::Panel(key.to_string(), index, text.to_string()));
        });
        let tx = io.tx.clone();
        panel.window().on_close_requested(move || {
            let _ = tx.send(Event::Panel("dismiss".into(), 0, String::new()));
            slint::CloseRequestResponse::KeepWindowShown
        });
        let now = Instant::now();
        let images = Images::new(io.images.clone(), preview);
        let mut state = Self {
            app,
            bridge: bridge::PanelBridge::default(),
            io,
            preview,
            host_connected: !preview,
            panel,
            rename: None,
            last_tab_click: None,
            dissolve: None,
            layout: Layout::default(),
            history: History::default(),
            pending_history: None,
            pending_import: None,
            widgets: BTreeMap::new(),
            desktop_scanned: false,
            screens: platform::screens(),
            selected: 1,
            individual: false,
            ready: false,
            read_only: false,
            pending_panel_material: false,
            system_motion: platform::motion_allowed(),
            hidden: false,
            showing: true,
            busy: false,
            quitting: None,
            stopped: false,
            desktop: None,
            shared_desktop: None,
            snapshot: Snapshot::default(),
            groups: BTreeMap::new(),
            moves: Moves::default(),
            assignment: None,
            images,
            cards: cards::Catalog::default(),
            drag: None,
            #[cfg(windows)]
            drag_preview: None,
            pending_drops: BTreeMap::new(),
            scanning: false,
            scan_generation: 0,
            scan_again: false,
            last_day: 0,
            next_clock: now,
            next_screens: now + Duration::from_secs(2),
            next_scan: now,
            next_desktop_icon_refresh: None,
            next_save: None,
            interval: Duration::from_millis(25),
            shell: desktop::Desktop::default(),
        };
        view::theme(&state.panel, false);
        if preview {
            state.cards = cards::Catalog::preview();
            state.snapshot = examples();
            state.initialize(Initial {
                layout: Layout::default(),
                history: History::default(),
                journal: None,
                root: None,
                shared_root: None,
                warning: String::new(),
                read_only: false,
            })?;
            state.open()?;
        } else {
            state.send(Job::Load);
        }
        Ok(state)
    }

    fn initialize(&mut self, initial: Initial) -> Result<(), PlatformError> {
        self.layout = initial.layout;
        let migrated = self.layout.migrate_plugins();
        let bound = self.bind_cards();
        self.history = initial.history;
        self.moves.journal = initial.journal;
        self.desktop = initial.root;
        self.shared_desktop = initial.shared_root;
        self.read_only = initial.read_only;
        self.panel.global::<Desk>().set_read_only(self.read_only);
        self.selected = self.layout.selection();
        self.ready = true;
        if migrated || bound {
            self.save_later();
        }
        self.arrange(false);
        self.rebuild()?;
        self.form();
        self.edit_rule(if self.layout.rules.is_empty() { -1 } else { 0 });
        self.sync_moves();
        self.sync_keys();
        self.sync_history();
        let desk = self.panel.global::<Desk>();
        desk.set_root_folder(
            self.desktop
                .as_ref()
                .map(|p| p.display().to_string())
                .unwrap_or_default()
                .into(),
        );
        desk.set_ready(true);
        if !initial.warning.is_empty() {
            self.notice(&initial.warning, true);
        } else if self.preview {
            self.notice("示例文件仅供预览，设置保留到窗口关闭。", false);
        } else {
            self.notice("虚拟分组已启用，桌面文件仍在原处。", false);
        }
        self.scan();
        self.sync_desktop(true);
        Ok(())
    }

    fn send(&self, job: Job) {
        if !self.preview && self.io.jobs.send(job).is_err() {
            self.notice("后台任务已停止，请重启插件", true);
        }
    }

    fn notice(&self, text: &str, warning: bool) {
        self.bridge.changed();
        let d = self.panel.global::<Desk>();
        d.set_status(text.into());
        d.set_warning(warning);
    }

    fn set_busy(&mut self, busy: bool) {
        self.bridge.changed();
        self.busy = busy;
        self.panel.global::<Desk>().set_busy(busy);
    }

    fn request(&mut self, job: Job) {
        if self.preview {
            self.notice("此操作需要从 GuYanTools 启动插件", true);
            return;
        }
        if self.busy {
            return;
        }
        self.set_busy(true);
        self.send(job);
    }

    fn motion(&self) -> bool {
        self.system_motion && self.layout.options.animations
    }

    fn save_later(&mut self) {
        self.bridge.changed();
        if self.ready && !self.preview && !self.read_only {
            self.next_save = Some(Instant::now() + Duration::from_millis(290));
        }
    }

    fn flush(&mut self) {
        if self.next_save.take().is_some() {
            self.send(Job::Save(Box::new(self.layout.clone())));
        }
    }

    fn resume_desktop(&mut self) -> Result<(), PlatformError> {
        let resume = self.hidden;
        if resume {
            self.bridge.changed();
        }
        self.hidden = false;
        if resume && self.ready {
            self.desktop_scanned = false;
            self.rebuild()?;
            self.scan();
        }
        Ok(())
    }

    fn open(&mut self) -> Result<(), PlatformError> {
        self.resume_desktop()?;
        self.panel.show()?;
        // Reassert the settings-window policy after every show. Explorer and
        // Winit may recompute extended styles while the window is being
        // restored, so this must happen after show and before focus.
        platform::configure_settings(self.panel.window());
        self.update_panel_material();
        self.panel.window().set_minimized(false);
        platform::fit_settings(self.panel.window());
        self.panel.window().with_winit_window(|w| w.focus_window());
        Ok(())
    }

    fn hide(&mut self) -> Result<(), PlatformError> {
        self.rename = None;
        self.dissolve = None;
        self.cancel_drag();
        self.flush();
        self.bridge.changed();
        self.hidden = true;
        self.shell.gesture.reset(platform::left_button_down());
        #[cfg(windows)]
        {
            self.shell.gesture_icons = desktop::GestureIcons::Idle;
            self.shell.layer = None;
            self.shell.layout = None;
            self.shell.events = None;
            self.shell.device = None;
            self.shell.competing = None;
            self.panel.global::<Desk>().set_external_desktop(false);
            self.images.drop_desktop_assets();
            self.shell.next_layout = None;
            self.sync_native_visibility(false, Instant::now());
        }
        self.scan();
        self.panel.hide()?;
        for w in self.widgets.values_mut() {
            w.hide()?;
        }
        Ok(())
    }

    fn close(&mut self, now: Instant) -> Result<(), PlatformError> {
        self.shell.menu = None;
        self.hide()?;
        self.bridge.finish_wait(now, true);
        self.quitting = Some(now + Duration::from_millis(1200));
        if self.preview {
            self.stopped = true;
        } else {
            self.send(Job::Stop);
        }
        Ok(())
    }

    fn host(&mut self, event: AppEvent, now: Instant) -> Result<(), PlatformError> {
        match event {
            AppEvent::Window(WindowAction::Show | WindowAction::Focus) => self.open()?,
            AppEvent::Window(WindowAction::Hide) => self.hide()?,
            AppEvent::Window(WindowAction::Close) | AppEvent::Disconnected => self.close(now)?,
            AppEvent::Theme(mode) => {
                self.apply_appearance(mode == "dark", self.images.host_material)
            }
            AppEvent::SurfaceMode(mode) => {
                let material = match mode.as_str() {
                    "liquid-glass" => Material::LiquidGlass,
                    "acrylic" => Material::Acrylic,
                    _ => Material::Normal,
                };
                self.apply_appearance(self.images.host_dark, material)
            }
            AppEvent::Command { id, .. } => match id.as_str() {
                "open" => self.open()?,
                "refresh" if self.ready => self.refresh()?,
                "toggle" => self.shell.pending_toggle ^= true,
                _ => (),
            },
            _ => (),
        }
        Ok(())
    }

    fn event(&mut self, event: Event, now: Instant) -> Result<(), PlatformError> {
        match event {
            Event::Panel(key, index, value) => {
                if (!self.busy && self.ready) || key == "dismiss" {
                    self.panel_action(&key, index, &value, now)?;
                }
            }
            Event::Card(id, key, index, point)
                if !self.busy && !self.hidden && self.showing && self.ready =>
            {
                self.card_action(id, &key, index, point)?;
            }
            Event::Card(..) => (),
            #[cfg(windows)]
            Event::DisplayMetrics => self.next_screens = now,
            #[cfg(windows)]
            Event::CancelDrag(id) => {
                if self.drag.as_ref().is_some_and(|d| d.id == id) {
                    self.cancel_drag();
                }
            }
            Event::FileAction(id, key, index, path, point) => {
                if !self.busy
                    && !self.hidden
                    && self.showing
                    && self.ready
                    && self
                        .layout
                        .card(id)
                        .is_some_and(|card| self.layout.shown(card) && !card.click_through)
                    && self
                        .widgets
                        .get(&id)
                        .and_then(|w| w.nav.visible.get(index as usize))
                        .is_some_and(|item| item.path == path)
                {
                    self.card_action(id, &key, index, point)?;
                }
            }
            Event::FileDrag(id, index, paths, Some(point))
                if !self.busy && !self.hidden && self.showing && self.ready =>
            {
                self.begin_file_drag(id, index, paths, point);
            }
            Event::FileDrag(..) => (),
            Event::FileMenu(id, index, paths, point) => {
                if !self.busy && !self.hidden && self.showing && self.ready {
                    self.file_menu(id, index, &paths, point)?;
                }
            }
            Event::DesktopItem(action, name, point) => {
                #[cfg(windows)]
                self.desktop_item(&action, &name, point)?;
                #[cfg(not(windows))]
                let _ = (action, name, point);
            }
            #[cfg(windows)]
            Event::DragReleased(id, point) => {
                if self.drag.as_ref().is_some_and(|drag| drag.id == id) {
                    self.drag_to(Some(point), false)?;
                }
            }
            Event::DesktopLayout(result) => {
                #[cfg(windows)]
                if self.shell.next_layout.is_none() || self.drag.is_some() || self.selecting() {
                    // A later filesystem change, display switch or gesture owns
                    // the next refresh. Never replace a drag's source rows.
                    self.shell.reading_layout = false;
                    self.shell.next_layout = None;
                } else {
                    self.desktop_layout_received(result)?;
                }
                #[cfg(not(windows))]
                let _ = result;
            }
            Event::DesktopVisibility(visible, result) => {
                #[cfg(windows)]
                self.desktop_visibility_received(visible, result);
                #[cfg(not(windows))]
                let _ = (visible, result);
            }
            Event::DropFiles(id, paths) => {
                if !self.busy && !self.hidden && self.ready && !self.read_only && self.showing {
                    self.queue_drop(id, paths)?;
                }
            }
            Event::Loaded(initial) => self.initialize(*initial)?,
            Event::Applied(next) => {
                self.set_busy(false);
                self.replace(*next)?;
            }
            Event::Saved(Err(err)) => {
                self.notice(&err, true);
                if !self.read_only && self.next_save.is_none() {
                    self.next_save = Some(now + Duration::from_secs(5));
                }
            }
            Event::Saved(Ok(())) => (),
            Event::History(result) => {
                if let Err(error) = result {
                    if let Some(old) = self.pending_history.take() {
                        self.history = old;
                        self.sync_history();
                    }
                    self.last_day = 0;
                    self.notice(&error, true);
                } else if let Some(old) = &self.pending_history {
                    if self
                        .history
                        .0
                        .first()
                        .is_some_and(|b| !b.daily && old.0.iter().all(|entry| entry.id != b.id))
                    {
                        self.notice("已创建当前布局的快照", false);
                    }
                }
                self.pending_history = None;
                self.bridge.changed();
            }
            Event::Delta(generation, patch) => {
                if generation == self.scan_generation && self.layout.options.watch && !self.hidden {
                    if patch.desktop_changed() {
                        self.invalidate_move();
                        #[cfg(windows)]
                        {
                            self.shell.next_layout = None;
                        }
                    }
                    let desktop = patch.desktop_changed();
                    let affected = self
                        .layout
                        .cards
                        .iter()
                        .filter(|card| patch.affects(card))
                        .map(|c| c.id)
                        .collect::<std::collections::HashSet<_>>();
                    let dirty = patch.paths();
                    if self.drag.as_ref().is_some_and(|drag|matches!(&drag.handle,
                        Handle::File(item, paths) if dirty.contains(&item.path) || paths.iter().any(|path|dirty.contains(path)))) {
                        self.cancel_drag();
                    }
                    self.images.invalidate(&dirty);
                    if patch.apply(&mut self.snapshot, &mut self.layout) {
                        self.save_later();
                    }
                    self.groups.extend(
                        self.snapshot
                            .changed_groups(&self.layout, |id| affected.contains(&id)),
                    );
                    self.update_faces(|id| affected.contains(&id));
                    if desktop {
                        #[cfg(windows)]
                        self.refresh_desktop_layer()?;
                        if self.assignment.is_some() {
                            self.refresh_choices();
                        }
                    }
                }
            }
            Event::Changed(generation) => {
                if generation == self.scan_generation && self.layout.options.watch {
                    self.next_scan = now;
                }
            }
            Event::Scanned(generation, mut snapshot, watching) => {
                self.scanning = false;
                if generation == self.scan_generation {
                    self.next_scan = now + Duration::from_secs(if watching { 600 } else { 3 });
                }
                if self.layout.fallback() == 0 {
                    snapshot.desktop = Listing::default();
                }
                let desktop_scanned =
                    self.layout.fallback() != 0 && snapshot.desktop.error.is_empty();
                if generation == self.scan_generation
                    && (self.snapshot != snapshot || self.desktop_scanned != desktop_scanned)
                {
                    #[cfg(windows)]
                    if self.desktop_scanned && self.snapshot.desktop != snapshot.desktop {
                        self.shell.next_layout = None;
                    }
                    let before = self
                        .snapshot
                        .desktop
                        .entries
                        .iter()
                        .chain(
                            self.snapshot
                                .folders
                                .values()
                                .flat_map(|l| l.entries.iter()),
                        )
                        .map(|item| (&item.path, item))
                        .collect::<std::collections::HashMap<_, _>>();
                    let changed = snapshot
                        .desktop
                        .entries
                        .iter()
                        .chain(snapshot.folders.values().flat_map(|l| l.entries.iter()))
                        .filter(|item| before.get(&item.path).is_some_and(|old| old != item))
                        .map(|item| item.path.clone())
                        .collect();
                    self.images.invalidate(&changed);
                    if self.snapshot.desktop != snapshot.desktop && self.moves.preview.is_some() {
                        self.invalidate_move();
                    }
                    self.desktop_scanned = desktop_scanned;
                    self.snapshot = snapshot;
                    if !self.snapshot.desktop.error.is_empty() {
                        self.notice(&self.snapshot.desktop.error, true);
                    }
                    self.rebuild()?;
                    if self.assignment.is_some() {
                        self.refresh_choices();
                    }
                }
                if generation == self.scan_generation && !self.hidden {
                    for (id, paths) in std::mem::take(&mut self.pending_drops) {
                        self.drop_files(id, paths)?;
                    }
                }
                if self.scan_again {
                    self.scan_again = false;
                    self.scan();
                }
            }
            Event::Message(message, warning) => {
                self.set_busy(false);
                self.moves.busy = false;
                self.notice(&message, warning);
            }
            Event::Picked(picker, path) => {
                self.set_busy(false);
                if let Some(path) = path {
                    self.assign_path(picker, path)?;
                }
            }
            Event::Imported(layout, rules) => {
                self.set_busy(false);
                self.pending_import = Some(*layout);
                let desk = self.panel.global::<Desk>();
                desk.set_confirm(
                    if rules {
                        "替换当前整理规则？"
                    } else {
                        "应用导入的布局？"
                    }
                    .into(),
                );
                desk.set_explanation(if rules { "将按导入的列表重新分组，文件位置保持不变。" }
                    else { "本机路径与快捷键不会从文件导入。映射目录需要重新选择。当前文件位置保持不变。" }.into());
                desk.set_confirm_action("apply-import".into());
            }
            Event::Miniature(..) => unreachable!(),
            Event::Prepared(preview) => {
                self.set_busy(false);
                self.moves.busy = false;
                if !self.moves.invalidated {
                    self.moves.included = vec![true; preview.batch.entries.len()];
                    self.moves.preview = Some(preview);
                    self.moves.issues.clear();
                    self.sync_moves();
                }
            }
            Event::Transferred(result, undo) => {
                self.set_busy(false);
                self.moves = Moves {
                    journal: result.remaining,
                    issues: result.errors,
                    ..Moves::default()
                };
                let message = format!(
                    "已{} {} 项，跳过 {} 项",
                    if undo { "恢复" } else { "移动" },
                    result.done,
                    self.moves.issues.len()
                );
                self.sync_moves();
                self.panel
                    .global::<Desk>()
                    .set_report(message.clone().into());
                self.notice(&message, !self.moves.issues.is_empty());
                self.scan();
            }
            Event::Finished => {
                self.set_busy(false);
                self.moves = Moves::default();
                self.sync_moves();
                self.notice("已结束批次，收纳目录和文件保持不变", false);
            }
            Event::Shortcuts([toggle, refresh], ok) => {
                self.set_busy(false);
                self.layout.options.toggle_key = toggle;
                self.layout.options.refresh_key = refresh;
                self.key_fields();
                self.save_later();
                self.notice(
                    if ok {
                        "已更新全局快捷键"
                    } else {
                        "快捷键无效或已被占用，已恢复可用的原绑定"
                    },
                    !ok,
                );
            }
            Event::Closed => self.stopped = true,
        }
        Ok(())
    }

    fn update_screens(&mut self, screens: Vec<Screen>, motion: bool) -> Result<(), PlatformError> {
        if screens.is_empty() || (self.screens == screens && self.system_motion == motion) {
            return Ok(());
        }
        self.system_motion = motion;
        if self.screens != screens {
            self.rename = None;
            self.last_tab_click = None;
            self.dissolve = None;
            for widget in self.widgets.values() {
                widget.ui.set_selecting(false);
            }
            self.cancel_drag();
            self.screens = screens;
            if self.panel.window().is_visible() {
                platform::fit_settings(self.panel.window());
            }
            #[cfg(windows)]
            {
                if let Some(layer) = self.shell.layer.as_mut() {
                    layer.cancel_selection();
                }
                self.shell.next_layout = None;
                self.shell.events = None;
                self.normalize_desktop_positions();
                self.refresh_desktop_layer()?;
            }
        }
        // Changing DPI does not change file membership or require new directory snapshots.
        self.sync_faces();
        Ok(())
    }

    pub fn interval(&self) -> Duration {
        self.interval
    }

    pub fn tick(&mut self, now: Instant) -> Result<bool, PlatformError> {
        while let Some(event) = self.app.try_recv() {
            if self.quitting.is_none() {
                self.host(event, now)?;
            }
        }
        // Save a valid draft before a click on another tab can hide its owner.
        if self.rename.is_some() {
            self.poll_rename();
        }
        let mut images_changed = false;
        let mut background_changed = false;
        #[cfg(windows)]
        let mut desktop_icons_changed = false;
        for _ in 0..160 {
            let Ok(event) = self.io.rx.try_recv() else {
                break;
            };
            if self.quitting.is_some() && !matches!(event, Event::Closed) {
                continue;
            }
            if let Event::Miniature(path, background, ticket, pixels, placeholder) = event {
                if self.images.complete(
                    (path.clone(), background.clone()),
                    &ticket,
                    pixels,
                    placeholder,
                ) {
                    match background {
                        crate::worker::Asset::Background(_) => background_changed = true,
                        crate::worker::Asset::Icon(_) => images_changed = true,
                        crate::worker::Asset::DesktopIcon(_)
                        | crate::worker::Asset::DesktopLabel { .. } => {
                            #[cfg(windows)]
                            {
                                self.shell.dirty_images.insert(path);
                                desktop_icons_changed = true;
                            }
                        }
                    }
                }
            } else {
                self.event(event, now)?;
            }
        }
        if let Some(end) = self.quitting {
            return Ok(!self.stopped && now < end);
        }
        self.serve_panel(now);
        if self.pending_panel_material {
            self.update_panel_material();
        }
        if !self.ready {
            return Ok(true);
        }
        #[cfg(windows)]
        if desktop_icons_changed {
            self.next_desktop_icon_refresh
                .get_or_insert(now + Duration::from_millis(24));
        }
        #[cfg(windows)]
        if self
            .next_desktop_icon_refresh
            .is_some_and(|deadline| now >= deadline)
            && !self.selecting()
        {
            self.next_desktop_icon_refresh = None;
            self.apply_desktop_images();
        }
        if background_changed {
            self.sync_faces();
        } else if images_changed {
            for w in self.widgets.values() {
                w.nav.refresh_icons(&mut self.images);
            }
            if self.panel.window().is_visible() {
                self.sync_selection();
            }
        }
        if !self.busy && self.drag.is_none() && self.next_save.is_some_and(|time| time <= now) {
            self.flush();
        }
        if self.dissolve.is_some() {
            self.poll_dissolve()?;
        }
        self.poll_desktop_menu(now)?;
        self.publish_card_changes();
        if self.hidden {
            #[cfg(windows)]
            self.sync_native_visibility(false, now);
            self.interval = Duration::from_millis(125);
            return Ok(true);
        }
        #[cfg(windows)]
        let can_retry = self.drag.is_none() && !self.selecting();
        #[cfg(not(windows))]
        let can_retry = self.drag.is_none();
        if self.showing && can_retry && self.images.has_retry_due(now) {
            #[cfg(windows)]
            let desktop = self.shell.layer.as_ref();
            let visible: std::collections::HashSet<_> = self
                .widgets
                .iter()
                .filter(|(id, _)| {
                    self.layout
                        .card(**id)
                        .is_some_and(|c| self.layout.shown(c) && !c.folded)
                })
                .flat_map(|(_, widget)| {
                    widget
                        .nav
                        .viewport()
                        .map(|item| (item.path.as_path(), widget.nav.icon_px))
                })
                .collect();
            self.images.retry_due(now, |path, asset| match asset {
                crate::worker::Asset::Icon(size) => visible.contains(&(path, *size)),
                #[cfg(windows)]
                crate::worker::Asset::DesktopIcon(_)
                | crate::worker::Asset::DesktopLabel { .. } => {
                    desktop.is_some_and(|layer| layer.has_row(path))
                }
                _ => false,
            });
        }
        self.poll_desktop(now)?;
        let check_screen = now >= self.next_screens;
        if check_screen {
            self.next_screens = now + Duration::from_secs(2);
            self.update_screens(platform::screens(), platform::motion_allowed())?;
        }
        if now >= self.next_clock {
            self.next_clock = now + Duration::from_secs(30);
            let time = platform::clock();
            if time.day != self.last_day && self.pending_history.is_none() {
                self.last_day = time.day;
                if self.layout.options.daily {
                    self.backup(true);
                }
            }
        }
        if self.layout.options.watch
            && self.needs_scan()
            && now >= self.next_scan
            && !self.scanning
            && !self.moves.busy
            && (self.showing || self.panel.window().is_visible())
        {
            self.scan();
        }
        let cursor = platform::cursor();
        #[cfg(windows)]
        if self.drag.is_some() && platform::escape_down() {
            self.cancel_drag();
        }
        if self.drag.is_some() {
            let down = platform::left_button_down();
            // The native capture owner will dispatch the release with its
            // recorded coordinates. Polling covers releases without capture.
            #[cfg(windows)]
            let down = down
                || self
                    .drag
                    .as_ref()
                    .is_some_and(|drag| self.captured_drag(drag.id));
            self.drag_to(cursor, down)?;
        }
        #[cfg(windows)]
        self.sync_drag_preview(cursor);
        let scene = Scene {
            now,
            screens: &self.screens,
            layout: &self.layout,
            show: self.showing,
            motion: self.motion(),
            check_screen,
            cursor,
        };
        let mut active = self.drag.is_some();
        for c in &self.layout.cards {
            if let Some(widget) = self.widgets.get_mut(&c.id) {
                active |= widget.tick(c, &scene)?;
            }
        }
        #[cfg(windows)]
        {
            if self.rename.is_some() {
                self.focus_rename();
            }
            self.tick_desktop_layer(now, check_screen)?;
            active |= self.selecting() || (self.shell_has_icons() && platform::left_button_down());
        }
        let unavailable = self.widgets.values().any(|w| w.unavailable);
        if unavailable != self.shell.unavailable {
            self.shell.unavailable = unavailable;
            self.notice(
                if unavailable {
                    "无法显示桌面组件，正在等待 Windows 桌面恢复。布局已保留。"
                } else {
                    "桌面组件已恢复"
                },
                unavailable,
            );
        }
        self.interval = Duration::from_millis(if active {
            8
        } else if self.panel.window().is_visible() || self.layout.options.double_click {
            16
        } else if self.showing && self.layout.cards.iter().any(|c| c.visible) {
            if self.shell_has_icons() {
                16
            } else {
                32
            }
        } else {
            125
        });
        Ok(true)
    }
}
