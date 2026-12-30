use crate::{
    motion::Motion,
    placement::{self, Rect, Screen, Visibility},
    platform::{self, Devices},
    player::Player,
    settings::{Point, Settings, DELAY_LIMIT},
    tasks::{Event, Tasks},
    view::View,
};
use guyantools_app_sdk::{AppEvent, GuyanApp, WindowAction};
use serde_json::{json, Value};
use slint::{ComponentHandle, PlatformError};
use std::{
    path::PathBuf,
    time::{Duration, Instant},
};

pub struct Controller {
    pub view: View,
    tasks: Tasks,
    player: Player,
    prefs: Settings,
    devices: Devices,
    screens: Vec<Screen>,
    visibility: Visibility,
    drag: Option<Point>,
    placed: Option<(Rect, bool)>,
    motion: Motion,
    reduced: bool,
    snap: bool,
    initialized: bool,
    loading_devices: bool,
    saving: bool,
    register_pending: bool,
    save_at: Option<Instant>,
    quit_at: Option<Instant>,
    next_devices: Instant,
    next_screens: Instant,
    next_fullscreen: Instant,
}

impl Controller {
    pub fn new(
        app: GuyanApp,
        preview: bool,
        initial: Option<PathBuf>,
    ) -> Result<Self, PlatformError> {
        let tasks = Tasks::new(app);
        let view = View::new(tasks.tx.clone(), preview)?;
        let now = Instant::now();
        let mut ctl = Self {
            view,
            tasks,
            player: Player::new(preview),
            prefs: Settings::default(),
            devices: Devices::default(),
            screens: platform::screens(),
            visibility: Visibility::default(),
            drag: None,
            placed: None,
            motion: Motion::default(),
            reduced: false,
            snap: false,
            initialized: preview,
            loading_devices: false,
            saving: false,
            register_pending: false,
            save_at: None,
            quit_at: None,
            next_devices: now,
            next_screens: now + Duration::from_secs(2),
            next_fullscreen: now,
        };
        ctl.sync();
        if preview {
            if initial.is_some() {
                ctl.select_file(initial);
            }
            ctl.view.show()?;
        } else {
            ctl.tasks.load();
        }
        Ok(ctl)
    }

    fn refresh_motion(&mut self) {
        let reduced = match self.prefs.animation_mode {
            1 => platform::reduced_motion(),
            2 => true,
            _ => false,
        };
        if self.reduced != reduced {
            self.reduced = reduced;
            self.view.motion_policy(reduced);
        }
    }

    fn sync(&mut self) {
        self.refresh_motion();
        self.view.config(&self.prefs);
        self.view.devices(&self.prefs, &self.devices);
        self.view.monitors(&self.prefs, &self.screens);
    }

    fn persist(&mut self, now: Instant) {
        if !self.player.preview && self.initialized {
            self.save_at = Some(now + Duration::from_millis(180));
        }
    }

    fn select_file(&mut self, path: Option<PathBuf>) {
        if self.player.loading_file {
            return;
        }
        self.player.loading_file = true;
        self.tasks
            .file(self.player.generation, self.player.preview, path);
    }

    fn refresh_devices(&mut self, now: Instant, manual: bool) {
        if self.loading_devices {
            return;
        }
        self.next_devices = now + Duration::from_secs(6);
        self.loading_devices = true;
        self.view.panel.set_refreshing(manual);
        self.tasks.refresh_devices();
    }

    fn hide(&mut self) -> Result<(), PlatformError> {
        self.visibility.host_hidden = true;
        self.player.cancel();
        self.drag = None;
        self.view.panel.hide()
    }

    fn quit(&mut self, now: Instant) -> Result<(), PlatformError> {
        self.player.cancel();
        self.hide()?;
        self.quit_at = Some(now + Duration::from_millis(900));
        Ok(())
    }

    fn open(&mut self) -> Result<(), PlatformError> {
        if self.initialized && self.visibility.host_hidden {
            self.player.schedule(&self.prefs, Instant::now(), false);
        }
        self.visibility.host_hidden = false;
        self.view.show()
    }

