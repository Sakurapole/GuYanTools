use crate::fixed_directories::{self, DirectoryTag};
use crate::pixels::{Job, SavePreview};
use crate::runtime::Event;
use crate::{FixedDirectory, Overlay, ScreenshotOverlay, ScreenshotSaveWindow};
use guyantools_native_screenshot_contract::{Annotation, CHANNEL_OUTPUT};
use serde_json::{json, Value};
use slint::winit_030::WinitWindowAccessor;
use slint::{ComponentHandle, ModelRc, SharedString, VecModel};
use std::path::{Path, PathBuf};
use std::rc::Rc;

const MAX_OUTPUT_EDGE: u32 = 16_384;
const MAX_OUTPUT_PIXELS: u32 = 67_108_864;
pub(crate) const FIXED_DIRECTORIES_GET: &str = "storage.get";
pub(crate) const FIXED_DIRECTORIES_SET: &str = "storage.set";
const FIXED_DIRECTORIES_KEY: &str = "screenshot.fixed-directories";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum FolderIntent {
    Choose,
    TagDraft,
}

#[derive(Debug, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "lowercase")]
enum FileFormat {
    Png,
    Jpeg,
    Webp,
    Bmp,
}

impl FileFormat {
    fn selected(label: &str) -> Self {
        match label {
            "JPEG" => Self::Jpeg,
            "WebP" => Self::Webp,
            "BMP" => Self::Bmp,
            _ => Self::Png,
        }
    }

    fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Bmp => "bmp",
        }
    }
}

pub(super) struct SaveState {
    asset_id: String,
    annotations: Vec<Annotation>,
    dimensions: Dimensions,
    preview: Option<SavePreview>,
    preview_revision: u64,
    fixed_directories: Vec<DirectoryTag>,
    pending_directories: Option<DirectoryWrite>,
}

struct DirectoryWrite {
    tags: Vec<DirectoryTag>,
    selected: Option<String>,
}

#[derive(Clone, Copy)]
struct Dimensions {
    original: [u32; 2],
    pixels: [u32; 2],
    percent: bool,
    locked: bool,
    last_axis: usize,
    error: Option<&'static str>,
}

impl Dimensions {
    fn new(width: u32, height: u32) -> Self {
        Self {
            original: [width, height],
            pixels: [width, height],
            percent: false,
            locked: true,
            last_axis: 0,
            error: None,
        }
    }

    fn parse(&self, value: &str, axis: usize) -> Result<u32, &'static str> {
        let value = value.trim();
        let invalid = if axis == 0 {
            "请输入有效的宽度"
        } else {
            "请输入有效的高度"
        };
        let pixels = if self.percent {
            let percent = value.parse::<f64>().map_err(|_| invalid)?;
            if !percent.is_finite() || percent <= 0. {
                return Err(invalid);
            }
            (percent * f64::from(self.original[axis]) / 100.)
                .round()
                .max(1.)
        } else {
            f64::from(value.parse::<u32>().map_err(|_| invalid)?)
        };
        if !(1. ..=f64::from(MAX_OUTPUT_EDGE)).contains(&pixels) {
            return Err("输出宽高须在 1 至 16384 像素之间");
        }
        Ok(pixels as u32)
    }

    fn edit(&mut self, values: [&str; 2], axis: usize) {
        self.last_axis = axis;
        let result = if self.locked {
            self.parse(values[axis], axis).and_then(|pixels| {
                let other = 1 - axis;
                let scaled = (f64::from(pixels) * f64::from(self.original[other])
                    / f64::from(self.original[axis]))
                .round()
                .max(1.) as u32;
                let mut next = self.pixels;
                next[axis] = pixels;
                next[other] = scaled;
                if scaled <= MAX_OUTPUT_EDGE {
                    Ok(next)
                } else {
                    Err("锁定比例后，另一边超过 16384 像素")
                }
            })
        } else {
            self.parse(values[0], 0)
                .and_then(|width| self.parse(values[1], 1).map(|height| [width, height]))
        };
        match result {
            Ok(pixels) if pixels[0] * pixels[1] <= MAX_OUTPUT_PIXELS => {
                self.pixels = pixels;
                self.error = None;
            }
            Ok(_) => self.error = Some("输出尺寸过大，请缩小宽度或高度。"),
            Err(error) => self.error = Some(error),
        }
    }

    fn formatted(&self, axis: usize) -> SharedString {
        if !self.percent {
            return self.pixels[axis].to_string().into();
        }
        let percent = f64::from(self.pixels[axis]) / f64::from(self.original[axis]) * 100.;
        let formatted = format!("{percent:.4}");
        formatted.trim_end_matches('0').trim_end_matches('.').into()
    }

    fn sync(&self, save: &ScreenshotSaveWindow, preserve_edit: bool) {
        if !preserve_edit || (self.locked && self.error.is_none() && self.last_axis == 1) {
            save.set_output_width(self.formatted(0));
        }
        if !preserve_edit || (self.locked && self.error.is_none() && self.last_axis == 0) {
            save.set_output_height(self.formatted(1));
        }
        save.set_output_pixel_width(self.pixels[0] as i32);
        save.set_output_pixel_height(self.pixels[1] as i32);
        save.set_percent_mode(self.percent);
        save.set_keep_aspect(self.locked);
        save.set_error_message(self.error.unwrap_or_default().into());
    }
}

