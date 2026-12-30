//! Host requests and file transactions are serialized. Scans and Shell icon work
//! use separate queues so a slow directory cannot hold up the undo journal.
use crate::{
    backup::{self, History},
    model::{Id, Layout},
    organizer::{self, Snapshot},
    placement::Point,
    platform,
    transfer::{self, Batch, Preview, Report},
};
use guyantools_app_sdk::{FileKind, GuyanApp, HostContext};
use image::{ImageReader, Limits, RgbaImage};
use std::{
    fs::File,
    io::BufReader,
    path::{Path, PathBuf},
    sync::mpsc,
    sync::{Arc, Mutex},
    thread,
    time::Instant,
};

const LAYOUT: &str = "layout.v1";
const PREVIOUS: &str = "layout.before-restore.v1";
const HISTORY: &str = "backups.v1";
const JOURNAL: &str = "undo.v1";
const ICON_SESSION: &str = "desktop-icons-session.v1";

fn check_access(ctx: &HostContext, write: bool) -> Result<(), &'static str> {
    let has = |permission: &str| ctx.permissions.iter().any(|p| p == permission);
    if ctx.plugin_id != "guyantools.desktop-widgets"
        || ctx.runtime != "native-ui"
        || ctx.backend != "slint"
        || !has("ui.native-window")
        || !has("files.read")
        || !has("storage.self")
    {
        return Err("桌面组件缺少文件读取或私有存储授权，请在宿主内重新启用");
    }
    if write && !has("files.write") {
        return Err("文件移动需要宿主批准写入权限");
    }
    Ok(())
}

