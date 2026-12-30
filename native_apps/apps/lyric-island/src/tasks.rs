use crate::{
    platform::{self, Devices},
    provider::{self, MatchResult, Song},
    settings::{Settings, HOTKEY, SETTINGS_KEY},
    timeline::Timeline,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use guyantools_app_sdk::{FileKind, GuyanApp};
use guyantools_timed_lyrics::Lyrics;
use image::{ImageReader, Limits, RgbaImage};
use serde_json::json;
use std::{
    io::Cursor,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    time::Instant,
};

pub enum Event {
    Adjust(String, i32),
    Device(String, i32),
    Action(String),
    Loaded(Result<Option<Settings>, &'static str>),
    Saved(bool),
    Devices(Result<Devices, &'static str>),
    Shortcut(bool, bool),
    Artwork(u64, RgbaImage),
    Matched(Arc<AtomicBool>, MatchResult),
    File(u64, Result<Option<Timeline>, &'static str>),
}

pub struct Tasks {
    pub app: GuyanApp,
    pub tx: mpsc::Sender<Event>,
    pub rx: mpsc::Receiver<Event>,
}

impl Tasks {
    pub fn new(app: GuyanApp) -> Self {
        let (tx, rx) = mpsc::channel();
        Self { app, tx, rx }
    }

    fn run(&self, work: impl FnOnce(&GuyanApp) -> Option<Event> + Send + 'static) {
        let tx = self.tx.clone();
        let app = self.app.clone();
        std::thread::spawn(move || {
            if let Some(event) = work(&app) {
                let _ = tx.send(event);
            }
        });
    }

    pub fn load(&self) {
        self.run(|app| {
            Some(Event::Loaded(
                app.storage_get(SETTINGS_KEY)
                    .map_err(|_| "读取设置失败，已暂停自动联网"),
            ))
        });
    }

    pub fn save(&self, settings: Settings) {
        self.run(move |app| {
            Some(Event::Saved(
                app.storage_set(SETTINGS_KEY, settings).is_ok(),
            ))
        });
    }

    pub fn shortcut(&self, enabled: bool) {
        self.run(move |app| {
            let ok = if enabled {
                app.shortcuts_register(HOTKEY, "guyantools.lyric-island.toggle")
                    .unwrap_or(false)
            } else {
                app.shortcuts_unregister(HOTKEY).is_ok()
            };
            Some(Event::Shortcut(enabled, ok))
        });
    }

    pub fn refresh_devices(&self) {
        self.run(|_| Some(Event::Devices(platform::devices())));
    }

    pub fn lookup(&self, job: Arc<AtomicBool>, song: Song) {
        self.run(move |app| {
            let started = Instant::now();
            let result = provider::lookup(app, &song, &job);
            let elapsed_ms = started.elapsed().as_millis() as u64;
            if !job.load(Ordering::Relaxed) {
                let (message, source, reason) = match &result {
                    Ok((source, _)) => ("已加载同步歌词", Some(*source), None),
                    Err(reason) => ("未加载到同步歌词", None, Some(*reason)),
                };
                let _ = app.logger().info_with_meta(
                    message,
                    json!({
                        "title": song.title,
                        "artist": song.artist,
                        "source": source,
                        "elapsedMs": elapsed_ms,
                        "reason": reason,
                    }),
                );
            }
            Some(Event::Matched(job, result))
        });
    }

    pub fn file(&self, generation: u64, preview: bool, path: Option<PathBuf>) {
        self.run(move |app| {
            let result = (|| {
                let path = if preview {
                    path.or_else(platform::open_preview)
                } else {
                    app.files_open(FileKind::Lyrics)
                        .map_err(|_| "无法选择歌词，请检查插件权限")?
                        .map(|f| PathBuf::from(f.path))
                };
                let Some(path) = path else { return Ok(None) };
                let started = Instant::now();
                let result = Lyrics::read(&path).and_then(Timeline::from_lrc);
                if !preview {
                    let _ = app.logger().info_with_meta(
                        if result.is_ok() {
                            "已加载本地歌词"
                        } else {
                            "本地歌词加载失败"
                        },
                        json!({
                            "fileName": path.file_name().map(|name| name.to_string_lossy()),
                            "elapsedMs": started.elapsed().as_millis() as u64,
                            "reason": result.as_ref().err(),
                        }),
                    );
                }
                result.map(Some)
            })();
            Some(Event::File(generation, result))
        });
    }

    pub fn track_changed(&self, generation: u64, song: Song) {
        self.run(move |app| {
            let _ = app.logger().info_with_meta(
                "检测到歌曲切换",
                json!({
                    "title": song.title,
                    "artist": song.artist,
                    "player": song.player(),
                }),
            );
            let art = app.media_get_artwork().ok()??;
            if (
                art.title.trim(),
                art.artist.trim(),
                art.source_app_id.as_str(),
            ) != (song.title.as_str(), song.artist.as_str(), song.app.as_str())
            {
                return None;
            }
            let bytes = STANDARD.decode(art.base64).ok()?;
            let mut image = ImageReader::new(Cursor::new(bytes))
                .with_guessed_format()
                .ok()?;
            let mut limits = Limits::default();
            limits.max_image_width = Some(4096);
            limits.max_image_height = Some(4096);
            limits.max_alloc = Some(48 * 1024 * 1024);
            image.limits(limits);
            Some(Event::Artwork(
                generation,
                image.decode().ok()?.thumbnail(144, 144).to_rgba8(),
            ))
        });
    }
}