impl Overlay {
    pub(super) fn open_save_window(&self, window: &ScreenshotOverlay) {
        let Some(save) = &self.save_ui else { return };
        {
            let current = self.current.borrow();
            let Some(session) = current.as_ref() else {
                return;
            };
            let (Some(asset_id), Some(crop)) = (&session.asset, session.crop) else {
                return;
            };
            if session.cropped.is_none() || session.outputting || self.save_state.borrow().is_some()
            {
                return;
            }
            let annotations = session.history.annotations().to_vec();
            let dimensions = Dimensions::new(crop.width, crop.height);
            let directory = match &session.save_options.desktop_directory {
                Some(directory) => PathBuf::from(directory),
                None => std::env::var_os("USERPROFILE").map_or_else(std::env::temp_dir, |home| {
                    PathBuf::from(home).join("Desktop")
                }),
            };
            let directory: SharedString = directory.to_string_lossy().as_ref().into();
            save.set_desktop_directory(directory.clone());
            save.set_save_directory(directory);
            save.set_can_browse(cfg!(windows) && session.save_options.allow_folder_picker);
            save.set_can_pin_directory(session.save_options.allow_fixed_directories);
            save.set_fixed_directories(ModelRc::default());
            save.set_updating_directories(session.save_options.allow_fixed_directories);
            save.set_directory_message("".into());
            save.set_path_dialog_open(false);
            save.set_file_format("PNG".into());
            save.set_file_name(super::default_save_name().into());
            save.set_original_width(crop.width as i32);
            save.set_original_height(crop.height as i32);
            save.set_original_preview(false);
            save.set_preview_image(slint::Image::default());
            save.set_saving(false);
            save.set_choosing_directory(false);
            dimensions.sync(save, false);
            self.save_state.replace(Some(SaveState {
                asset_id: asset_id.clone(),
                annotations: annotations.clone(),
                dimensions,
                preview: None,
                preview_revision: 0,
                fixed_directories: Vec::new(),
                pending_directories: None,
            }));
            if session.save_options.allow_fixed_directories {
                session.send(FIXED_DIRECTORIES_GET, json!({"key":FIXED_DIRECTORIES_KEY}));
            }
            let _ = session.worker.send(Job::BeginSave(annotations));
        }

        position_window(save, window);
        save.set_blurred_backdrop(window.get_blurred_screen());
        #[cfg(windows)]
        if let Some(hwnd) = windows_platform::hwnd(save.window()) {
            // The reused HWND can receive activation messages during show().
            windows_platform::configure_save_frame(hwnd);
        }
        if let Err(error) = window.hide().and_then(|()| save.show()) {
            self.close(window, true, Some(format!("无法打开保存窗口: {error}")));
            return;
        }
        window.set_animate_appearance(false);
        window.set_background_image(slint::Image::default());
        window.set_captured_image(slint::Image::default());
        save.set_device_scale(save.window().scale_factor());
        #[cfg(windows)]
        {
            use slint::winit_030::winit::platform::windows::WindowExtWindows;
            save.window()
                .with_winit_window(|w| w.set_skip_taskbar(false));
        }
        apply_window_material(save);
        save.window().with_winit_window(|w| w.focus_window());
        save.invoke_focus();
        save.invoke_reset_preview();
    }

    fn edit_dimensions(
        &self,
        action: impl FnOnce(&mut Dimensions, &ScreenshotSaveWindow),
        preserve: bool,
    ) {
        let mut state = self.save_state.borrow_mut();
        let (Some(save), Some(state)) = (&self.save_ui, state.as_mut()) else {
            return;
        };
        if save.get_saving() || save.get_choosing_directory() {
            return;
        }
        action(&mut state.dimensions, save);
        state.dimensions.sync(save, preserve);
        save.invoke_invalidate_preview();
    }

    fn request_preview(&self, width: i32, height: i32) {
        let current = self.current.borrow();
        let mut state = self.save_state.borrow_mut();
        let (Some(save), Some(session), Some(state)) =
            (&self.save_ui, current.as_ref(), state.as_mut())
        else {
            return;
        };
        let request = SavePreview {
            original: save.get_original_preview(),
            width: width.max(1) as u32,
            height: height.max(1) as u32,
        };
        if state.preview == Some(request) {
            return;
        }
        state.preview = Some(request);
        state.preview_revision += 1;
        let _ = session
            .worker
            .send(Job::SavePreview(state.preview_revision, request));
    }

    pub(super) fn update_save_preview(&self, revision: u64, pixels: crate::pixels::Pixels) {
        if let (Some(save), Some(state)) = (&self.save_ui, self.save_state.borrow().as_ref()) {
            if state.preview_revision == revision {
                save.set_preview_image(slint::Image::from_rgba8(pixels));
            }
        }
    }