#[derive(Clone, Copy)]
pub enum Picker {
    Folder(Option<Id>),
    Picture(Option<Id>),
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Asset {
    Icon(i32),
    DesktopIcon(i32),
    DesktopLabel {
        text: String,
        font: String,
        size: i32,
        width: i32,
        height: i32,
    },
    Background(i32),
}

pub type ImageRequest = (PathBuf, Asset, std::sync::Weak<()>, bool, Option<Arc<[u8]>>);

pub struct Initial {
    pub layout: Layout,
    pub history: History,
    pub journal: Option<Batch>,
    pub root: Option<PathBuf>,
    pub shared_root: Option<PathBuf>,
    pub warning: String,
    pub read_only: bool,
}

pub enum Event {
    Panel(String, i32, String),
    Card(Id, String, i32, Option<Point>),
    FileMenu(Id, i32, Vec<PathBuf>, Point),
    FileDrag(Id, i32, Vec<PathBuf>, Option<Point>),
    FileAction(Id, String, i32, PathBuf, Option<Point>),
    #[cfg(windows)]
    CancelDrag(Id),
    #[cfg(windows)]
    DisplayMetrics,
    DesktopItem(String, PathBuf, Point),
    #[cfg(windows)]
    DragReleased(Id, Point),
    DropFiles(Id, Vec<PathBuf>),
    Loaded(Box<Initial>),
    Saved(Result<(), String>),
    Applied(Box<Layout>),
    History(Result<(), String>),
    Scanned(u64, Snapshot, bool),
    Changed(u64),
    Delta(u64, crate::watch::Patch),
    DesktopLayout(Result<crate::shell_icons::DesktopLayout, &'static str>),
    DesktopVisibility(bool, Result<(), &'static str>),
    Picked(Picker, Option<PathBuf>),
    Imported(Box<Layout>, bool),
    Message(String, bool),
    Miniature(PathBuf, Asset, std::sync::Weak<()>, Option<RgbaImage>, bool),
    Prepared(Preview),
    Transferred(Report, bool),
    Finished,
    Shortcuts([String; 2], bool),
    Closed,
}

pub enum Job {
    Load,
    DesktopVisibility(bool),
    Save(Box<Layout>),
    Apply(Box<Layout>, Box<Layout>),
    History(History),
    Pick(Picker),
    Export(Box<Layout>, bool),
    Import(Box<Layout>, bool),
    Keys([String; 2]),
    ShowDesktop,
    Open(PathBuf),
    OpenDesktopItem(PathBuf),
    Preview(Box<Layout>),
    Move(Batch, bool),
    Finish,
    Stop,
}

pub struct Scan {
    pub watch: bool,
    pub generation: u64,
    pub root: Option<PathBuf>,
    pub shared_root: Option<PathBuf>,
    pub folders: Vec<(Id, PathBuf, PathBuf)>,
}

pub struct Workers {
    pub tx: mpsc::Sender<Event>,
    pub rx: mpsc::Receiver<Event>,
    pub jobs: mpsc::Sender<Job>,
    pub scans: mpsc::Sender<crate::watch::Command>,
    pub shell_reads: mpsc::SyncSender<()>,
    pub images: Arc<mpsc::Sender<ImageRequest>>,
}

impl Workers {
    pub fn start(app: GuyanApp, preview: bool) -> Self {
        let cache_path = if preview || cfg!(test) {
            None
        } else {
            platform::icon_cache_path()
        };
        Self::with_cache(app, preview, cache_path)
    }

    pub(crate) fn with_cache(app: GuyanApp, preview: bool, cache_path: Option<PathBuf>) -> Self {
        let (tx, rx) = mpsc::channel();
        let (jobs, requests) = mpsc::channel();
        let (scans, directories) = mpsc::channel();
        let (shell_reads, reads) = mpsc::sync_channel(1);
        let (images, icons) = mpsc::channel::<ImageRequest>();
        let images = Arc::new(images);
        if !preview {
            let send = tx.clone();
            thread::spawn(move || {
                let _com = platform::Apartment::start();
                let mut session = Session {
                    app,
                    root: None,
                    shared_root: None,
                    journal: None,
                    keys: Default::default(),
                    writable: false,
                    original_icons: None,
                };
                for job in requests {
                    let stop = matches!(job, Job::Stop);
                    let event = session
                        .handle(job)
                        .unwrap_or_else(|e| Event::Message(e, true));
                    if send.send(event).is_err() || stop {
                        break;
                    }
                }
            });
            // Reading an Explorer folder can block in COM. Keep saves, picker
            // requests and especially restoration of native icons independent.
            let send = tx.clone();
            thread::spawn(move || {
                let _com = platform::Apartment::start();
                while reads.recv().is_ok() {
                    if send
                        .send(Event::DesktopLayout(crate::shell_icons::layout()))
                        .is_err()
                    {
                        break;
                    }
                }
            });
            let send = tx.clone();
            thread::spawn(move || crate::watch::run(directories, send));
            let icons = Arc::new(Mutex::new(icons));
            let cache = crate::icon_cache::Cache::start(cache_path);
            for _ in 0..4 {
                let cache = cache.clone();
                let send = tx.clone();
                let icons = icons.clone();
                let retries = Arc::downgrade(&images);
                thread::spawn(move || {
                    let _com = platform::Apartment::start();
                    let mut original: Option<(PathBuf, RgbaImage)> = None;
                    let mut source = platform::IconSource::default();
                    loop {
                        let Ok((path, asset, ticket, fresh, pidl)) = icons.lock().unwrap().recv()
                        else {
                            break;
                        };
                        if ticket.strong_count() == 0 {
                            continue;
                        }
                        let mut placeholder = false;
                        let image = match &asset {
                            Asset::Background(blur) => {
                                if original.as_ref().is_none_or(|(src, _)| src != &path) {
                                    original = picture(&path).map(|p| (path.clone(), p));
                                }
                                original.as_ref().map(|(_, src)| {
                                    if *blur > 0 {
                                        image::imageops::blur(src, *blur as f32)
                                    } else {
                                        src.clone()
                                    }
                                })
                            }
                            Asset::Icon(size) | Asset::DesktopIcon(size) => {
                                let image = cache.load(&path, *size, fresh, |file| {
                                    source.load(file, *size, fresh, pidl.as_deref())
                                });
                                if image.is_none() && pidl.is_some() {
                                    // An image list can be busy during the first parallel pass.
                                    // Queue one parsing-name retry behind visible rows. Keeping
                                    // only a weak sender lets all workers exit on shutdown.
                                    if let Some(queue) = retries.upgrade() {
                                        let _ = queue.send((path, asset, ticket, true, None));
                                    }
                                    continue;
                                }
                                image.or_else(|| {
                                    placeholder = true;
                                    platform::IconSource::placeholder(*size)
                                })
                            }
                            Asset::DesktopLabel {
                                text,
                                font,
                                size,
                                width,
                                height,
                            } => platform::desktop_label(text, font, *size, *width, *height),
                        };
                        if send
                            .send(Event::Miniature(path, asset, ticket, image, placeholder))
                            .is_err()
                        {
                            break;
                        }
                    }
                });
            }
        }
        Self {
            tx,
            rx,
            jobs,
            scans,
            shell_reads,
            images,
        }
    }
}

fn picture(path: &Path) -> Option<RgbaImage> {
    const MAX: u64 = 12 * 1024 * 1024;
    let file = File::open(path).ok()?;
    if file.metadata().ok()?.len() > MAX {
        return None;
    }
    let mut reader = ImageReader::new(BufReader::new(file))
        .with_guessed_format()
        .ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(96 * 1024 * 1024);
    reader.limits(limits);
    Some(reader.decode().ok()?.thumbnail(1024, 768).into_rgba8())
}

struct Session {
    app: GuyanApp,
    root: Option<PathBuf>,
    shared_root: Option<PathBuf>,
    journal: Option<Batch>,
    keys: [String; 2],
    writable: bool,
    original_icons: Option<bool>,
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.restore_icons();
    }
}

impl Session {
    fn access(&self, write: bool) -> Result<(), &'static str> {
        let context = self
            .app
            .get_context()
            .map_err(|_| "无法核对宿主授权，操作已停止")?;
        check_access(&context, write)
    }