    fn host(&mut self, event: AppEvent, now: Instant) -> Result<(), PlatformError> {
        match event {
            AppEvent::Window(WindowAction::Show | WindowAction::Focus) => self.open()?,
            AppEvent::Window(WindowAction::Hide) => self.hide()?,
            AppEvent::Window(WindowAction::Close) | AppEvent::Disconnected => self.quit(now)?,
            AppEvent::Command { id, .. } if id == "open" => self.open()?,
            AppEvent::Command { id, .. } if id == "toggle" => {
                let next = !self.prefs.enabled;
                self.adjust("enabled", next as i32, now);
            }
            AppEvent::Theme(mode) => self.view.theme(mode == "dark"),
            AppEvent::Playback(state)
                if !state
                    .track
                    .as_ref()
                    .is_some_and(|track| track.media_type == "Video") =>
            {
                let resumed = !self.player.playing && state.playing;
                let changed = self.player.update(Some(state), now);
                if changed {
                    self.view.cover(None);
                    if let Some(song) = &self.player.song {
                        self.tasks.track_changed(self.player.generation, song.clone());
                    }
                }
                if self.initialized && !self.visibility.host_hidden && (changed || resumed) {
                    self.player.schedule(&self.prefs, now, false);
                }
            }
            AppEvent::PlaybackUnavailable | AppEvent::Playback(_) => {
                self.player.update(None, now);
                self.view.cover(None);
            }
            _ => (),
        }
        Ok(())
    }

    fn quick_settings(&mut self, id: &str, payload: &Value, now: Instant) -> Option<Value> {
        match id {
            "set-quick-setting" => {
                let key = payload["key"].as_str()?;
                let value = &payload["value"];
                let input = match key {
                    "enabled" | "two-lines" | "karaoke" => i32::from(value.as_bool()?),
                    "docked" => match value.as_str()? {
                        "top" => 1,
                        "free" => 0,
                        _ => return None,
                    },
                    "opacity" => i32::try_from(value.as_i64()?)
                        .ok()
                        .filter(|v| (10..=100).contains(v))?,
                    _ => return None,
                };
                self.adjust(key, input, now);
            }
            "quick-settings" => (),
            _ => return None,
        }
        Some(json!({
            "enabled": self.prefs.enabled,
            "two-lines": self.prefs.two_lines,
            "karaoke": self.prefs.karaoke,
            "docked": if self.prefs.docked { "top" } else { "free" },
            "opacity": self.prefs.opacity
        }))
    }

    fn adjust(&mut self, key: &str, value: i32, now: Instant) {
        self.view.panel.set_notice("".into());
        match key {
            "shortcut" => {
                if !self.register_pending && !self.player.preview {
                    self.register_pending = true;
                    self.tasks.shortcut(value != 0);
                }
                return;
            }
            "screen" => {
                if let Some(s) = self.screens.get(value as usize) {
                    self.snap = true;
                    self.prefs.monitor.clone_from(&s.id);
                    self.prefs.anchor = None;
                    self.view.panel.set_screen_index(value);
                    self.next_fullscreen = now;
                }
            }
            "docked" => {
                self.drag = None;
                self.prefs.update(key, value);
            }
            _ => self.prefs.update(key, value),
        }
        if matches!(key, "online" | "info-only" | "enabled") && !self.visibility.host_hidden {
            self.player.message = "";
            self.player.schedule(&self.prefs, now, false);
        }
        if key == "default-delay" {
            self.view.devices(&self.prefs, &self.devices);
        }
        if key == "animation-mode" {
            self.refresh_motion();
        }
        self.view.config(&self.prefs);
        self.persist(now);
    }

    fn action(&mut self, name: &str, now: Instant) -> Result<(), PlatformError> {
        match name {
            "settings" => self.open()?,
            "dismiss" if self.player.preview => self.quit(now)?,
            "dismiss" => self.view.panel.hide()?,
            "off" => self.adjust("enabled", 0, now),
            "dock" => self.adjust("docked", 1, now),
            "refresh" => self.refresh_devices(now, true),
            "file" => self.select_file(None),
            "retry" => self.player.schedule(&self.prefs, now, true),
            "drag" if !self.prefs.docked => {
                if let (Some(p), Some((r, _))) = (platform::cursor(), self.placed) {
                    self.drag = Some(Point {
                        x: p.x - r.x - r.width / 2,
                        y: p.y - r.y,
                    });
                }
            }
            "menu" if !self.prefs.docked => {
                if let Some(choice) = platform::menu(self.view.island.window()) {
                    self.action(choice, now)?;
                }
            }
            "font" => {
                if let Some(name) =
                    platform::choose_font(self.view.panel.window(), &self.prefs.font)
                {
                    self.prefs.font = name;
                    self.view.config(&self.prefs);
                    self.persist(now);
                }
            }
            "foreground" | "background" | "highlight" => {
                let color = match name {
                    "foreground" => &mut self.prefs.foreground,
                    "background" => &mut self.prefs.background,
                    _ => &mut self.prefs.highlight,
                };
                if let Some(value) = platform::choose_color(self.view.panel.window(), *color) {
                    *color = value;
                    self.view.config(&self.prefs);
                    self.persist(now);
                }
            }
            _ => (),
        }
        Ok(())
    }