    fn save_file(&self) {
        let mut current = self.current.borrow_mut();
        let state = self.save_state.borrow();
        let (Some(save), Some(session), Some(state)) =
            (&self.save_ui, current.as_mut(), state.as_ref())
        else {
            return;
        };
        if session.outputting || save.get_choosing_directory() || save.get_path_dialog_open() {
            return;
        }
        let [width, height] = state.dimensions.pixels;
        let format = FileFormat::selected(&save.get_file_format());
        let result = if let Some(error) = state.dimensions.error {
            Err(error)
        } else {
            output_path(
                Path::new(save.get_save_directory().trim()),
                save.get_file_name().trim(),
                format,
            )
        };
        let path = match result {
            Ok(path) => path,
            Err(error) => {
                save.set_error_message(error.into());
                return;
            }
        };
        session.outputting = true;
        session.state("outputting");
        save.set_error_message("".into());
        save.set_saving(true);
        session.send(
            CHANNEL_OUTPUT,
            json!({
                "assetId": state.asset_id,
                "kind": "file",
                "filePath": path,
                "fileFormat": format,
                "outputWidth": width,
                "outputHeight": height,
                "annotations": state.annotations,
            }),
        );
    }

    pub(super) fn save_reply(&self, result: &Result<Value, String>) {
        if let Some(save) = &self.save_ui {
            save.set_saving(false);
            save.set_error_message(
                match result {
                    Ok(_) => "保存已取消，可以调整设置后重试。",
                    Err(error) if error.contains("NATIVE_SCREENSHOT_FILE_EXISTS") => {
                        "同名文件已存在，请更换文件名。"
                    }
                    Err(error) if error.contains("ENOENT") || error.contains("ENOTDIR") => {
                        "保存目录不存在，请重新选择。"
                    }
                    Err(error) if error.contains("EACCES") || error.contains("EPERM") => {
                        "无法写入此位置，请检查权限或更换目录。"
                    }
                    Err(error) if error.contains("ENOSPC") => "磁盘空间不足，请更换保存目录。",
                    Err(error) if error.contains("EBUSY") => "目标文件正在使用，请更换文件名。",
                    Err(error) if error.contains("PERMISSION_DENIED") => "截图插件缺少保存权限。",
                    Err(error) => {
                        eprintln!("screenshot save: {error}");
                        "保存失败，请检查目录和文件名后重试。"
                    }
                }
                .into(),
            );
        }
    }

    fn open_path_dialog(&self) {
        let state = self.save_state.borrow();
        let (Some(save), Some(state)) = (&self.save_ui, state.as_ref()) else {
            return;
        };
        if !save.get_can_pin_directory()
            || save.get_updating_directories()
            || save.get_saving()
            || save.get_choosing_directory()
            || save.get_path_dialog_open()
        {
            return;
        }
        if state.fixed_directories.len() >= fixed_directories::LIMIT {
            save.set_directory_message("最多添加 8 个固定位置，请先移除一个。".into());
            return;
        }
        let path = save.get_save_directory();
        let desktop = save.get_desktop_directory();
        let already_fixed = fixed_directories::same_path(&path, &desktop)
            || state
                .fixed_directories
                .iter()
                .any(|tag| fixed_directories::same_path(&tag.path, &path));
        let (label, directory) = if path.trim().is_empty() || already_fixed {
            (String::new(), SharedString::default())
        } else {
            (fixed_directories::suggested_label(&path), path)
        };
        save.set_path_dialog_directory(directory);
        save.set_path_dialog_label(label.into());
        save.set_path_dialog_error("".into());
        save.set_path_dialog_open(true);
        save.invoke_focus_path_tag_label();
    }

    fn choose_directory(&self, intent: FolderIntent) {
        let current = self.current.borrow();
        let (Some(save), Some(session)) = (&self.save_ui, current.as_ref()) else {
            return;
        };
        if session.outputting
            || save.get_choosing_directory()
            || !save.get_can_browse()
            || save.get_path_dialog_open() != (intent == FolderIntent::TagDraft)
            || (intent == FolderIntent::TagDraft && save.get_updating_directories())
        {
            return;
        }
        #[cfg(windows)]
        {
            let Some(owner) = windows_platform::hwnd(save.window()) else {
                directory_error(save, intent, "无法打开目录选择器。");
                return;
            };
            let directory = if intent == FolderIntent::TagDraft {
                let draft = save.get_path_dialog_directory();
                if draft.trim().is_empty() {
                    save.get_save_directory()
                } else {
                    draft
                }
            } else {
                save.get_save_directory()
            };
            let directory = PathBuf::from(directory.trim());
            let (events, id) = (self.events.clone(), session.id.clone());
            directory_error(save, intent, "");
            save.set_choosing_directory(true);
            let picker = std::thread::Builder::new()
                .name("screenshot-folder-picker".into())
                .spawn(move || {
                    let result = windows_platform::pick_folder(owner, &directory);
                    let _ = events.send(Event::FolderPicked(id, intent, result));
                });
            if picker.is_err() {
                save.set_choosing_directory(false);
                directory_error(save, intent, "无法打开目录选择器。");
            }
        }
    }