    fn load(&mut self) -> Initial {
        if let Err(reason) = self.access(false) {
            return Initial {
                layout: Layout::desktop_mode_default(),
                history: History::default(),
                journal: None,
                root: None,
                shared_root: None,
                warning: reason.into(),
                read_only: true,
            };
        }
        self.root = platform::desktop_root();
        self.shared_root = platform::shared_desktop_root().filter(|path| {
            self.root
                .as_ref()
                .is_none_or(|root| !root.as_os_str().eq_ignore_ascii_case(path.as_os_str()))
        });
        let mut warnings = vec![];
        let session = self.app.storage_get::<bool>(ICON_SESSION);
        if let Ok(Some(previous)) = session.as_ref() {
            self.original_icons = Some(*previous);
            if self.restore_icons().is_err() {
                warnings.push("未能还原上次桌面图标状态，已保留恢复记录");
            }
        }
        let backups = self.app.storage_get::<serde_json::Value>(HISTORY);
        let (history, damaged) = History::recover(backups.as_ref().ok().cloned().flatten());
        if damaged {
            warnings.push("已跳过损坏或重复的布局快照");
        }
        let log = self.app.storage_get::<Batch>(JOURNAL);
        let config = self.app.storage_get::<serde_json::Value>(LAYOUT);
        self.writable = session.is_ok() && config.is_ok() && log.is_ok() && backups.is_ok();
        if !self.writable {
            warnings.push("读取私有存储失败，已暂停保存和文件移动，请检查权限后重启");
        }
        self.journal = log.unwrap_or_default();
        let layout = match config {
            Ok(Some(raw)) => match serde_json::from_value::<Layout>(raw) {
                Ok(layout) if layout.validate().is_ok() => layout,
                _ => {
                    if let Some(saved) = self
                        .app
                        .storage_get::<Layout>(PREVIOUS)
                        .ok()
                        .flatten()
                        .filter(|l| l.validate().is_ok())
                    {
                        warnings.push("布局损坏，已读取最近一次应用配置前的布局");
                        saved
                    } else if let Some(b) = history.0.first() {
                        warnings.push("布局损坏，已读取最近的有效备份");
                        b.layout.clone()
                    } else {
                        warnings.push("布局无效，已恢复默认分组");
                        Layout::desktop_mode_default()
                    }
                }
            },
            _ => Layout::desktop_mode_default(),
        };
        // Old releases silently reset any layout whose titles resembled the sample.
        // Keep all user layouts, including those created from the built-in rules.
        if self.journal.is_some() {
            warnings.push("上次收纳可在“移动与撤销”中处理");
        }
        Initial {
            layout,
            history,
            journal: self.journal.clone(),
            root: self.root.clone(),
            shared_root: self.shared_root.clone(),
            warning: warnings.join("。"),
            read_only: !self.writable,
        }
    }

    fn restore_icons(&mut self) -> Result<(), &'static str> {
        if let Some(original) = self.original_icons {
            crate::shell_icons::visibility(Some(original))?;
            self.original_icons = None;
            self.app
                .storage_delete(ICON_SESSION)
                .map_err(|_| "图标已还原，清理会话记录失败")?;
        }
        Ok(())
    }