    fn receive(&mut self, event: Event, now: Instant) -> Result<(), PlatformError> {
        match event {
            Event::Loaded(loaded) => {
                match loaded {
                    Ok(Some(mut prefs)) => {
                        prefs.sanitize();
                        self.prefs = prefs;
                    }
                    Err(reason) => {
                        // A failed read must not silently opt a previously offline user back in.
                        self.prefs.online = false;
                        self.view.panel.set_notice(reason.into());
                    }
                    Ok(None) => (),
                }
                self.initialized = true;
                if self.prefs.shortcut {
                    self.register_pending = true;
                    self.tasks.shortcut(true);
                }
                self.sync();
                if !self.visibility.host_hidden {
                    self.player.schedule(&self.prefs, now, false);
                }
            }
            Event::Saved(ok) => {
                self.saving = false;
                if !ok {
                    self.view
                        .panel
                        .set_notice("本次设置未保存，请检查插件存储权限".into());
                }
            }
            Event::Action(name) => self.action(&name, now)?,
            Event::Adjust(key, value) => self.adjust(&key, value, now),
            Event::Device(id, delay) => {
                if self.devices.outputs.iter().any(|o| o.id == id) {
                    if delay < 0 {
                        self.prefs.delays.remove(&id);
                    } else {
                        self.prefs
                            .delays
                            .insert(id, (delay as u32).min(DELAY_LIMIT));
                    }
                    self.view.devices(&self.prefs, &self.devices);
                    self.persist(now);
                }
            }
            Event::Devices(result) => {
                self.loading_devices = false;
                self.view.panel.set_refreshing(false);
                match result {
                    Ok(devices) if devices != self.devices => {
                        self.devices = devices;
                        self.view.devices(&self.prefs, &self.devices);
                    }
                    Err(reason) => {
                        self.devices = Devices::default();
                        self.view.devices(&self.prefs, &self.devices);
                        self.view.panel.set_device_status(reason.into());
                    }
                    _ => (),
                }
            }
            Event::Shortcut(enable, ok) => {
                self.register_pending = false;
                if !ok {
                    self.view
                        .panel
                        .set_notice("快捷键不可用，请检查 Ctrl + Alt + L 是否被占用".into());
                }
                self.prefs.shortcut = if ok { enable } else { !enable };
                self.view.config(&self.prefs);
                self.persist(now);
            }
            Event::Matched(job, result) => self.player.finish_lookup(job, result),
            Event::File(generation, result) => self.player.finish_file(generation, result),
            Event::Artwork(generation, image) => {
                if generation == self.player.generation {
                    self.view.cover(Some(image));
                }
            }
        }
        Ok(())
    }

    fn position(&mut self, now: Instant) -> Result<bool, PlatformError> {
        let cursor = platform::cursor();
        if let Some(offset) = self.drag {
            let released = !platform::pressed();
            if let Some(pt) = cursor {
                placement::drag_to(&mut self.prefs, &self.screens, pt, offset, released);
            }
            if released {
                self.drag = None;
                self.view.config(&self.prefs);
                self.view.monitors(&self.prefs, &self.screens);
                self.persist(now);
                self.next_fullscreen = now;
            }
        }
        let idx = placement::selected(&self.screens, &self.prefs.monitor);
        let screen = &self.screens[idx];
        let check_stack = now >= self.next_fullscreen;
        if check_stack {
            self.next_fullscreen = now + Duration::from_millis(250);
            self.visibility.fullscreen =
                if self.prefs.hide_fullscreen || self.prefs.hide_fullscreen_lyrics {
                    platform::fullscreen(screen)
                } else {
                    placement::Fullscreen::No
                };
        }
        let island = &self.view.island;
        island.set_max_width_px((screen.area.width as f32 / screen.scale - 24.).max(1.));
        let size = (island.get_desired_width(), island.get_desired_height());
        let r = screen.place(&self.prefs, size);
        let show = self.visibility.show(
            &self.prefs,
            self.player.playing || self.player.preview,
            r,
            cursor,
        );
        self.present(now, show.then_some(r), check_stack)?;
        Ok(show)
    }