    pub(super) fn folder_picked(
        &self,
        intent: FolderIntent,
        result: Result<Option<PathBuf>, String>,
    ) {
        if let Some(save) = &self.save_ui {
            save.set_choosing_directory(false);
            match result {
                Ok(Some(directory)) => {
                    let directory = directory.to_string_lossy();
                    if intent == FolderIntent::Choose {
                        save.set_save_directory(directory.as_ref().into());
                        save.set_error_message("".into());
                    } else if save.get_path_dialog_open() {
                        save.set_path_dialog_directory(directory.as_ref().into());
                        save.set_path_dialog_error("".into());
                    }
                }
                Ok(None) => {}
                Err(error) => {
                    eprintln!("screenshot folder picker: {error}");
                    directory_error(save, intent, "无法打开目录选择器，可直接输入完整路径。");
                }
            }
            if intent == FolderIntent::TagDraft && save.get_path_dialog_open() {
                save.invoke_focus_path_tag_directory();
            }
        }
    }

    fn save_path_tag(&self) {
        let current = self.current.borrow();
        let (Some(save), Some(session)) = (&self.save_ui, current.as_ref()) else {
            return;
        };
        let state = self.save_state.borrow();
        let Some(state) = state.as_ref() else {
            return;
        };
        if !save.get_path_dialog_open()
            || !session.save_options.allow_fixed_directories
            || save.get_updating_directories()
            || save.get_saving()
            || save.get_choosing_directory()
        {
            return;
        }
        let result = DirectoryTag::new(
            &save.get_path_dialog_label(),
            &save.get_path_dialog_directory(),
        )
        .and_then(|tag| {
            tag.check_new(&state.fixed_directories, &save.get_desktop_directory())?;
            Ok(tag)
        });
        let tag = match result {
            Ok(tag) => tag,
            Err(error) => {
                save.set_path_dialog_error(error.into());
                return;
            }
        };
        // Directory metadata can block on a network share. Keep the native UI
        // responsive and route the result back through the current session.
        save.set_updating_directories(true);
        save.set_path_dialog_error("".into());
        let events = self.events.clone();
        let id = session.id.clone();
        if std::thread::Builder::new()
            .name("screenshot-verify-directory".into())
            .spawn(move || {
                let is_directory = Path::new(&tag.path).is_dir();
                let _ = events.send(Event::DirectoryVerified(id, tag, is_directory));
            })
            .is_err()
        {
            save.set_updating_directories(false);
            save.set_path_dialog_error("无法检查这个目录，请重试。".into());
        }
    }

    pub(super) fn directory_verified(&self, tag: DirectoryTag, exists: bool) {
        let current = self.current.borrow();
        let mut state = self.save_state.borrow_mut();
        let (Some(save), Some(session), Some(state)) =
            (&self.save_ui, current.as_ref(), state.as_mut())
        else {
            return;
        };
        if !save.get_path_dialog_open() || !save.get_updating_directories() {
            return;
        }
        if !exists {
            save.set_updating_directories(false);
            save.set_path_dialog_error("找不到这个目录，请检查路径或重新选择。".into());
            return;
        }
        let path = tag.path.clone();
        let mut tags = state.fixed_directories.clone();
        tags.push(tag);
        persist_directories(
            session,
            state,
            DirectoryWrite {
                tags,
                selected: Some(path),
            },
        );
    }

    fn unpin_directory(&self, path: &str) {
        let current = self.current.borrow();
        let mut state = self.save_state.borrow_mut();
        let (Some(save), Some(session), Some(state)) =
            (&self.save_ui, current.as_ref(), state.as_mut())
        else {
            return;
        };
        if !session.save_options.allow_fixed_directories
            || save.get_updating_directories()
            || save.get_saving()
            || save.get_path_dialog_open()
        {
            return;
        }
        let mut tags = state.fixed_directories.clone();
        tags.retain(|tag| !fixed_directories::same_path(&tag.path, path));
        if tags.len() == state.fixed_directories.len() {
            return;
        }
        save.set_updating_directories(true);
        save.set_directory_message("".into());
        persist_directories(
            session,
            state,
            DirectoryWrite {
                tags,
                selected: None,
            },
        );
    }