    fn set_desktop_visibility(&mut self, native_visible: bool) -> Result<(), &'static str> {
        if native_visible {
            return self.restore_icons();
        }
        self.access(false)?;
        if !self.writable {
            return Err("无法记录 Explorer 原状态，桌面图标接管已跳过");
        }
        #[cfg(windows)]
        if crate::surface::competing_desktop() {
            return Err("其他程序正在管理桌面图标，已暂停接管");
        }
        if self.original_icons.is_none() {
            let visible = crate::shell_icons::visibility(None)?;
            self.app
                .storage_set(ICON_SESSION, visible)
                .map_err(|_| "无法保存 Explorer 图标状态")?;
            self.original_icons = Some(visible);
        }
        if let Err(reason) = crate::shell_icons::visibility(Some(false)) {
            let _ = self.restore_icons();
            return Err(reason);
        }
        Ok(())
    }

    fn bind(&self, keys: &[String; 2]) -> bool {
        let mut ok = true;
        for (key, command) in keys.iter().zip([
            "guyantools.desktop-widgets.toggle",
            "guyantools.desktop-widgets.refresh",
        ]) {
            if !key.is_empty() && !self.app.shortcuts_register(key, command).unwrap_or(false) {
                ok = false;
            }
        }
        ok
    }

    fn unbind(&self, keys: &[String; 2]) {
        for key in keys.iter().filter(|k| !k.is_empty()) {
            let _ = self.app.shortcuts_unregister(key);
        }
    }

    fn shortcuts(&mut self, keys: [String; 2]) -> Event {
        if self.keys == keys {
            return Event::Shortcuts(keys, true);
        }
        self.unbind(&self.keys);
        let ok = self.bind(&keys);
        if ok {
            self.keys = keys;
        } else {
            self.unbind(&keys);
            if !self.bind(&self.keys) {
                self.unbind(&self.keys);
                self.keys = Default::default();
            }
        }
        Event::Shortcuts(self.keys.clone(), ok)
    }

    fn store_log(&self, batch: Option<&Batch>) -> Result<(), String> {
        match batch {
            Some(b) => self.app.storage_set(JOURNAL, b),
            None => self.app.storage_delete(JOURNAL),
        }
        .map_err(|_| "无法持久化撤销记录，未开始新的移动".to_string())
    }

    fn handle(&mut self, job: Job) -> Result<Event, String> {
        if !self.writable
            && matches!(
                job,
                Job::Save(_)
                    | Job::Apply(..)
                    | Job::History(_)
                    | Job::Move(..)
                    | Job::Finish
                    | Job::Preview(_)
            )
        {
            return Err("存储不可用，请检查权限并重启插件".into());
        }
        let cancelled = || Event::Message("已取消，原有设置未改变".into(), false);
        let notifier = |text: &str| Event::Message(text.into(), false);
        let picker_error = |_| "选择器不可用，请检查文件和对话框权限";
        Ok(match job {
            Job::DesktopVisibility(visible) => {
                Event::DesktopVisibility(visible, self.set_desktop_visibility(visible))
            }
            Job::Load => {
                let started = Instant::now();
                let initial = self.load();
                let _ = self.app.logger().info_with_meta(
                    "桌面组件初始化完成",
                    serde_json::json!({
                        "elapsedMs": started.elapsed().as_millis() as u64,
                        "desktopAvailable": initial.root.is_some(),
                        "readOnly": initial.read_only,
                        "pendingUndo": initial.journal.is_some(),
                    }),
                );
                Event::Loaded(Box::new(initial))
            }
            Job::Apply(previous, next) => {
                previous.validate()?;
                next.validate()?;
                self.app
                    .storage_set(PREVIOUS, previous)
                    .map_err(|_| "未能保留当前布局，已取消应用")?;
                self.app
                    .storage_set(LAYOUT, &next)
                    .map_err(|_| "未能保存新布局，当前布局已保留")?;
                Event::Applied(next)
            }
            Job::Save(layout) => {
                if let Err(reason) = layout.validate() {
                    return Ok(Event::Saved(Err(reason.into())));
                }
                Event::Saved(
                    self.app
                        .storage_set(LAYOUT, layout)
                        .map_err(|_| "保存布局失败，请检查存储权限或剩余空间".into()),
                )
            }
            Job::History(history) => Event::History(
                self.app
                    .storage_set(HISTORY, history)
                    .map_err(|_| "保存快照失败，已还原备份列表".into()),
            ),
            Job::Keys(keys) => self.shortcuts(keys),
            Job::OpenDesktopItem(name) => {
                if !platform::open_desktop_item(&name) {
                    return Err("Windows 无法打开这个桌面项目".into());
                }
                notifier("已打开桌面项目")
            }
            Job::ShowDesktop => {
                if !platform::show_desktop() {
                    return Err("Windows 无法显示桌面，请按 Win + D".into());
                }
                notifier("已请求 Windows 显示桌面")
            }
            Job::Pick(picker) => {
                let kind = match picker {
                    Picker::Folder(_) => FileKind::Folder,
                    Picker::Picture(_) => FileKind::Image,
                };
                let selected = self.app.files_open(kind).map_err(picker_error)?;
                if let Some(selected) = selected {
                    let path = PathBuf::from(selected.path);
                    match picker {
                        Picker::Folder(_) => {
                            organizer::safe_dir(&path).map_err(|_| "目录无效或属于重解析点")?
                        }
                        Picker::Picture(_) if picture(&path).is_none() => {
                            return Err("无法读取图片，请使用 12 MB 以内的 PNG 或 JPEG".into())
                        }
                        _ => (),
                    }
                    Event::Picked(picker, Some(path))
                } else {
                    cancelled()
                }
            }
            Job::Export(layout, rules) => {
                let data = backup::export(&layout, rules)?;
                let name = if rules {
                    "桌面规则.json"
                } else {
                    "桌面布局.json"
                };
                if self
                    .app
                    .files_save(name, &data)
                    .map_err(|_| "导出失败，请检查文件写入权限")?
                    .is_none()
                {
                    cancelled()
                } else {
                    notifier("已导出配置")
                }
            }
            Job::Import(layout, rules) => {
                if let Some(file) = self.app.files_open(FileKind::Text).map_err(picker_error)? {
                    let next = backup::import(Path::new(&file.path), &layout, rules)?;
                    Event::Imported(Box::new(next), rules)
                } else {
                    cancelled()
                }
            }
            Job::Open(path) => {
                if !platform::open(&path) {
                    return Err("项目已移动或系统无法打开，请尝试刷新".into());
                }
                notifier("已交给系统打开")
            }
            Job::Preview(layout) => {
                if self.journal.is_some() {
                    return Err("请先处理上一次移动".into());
                }
                let root = self.root.as_deref().ok_or("桌面位置不可用")?;
                let started = Instant::now();
                let preview = transfer::preview(root, &layout)?;
                let _ = self.app.logger().info_with_meta(
                    "桌面整理预览完成",
                    serde_json::json!({
                        "entries": preview.batch.entries.len(),
                        "skipped": preview.skipped.len(),
                        "elapsedMs": started.elapsed().as_millis() as u64,
                    }),
                );
                Event::Prepared(preview)
            }
            Job::Move(batch, undo) => {
                self.access(true)?;
                let durable = self
                    .app
                    .storage_get::<Batch>(JOURNAL)
                    .map_err(|_| "撤销记录暂时不可用，本次未移动")?;
                if durable != self.journal {
                    return Err("持久化撤销记录已变化，请重新打开插件核对".into());
                }
                if (undo && self.journal.as_ref() != Some(&batch))
                    || (!undo && self.journal.is_some())
                {
                    return Err("移动记录已改变，请重新打开插件核对".into());
                }
                let root = platform::desktop_root().ok_or("桌面位置不可用")?;
                let started = Instant::now();
                let report = transfer::execute(&root, &batch, undo, |b| self.store_log(b))?;
                self.journal.clone_from(&report.remaining);
                let _ = self.app.logger().info_with_meta(
                    if undo {
                        "桌面整理撤销完成"
                    } else {
                        "桌面整理完成"
                    },
                    serde_json::json!({
                        "processed": report.done,
                        "errors": report.errors.len(),
                        "elapsedMs": started.elapsed().as_millis() as u64,
                    }),
                );
                Event::Transferred(report, undo)
            }
            Job::Finish => {
                if self
                    .app
                    .storage_get::<Batch>(JOURNAL)
                    .map_err(|_| "无法读取撤销记录")?
                    != self.journal
                {
                    return Err("持久化撤销记录已变化，未结束该批次".into());
                }
                self.store_log(None)?;
                self.journal = None;
                Event::Finished
            }
            Job::Stop => {
                let _ = self.restore_icons();
                self.unbind(&self.keys);
                Event::Closed
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_write_and_identity_are_checked_separately_from_read_access() {
        let mut context = HostContext {
            plugin_id: "guyantools.desktop-widgets".into(),
            runtime: "native-ui".into(),
            backend: "slint".into(),
            permissions: vec![
                "ui.native-window".into(),
                "files.read".into(),
                "storage.self".into(),
            ],
        };
        assert!(check_access(&context, false).is_ok());
        assert!(check_access(&context, true).is_err());
        context.permissions.push("files.write".into());
        assert!(check_access(&context, true).is_ok());
        context.plugin_id = "other".into();
        assert!(check_access(&context, false).is_err());
    }
}