    fn present(
        &mut self,
        now: Instant,
        target: Option<Rect>,
        _check_stack: bool,
    ) -> Result<(), PlatformError> {
        let island = &self.view.island;
        let docked = self.prefs.docked;
        let snap = std::mem::take(&mut self.snap) || self.drag.is_some();
        let Some((r, reveal)) = self.motion.frame(now, target, snap, self.reduced) else {
            if self.placed.take().is_some() {
                island.set_reveal(0.);
                island.hide()?;
            }
            return Ok(());
        };
        island.set_reveal(reveal);
        if self.placed.is_none() {
            island
                .window()
                .set_size(slint::PhysicalSize::new(r.width as u32, r.height as u32));
            island
                .window()
                .set_position(slint::PhysicalPosition::new(r.x, r.y));
            island.show()?;
        }
        if self.placed.is_none_or(|(_, mode)| mode != docked) {
            platform::configure(island.window(), docked);
        }
        if self.placed != Some((r, docked)) {
            platform::move_island(island.window(), r);
            self.placed = Some((r, docked));
        } else if target.is_some() {
            platform::maintain_topmost(island.window(), r);
        }
        Ok(())
    }

    fn render(&mut self, now: Instant) -> Result<(), PlatformError> {
        let p = &self.player;
        let position = p.position(now, self.prefs.delay(&self.devices.current));
        let verse = p.verse(&self.prefs, position);
        let panel = &self.view.panel;
        if panel.window().is_visible() {
            panel.set_player(
                if p.preview {
                    "本地预览"
                } else {
                    p.song.as_ref().map_or("等待播放", |s| s.player())
                }
                .into(),
            );
            panel.set_track(p.title().into());
            panel.set_busy(p.loading_file);
            panel.set_playing(p.playing || p.preview);
            panel.set_status(p.status(&self.prefs).into());
            panel.set_verse(verse.clone());
        }
        // Keep the previous line during fade-out instead of flashing the idle text.
        if self.placed.is_none() || p.playing || p.preview || !self.prefs.auto_hide {
            self.view.island.set_verse(verse);
        }
        let visible = self.position(now)?;
        self.view.panel.set_hint(
            if !self.prefs.enabled {
                "词岛已关闭"
            } else if !visible {
                "词岛已隐藏"
            } else if self.prefs.docked {
                "灵动大陆"
            } else {
                "灵动岛  ·  可拖动"
            }
            .into(),
        );
        Ok(())
    }

    fn idle(&self) -> bool {
        !self.view.panel.window().is_visible()
            && (self.visibility.host_hidden
                || !self.prefs.enabled
                || (self.prefs.auto_hide && !self.player.playing && !self.player.preview))
    }

    pub fn interval(&self) -> Duration {
        let ms = if self.drag.is_some() || self.motion.active() {
            16
        } else if self.idle() && self.quit_at.is_none() && !self.saving {
            160
        } else {
            32
        };
        Duration::from_millis(ms)
    }

    pub fn tick(&mut self, now: Instant) -> Result<bool, PlatformError> {
        for _ in 0..32 {
            let Some(event) = self.tasks.app.try_recv() else {
                break;
            };
            if self.quit_at.is_none() {
                self.host(event, now)?;
            }
        }
        for _ in 0..64 {
            let Ok(event) = self.tasks.rx.try_recv() else {
                break;
            };
            if self.quit_at.is_none() || matches!(event, Event::Saved(_)) {
                self.receive(event, now)?;
            }
        }
        if self.initialized && self.quit_at.is_none() {
            while let Some(request) = self.tasks.app.try_recv_request() {
                if let Some(state) = self.quick_settings(&request.id, &request.payload, now) {
                    request.respond(state);
                }
            }
        }
        if !self.saving
            && self
                .save_at
                .is_some_and(|time| time <= now || self.quit_at.is_some())
        {
            self.save_at = None;
            self.saving = true;
            self.tasks.save(self.prefs.clone());
        }
        if let Some(deadline) = self.quit_at {
            self.present(now, None, false)?;
            return Ok((self.saving || self.placed.is_some()) && now < deadline);
        }
        if self.initialized {
            if self.idle() {
                self.present(now, None, false)?;
                return Ok(true);
            }
            if now >= self.next_devices {
                self.refresh_devices(now, false);
            }
            if now >= self.next_screens {
                self.next_screens = now + Duration::from_secs(2);
                self.refresh_motion();
                let screens = platform::screens();
                if screens != self.screens {
                    self.snap = true;
                    self.screens = screens;
                    self.view.monitors(&self.prefs, &self.screens);
                    self.next_fullscreen = now;
                }
            }
            if let Some((song, job)) = self.player.take_lookup(now) {
                self.tasks.lookup(job, song);
            }
            self.render(now)?;
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests;