    pub(super) fn fixed_directories_reply(&self, channel: &str, result: Result<Value, String>) {
        let mut state = self.save_state.borrow_mut();
        let (Some(save), Some(state)) = (&self.save_ui, state.as_mut()) else {
            return;
        };
        save.set_updating_directories(false);
        let mut reveal_new_tag = false;
        match (channel, result) {
            (FIXED_DIRECTORIES_GET, Ok(value)) => {
                state.fixed_directories =
                    fixed_directories::decode(value, &save.get_desktop_directory());
            }
            (FIXED_DIRECTORIES_SET, Ok(_)) => {
                if let Some(write) = state.pending_directories.take() {
                    state.fixed_directories = write.tags;
                    if let Some(path) = write.selected {
                        save.set_save_directory(path.into());
                        save.set_path_dialog_open(false);
                        save.set_error_message("".into());
                        reveal_new_tag = true;
                    }
                }
            }
            _ => {
                state.pending_directories = None;
                let intent = if save.get_path_dialog_open() {
                    FolderIntent::TagDraft
                } else {
                    FolderIntent::Choose
                };
                directory_error(save, intent, "无法更新固定位置，请检查插件存储权限后重试。");
            }
        }
        save.set_fixed_directories(ModelRc::new(VecModel::from(
            state
                .fixed_directories
                .iter()
                .map(|tag| FixedDirectory {
                    path: tag.path.as_str().into(),
                    label: tag.label.as_str().into(),
                })
                .collect::<Vec<_>>(),
        )));
        if reveal_new_tag {
            save.invoke_show_latest_path_tag();
        }
    }
}

fn directory_error(save: &ScreenshotSaveWindow, intent: FolderIntent, message: &str) {
    if intent == FolderIntent::TagDraft {
        save.set_path_dialog_error(message.into());
    } else {
        save.set_directory_message(message.into());
    }
}

fn persist_directories(session: &crate::Session, state: &mut SaveState, write: DirectoryWrite) {
    session.send(
        FIXED_DIRECTORIES_SET,
        json!({"key":FIXED_DIRECTORIES_KEY,"value":write.tags}),
    );
    state.pending_directories = Some(write);
}

fn output_path(
    directory: &Path,
    file_name: &str,
    format: FileFormat,
) -> Result<PathBuf, &'static str> {
    if !directory.is_absolute() {
        return Err("请输入完整的保存目录路径。");
    }
    if file_name.is_empty()
        || file_name == "."
        || file_name == ".."
        || file_name.ends_with('.')
        || file_name
            .chars()
            .any(|c| c.is_control() || "<>:\"/\\|?*".contains(c))
    {
        return Err("请输入有效的文件名。");
    }
    let stem = file_name
        .rsplit_once('.')
        .filter(|(stem, ext)| {
            !stem.is_empty()
                && ["png", "jpg", "jpeg", "webp", "bmp"]
                    .iter()
                    .any(|format| ext.eq_ignore_ascii_case(format))
        })
        .map_or(file_name, |(stem, _)| stem);
    if stem.ends_with([' ', '.']) {
        return Err("请输入有效的文件名。");
    }
    Ok(directory.join(format!("{stem}.{}", format.extension())))
}

pub(super) fn wire_save_window(
    save: &ScreenshotSaveWindow,
    overlay: &Rc<Overlay>,
    window: &ScreenshotOverlay,
) {
    let state = Rc::downgrade(overlay);
    let editor = window.as_weak();
    let close = move || {
        if let (Some(state), Some(editor)) = (state.upgrade(), editor.upgrade()) {
            state.close(&editor, true, None);
        }
    };
    save.on_cancel_save(close.clone());
    save.window().on_close_requested(move || {
        close();
        slint::CloseRequestResponse::HideWindow
    });
    let weak_save = save.as_weak();
    save.on_material_faded_out(move || {
        if let Some(save) = weak_save.upgrade() {
            if save.window().is_visible() && !save.get_acrylic() {
                apply_window_material(&save);
            }
        }
    });

    let state = Rc::downgrade(overlay);
    save.on_save_file(move || {
        if let Some(state) = state.upgrade() {
            state.save_file();
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_choose_directory(move || {
        if let Some(state) = state.upgrade() {
            state.choose_directory(FolderIntent::Choose);
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_open_path_dialog(move || {
        if let Some(state) = state.upgrade() {
            state.open_path_dialog();
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_browse_path_dialog(move || {
        if let Some(state) = state.upgrade() {
            state.choose_directory(FolderIntent::TagDraft);
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_save_path_tag(move || {
        if let Some(state) = state.upgrade() {
            state.save_path_tag();
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_unpin_directory(move |directory| {
        if let Some(state) = state.upgrade() {
            state.unpin_directory(&directory);
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_refresh_preview(move |w, h| {
        if let Some(state) = state.upgrade() {
            state.request_preview(w, h);
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_edit_size(move |width| {
        if let Some(state) = state.upgrade() {
            state.edit_dimensions(
                |dimensions, save| {
                    dimensions.edit(
                        [&save.get_output_width(), &save.get_output_height()],
                        usize::from(!width),
                    );
                },
                true,
            );
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_switch_unit(move |percent| {
        if let Some(state) = state.upgrade() {
            state.edit_dimensions(
                |dimensions, _| {
                    dimensions.percent = percent;
                    dimensions.error = None;
                },
                false,
            );
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_toggle_aspect(move || {
        if let Some(state) = state.upgrade() {
            state.edit_dimensions(
                |dimensions, save| {
                    dimensions.locked = !dimensions.locked;
                    if dimensions.locked || dimensions.error.is_some() {
                        dimensions.edit(
                            [&save.get_output_width(), &save.get_output_height()],
                            dimensions.last_axis,
                        );
                    }
                },
                true,
            );
        }
    });
    let state = Rc::downgrade(overlay);
    save.on_reset_size(move || {
        if let Some(state) = state.upgrade() {
            state.edit_dimensions(
                |dimensions, _| {
                    dimensions.pixels = dimensions.original;
                    dimensions.error = None;
                },
                false,
            );
        }
    });

    let weak = save.as_weak();
    save.on_minimize_window(move || {
        if let Some(save) = weak.upgrade() {
            save.window().set_minimized(true);
        }
    });
    let weak = save.as_weak();
    save.on_maximize_window(move || {
        if let Some(save) = weak.upgrade() {
            save.window().set_maximized(!save.window().is_maximized());
        }
    });
    let weak = save.as_weak();
    save.on_drag_window(move || {
        if let Some(save) = weak.upgrade() {
            let _ = save
                .window()
                .with_winit_window(|window| window.drag_window());
        }
    });
    use slint::winit_030::{winit::event::WindowEvent, EventResult};
    let weak = save.as_weak();
    save.window().on_winit_window_event(move |_, event| {
        if let (Some(save), WindowEvent::ScaleFactorChanged { scale_factor, .. }) =
            (weak.upgrade(), event)
        {
            save.set_device_scale(*scale_factor as f32);
        }
        EventResult::Propagate
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dimensions_follow_the_edited_axis_and_percent_uses_the_original_size() {
        let mut size = Dimensions::new(1073, 738);
        size.edit(["1073", "369"], 1);
        assert_eq!(size.pixels, [537, 369]);
        size.percent = true;
        size.edit(["50", "100"], 0);
        assert_eq!(size.pixels, [537, 369]);
        size.locked = false;
        size.edit(["25", "12.5"], 1);
        assert_eq!(size.pixels, [268, 92]);
        size.edit(["", "10"], 0);
        assert!(size.error.is_some());
        assert_eq!(size.pixels, [268, 92]);
    }

    #[cfg(windows)]
    #[test]
    fn output_name_preserves_dots_and_stays_in_the_selected_directory() {
        let directory = Path::new(r"C:\shots");
        assert_eq!(
            output_path(directory, "shot.v2", FileFormat::Png).unwrap(),
            directory.join("shot.v2.png")
        );
        assert_eq!(
            output_path(directory, "shot.v2.PNG", FileFormat::Jpeg).unwrap(),
            directory.join("shot.v2.jpg")
        );
        assert_eq!(
            output_path(directory, "shot.jpeg", FileFormat::Webp).unwrap(),
            directory.join("shot.webp")
        );
        assert!(output_path(directory, "../outside", FileFormat::Png).is_err());
        assert!(output_path(directory, "D:outside", FileFormat::Bmp).is_err());
    }
}

fn position_window(save: &ScreenshotSaveWindow, editor: &ScreenshotOverlay) {
    save.window().set_minimized(false);
    save.window().set_maximized(false);
    #[cfg(windows)]
    if let Some(area) = windows_platform::work_area(editor.window()) {
        let scale = editor.window().scale_factor();
        let width = ((1280. * scale).round() as i32).min(area.right - area.left);
        let height = ((720. * scale).round() as i32).min(area.bottom - area.top);
        save.window().set_position(slint::PhysicalPosition::new(
            (area.left + area.right - width) / 2,
            (area.top + area.bottom - height) / 2,
        ));
        save.window()
            .set_size(slint::PhysicalSize::new(width as u32, height as u32));
    }
    #[cfg(not(windows))]
    let _ = editor;
}

pub(super) fn apply_window_material(save: &ScreenshotSaveWindow) {
    #[cfg(windows)]
    {
        let enabled = windows_platform::set_acrylic(
            save.window(),
            save.get_acrylic(),
            save.global::<crate::UiTheme>().get_dark(),
        );
        save.set_native_acrylic(enabled);
    }
    #[cfg(not(windows))]
    save.set_native_acrylic(false);
}

#[cfg(windows)]
mod windows_platform {
    use super::*;
    use slint::winit_030::winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use windows::core::{w, HRESULT, PCWSTR};
    use windows::Win32::{
        Foundation::HWND,
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_APARTMENTTHREADED,
        },
        UI::Shell::{
            FileOpenDialog, IFileOpenDialog, IShellItem, SHCreateItemFromParsingName,
            FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_PATHMUSTEXIST, FOS_PICKFOLDERS,
            SIGDN_FILESYSPATH,
        },
    };
    use windows_sys::Win32::{
        Foundation::{HWND as RawHwnd, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Dwm::{
            DwmExtendFrameIntoClientArea, DwmSetWindowAttribute, DWMSBT_NONE,
            DWMSBT_TRANSIENTWINDOW, DWMWA_ALLOW_NCPAINT, DWMWA_SYSTEMBACKDROP_TYPE,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
        },
        Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        },
        UI::{
            Controls::MARGINS,
            HiDpi::GetDpiForWindow,
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::{
                GetWindowLongW, GetWindowRect, IsZoomed, SetWindowLongW, SetWindowPos, GWL_STYLE,
                HTBOTTOM, HTBOTTOMLEFT, HTBOTTOMRIGHT, HTLEFT, HTRIGHT, HTTOP, HTTOPLEFT,
                HTTOPRIGHT, STYLESTRUCT, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
                SWP_NOZORDER, WM_NCACTIVATE, WM_NCDESTROY, WM_NCHITTEST, WM_NCPAINT,
                WM_STYLECHANGING, WS_CAPTION,
            },
        },
    };

    const SAVE_FRAME_SUBCLASS: usize = 1;
    // UxTheme sends these separate non-client paints on activation. They are
    // not in the Windows SDK headers; all other messages keep their default path.
    const WM_NCUAHDRAWCAPTION: u32 = 0x00AE;
    const WM_NCUAHDRAWFRAME: u32 = 0x00AF;

    pub(super) fn hwnd(window: &slint::Window) -> Option<isize> {
        window
            .with_winit_window(|window| match window.window_handle().ok()?.as_raw() {
                RawWindowHandle::Win32(handle) => Some(handle.hwnd.get()),
                _ => None,
            })
            .flatten()
    }

    pub(super) fn work_area(window: &slint::Window) -> Option<RECT> {
        let hwnd = hwnd(window)?;
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        // The owner belongs to the live overlay window.
        unsafe {
            let monitor = MonitorFromWindow(hwnd as _, MONITOR_DEFAULTTONEAREST);
            (GetMonitorInfoW(monitor, &mut info) != 0).then_some(info.rcWork)
        }
    }

    pub(super) fn configure_save_frame(hwnd: isize) -> bool {
        // Called on the Slint window thread. Reinstalling the same proc/id on
        // a reused HWND is idempotent and needs no per-window Rust allocation.
        let hwnd = hwnd as RawHwnd;
        unsafe {
            if SetWindowSubclass(hwnd, Some(save_frame_proc), SAVE_FRAME_SUBCLASS, 0) == 0 {
                return false;
            }
            let style = GetWindowLongW(hwnd, GWL_STYLE);
            if style & WS_CAPTION as i32 == 0 {
                return true;
            }
            SetWindowLongW(hwnd, GWL_STYLE, style & !(WS_CAPTION as i32));
            let changed = SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
            );
            changed != 0 && GetWindowLongW(hwnd, GWL_STYLE) & WS_CAPTION as i32 == 0
        }
    }

    unsafe extern "system" fn save_frame_proc(
        hwnd: RawHwnd,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        subclass: usize,
        _data: usize,
    ) -> LRESULT {
        match message {
            // Leave focus tracking in Winit; prevent the system's non-client paint.
            WM_NCACTIVATE => return unsafe { DefSubclassProc(hwnd, message, wparam, -1) },
            WM_NCPAINT | WM_NCUAHDRAWCAPTION | WM_NCUAHDRAWFRAME => return 0,
            WM_NCHITTEST => {
                let mut bounds = RECT::default();
                if unsafe { IsZoomed(hwnd) == 0 && GetWindowRect(hwnd, &mut bounds) != 0 } {
                    // Negative monitor coordinates must remain signed. Make only the
                    // outer grip native; the title bar and all controls are client items.
                    let x = lparam as i16 as i32;
                    let y = (lparam >> 16) as i16 as i32;
                    let dpi = unsafe { GetDpiForWindow(hwnd) }.max(96);
                    if let Some(edge) = resize_edge(bounds, x, y, (6 * dpi).div_ceil(96) as i32) {
                        return edge as LRESULT;
                    }
                }
            }
            WM_STYLECHANGING if wparam as i32 == GWL_STYLE => {
                // Winit keeps WS_CAPTION even with no-frame and reapplies it
                // when pinning, maximizing, or updating window transparency.
                // Strip only the caption, retaining native resize and system
                // commands. Leave DWM's rendering policy alone.
                if let Some(change) = unsafe { (lparam as *mut STYLESTRUCT).as_mut() } {
                    change.styleNew &= !WS_CAPTION;
                }
            }
            WM_NCDESTROY => unsafe {
                RemoveWindowSubclass(hwnd, Some(save_frame_proc), subclass);
            },
            _ => {}
        }
        unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
    }

    fn resize_edge(bounds: RECT, x: i32, y: i32, grip: i32) -> Option<u32> {
        if x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom {
            return None;
        }
        let left = x < bounds.left + grip;
        let right = x >= bounds.right - grip;
        if y >= bounds.bottom - grip {
            Some(if left {
                HTBOTTOMLEFT
            } else if right {
                HTBOTTOMRIGHT
            } else {
                HTBOTTOM
            })
        } else if y < bounds.top + grip {
            Some(if left {
                HTTOPLEFT
            } else if right {
                HTTOPRIGHT
            } else {
                HTTOP
            })
        } else if left {
            Some(HTLEFT)
        } else if right {
            Some(HTRIGHT)
        } else {
            None
        }
    }

    #[test]
    fn resize_grips_exclude_the_client_area_on_a_negative_origin_display() {
        let bounds = RECT {
            left: -1000,
            top: -80,
            right: -100,
            bottom: 620,
        };
        assert_eq!(resize_edge(bounds, -1000, -80, 8), Some(HTTOPLEFT));
        assert_eq!(resize_edge(bounds, -101, 619, 8), Some(HTBOTTOMRIGHT));
        assert_eq!(resize_edge(bounds, -100, 619, 8), None);
        assert_eq!(resize_edge(bounds, -980, -60, 8), None);
    }

    #[test]
    fn save_frame_filters_caption_when_window_styles_are_reapplied() {
        use std::ptr::null_mut;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, WS_OVERLAPPEDWINDOW, WS_THICKFRAME,
        };

        // A hidden HWND on this thread exercises actual WM_STYLECHANGING
        // dispatch without creating another Slint event loop.
        unsafe {
            let hwnd = CreateWindowExW(
                0,
                w!("STATIC").as_ptr(),
                w!("").as_ptr(),
                WS_OVERLAPPEDWINDOW,
                0,
                0,
                200,
                160,
                null_mut(),
                null_mut(),
                null_mut(),
                std::ptr::null(),
            );
            assert!(!hwnd.is_null());
            let installed = configure_save_frame(hwnd as isize);
            let initial = GetWindowLongW(hwnd, GWL_STYLE) as u32;
            SetWindowLongW(hwnd, GWL_STYLE, WS_OVERLAPPEDWINDOW as i32);
            let reapplied = GetWindowLongW(hwnd, GWL_STYLE) as u32;
            DestroyWindow(hwnd);
            assert!(installed);
            assert_eq!(initial & WS_CAPTION, 0);
            assert_eq!(reapplied & WS_CAPTION, 0);
            assert_ne!(reapplied & WS_THICKFRAME, 0);
        }
    }

    pub(super) fn set_acrylic(window: &slint::Window, enabled: bool, dark: bool) -> bool {
        let Some(hwnd) = hwnd(window) else {
            return false;
        };
        let custom_frame = configure_save_frame(hwnd);
        let hwnd = hwnd as RawHwnd;
        let margins = |v| MARGINS {
            cxLeftWidth: v,
            cxRightWidth: v,
            cyTopHeight: v,
            cyBottomHeight: v,
        };
        let set = |attribute: u32, value: i32| unsafe {
            DwmSetWindowAttribute(hwnd, attribute, (&value as *const i32).cast(), 4) >= 0
        };
        set(DWMWA_USE_IMMERSIVE_DARK_MODE as u32, i32::from(dark));
        set(DWMWA_ALLOW_NCPAINT as u32, 0);
        // Only the save HWND gets a live system backdrop. The capture HWND must
        // continue to display the same frozen desktop pixels.
        if enabled
            && custom_frame
            && set(DWMWA_SYSTEMBACKDROP_TYPE as u32, DWMSBT_TRANSIENTWINDOW)
            && unsafe { DwmExtendFrameIntoClientArea(hwnd, &margins(-1)) } >= 0
        {
            return true;
        }
        set(DWMWA_SYSTEMBACKDROP_TYPE as u32, DWMSBT_NONE);
        unsafe {
            DwmExtendFrameIntoClientArea(hwnd, &margins(0));
        }
        false
    }

    pub(super) fn pick_folder(owner: isize, directory: &Path) -> Result<Option<PathBuf>, String> {
        struct Apartment;
        impl Drop for Apartment {
            fn drop(&mut self) {
                unsafe { CoUninitialize() };
            }
        }
        // Keep the modal Shell dialog on its own STA and attach it to the save HWND.
        let result = unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED)
                .ok()
                .and_then(|()| {
                    let _apartment = Apartment;
                    let dialog: IFileOpenDialog =
                        CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
                    dialog.SetOptions(
                        dialog.GetOptions()?
                            | FOS_PICKFOLDERS
                            | FOS_FORCEFILESYSTEM
                            | FOS_PATHMUSTEXIST
                            | FOS_NOCHANGEDIR,
                    )?;
                    dialog.SetTitle(w!("选择截图保存目录"))?;
                    dialog.SetOkButtonLabel(w!("选择此文件夹"))?;
                    if directory.is_absolute() {
                        let wide: Vec<_> = directory.as_os_str().encode_wide().chain([0]).collect();
                        if let Ok(folder) = SHCreateItemFromParsingName::<_, _, IShellItem>(
                            PCWSTR(wide.as_ptr()),
                            None,
                        ) {
                            let _ = dialog.SetFolder(&folder);
                        }
                    }
                    if let Err(error) = dialog.Show(Some(HWND(owner as _))) {
                        if error.code() == HRESULT::from_win32(1223) {
                            return Ok(None);
                        }
                        return Err(error);
                    }
                    let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
                    let directory = PathBuf::from(OsString::from_wide(path.as_wide()));
                    CoTaskMemFree(Some(path.0.cast()));
                    Ok(Some(directory))
                })
        };
        result.map_err(|error| error.to_string())
    }
}
