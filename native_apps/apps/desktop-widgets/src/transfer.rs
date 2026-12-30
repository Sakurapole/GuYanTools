//! Write-ahead, single-batch undo. No path supplied by an imported layout is used for a move.
use crate::{
    model::Layout,
    organizer::{attributes, desktop, leaf, reserved, safe_dir, ARCHIVE},
};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

const LIMIT: usize = 256;
const CHANGED: &str = "项目已变更，请重新预览";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Stamp {
    // Store 64-bit Windows identities as strings across the JSON/JavaScript boundary.
    id: String,
    version: String,
    directory: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub name: String,
    pub group: String,
    stamp: Stamp,
}

impl Entry {
    pub fn directory(&self) -> bool {
        self.stamp.directory
    }
    pub fn relative(&self) -> PathBuf {
        Path::new(ARCHIVE).join(&self.group).join(&self.name)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Batch {
    pub root: PathBuf,
    pub entries: Vec<Entry>,
}

#[derive(Debug, Clone)]
pub struct Preview {
    pub batch: Batch,
    pub skipped: Vec<String>,
}

pub struct Report {
    pub done: usize,
    pub errors: Vec<String>,
    pub remaining: Option<Batch>,
}

fn vacant(path: &Path) -> bool {
    matches!(fs::symlink_metadata(path), Err(e) if e.kind() == io::ErrorKind::NotFound)
}

fn safe_group(title: &str, id: u32) -> String {
    let title: String = title
        .chars()
        .map(|c| {
            if "\\/:*?\"<>|".contains(c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    format!("盒子 {id} · {}", title.trim_matches(['.', ' ']))
}

fn validate(entry: &Entry) -> bool {
    leaf(&entry.name)
        && !reserved(&entry.name)
        && leaf(&entry.group)
        && entry.group.starts_with("盒子 ")
        && entry.group.contains(" · ")
}

// Mapped roots and background assets must remain reachable after a move. Compare
// components so a folder called "Work" doesn't exclude a sibling named "Workshop".
fn in_use(layout: &Layout, path: &Path) -> bool {
    let contains = |p: &PathBuf| {
        p.ancestors().any(|parent| {
            parent == path || parent.as_os_str().eq_ignore_ascii_case(path.as_os_str())
        })
    };
    layout.look.picture.as_ref().is_some_and(contains)
        || layout.cards.iter().any(|card| {
            card.folder.as_ref().is_some_and(contains)
                || card
                    .look
                    .as_ref()
                    .and_then(|l| l.picture.as_ref())
                    .is_some_and(contains)
        })
}

pub fn check_references(batch: &Batch, layout: &Layout, undo: bool) -> Result<(), String> {
    for entry in &batch.entries {
        let source = if undo {
            batch.root.join(entry.relative())
        } else {
            batch.root.join(&entry.name)
        };
        if in_use(layout, &source) {
            return Err(format!(
                "{} 正被组件使用，请解除映射或更换背景后重试",
                entry.name
            ));
        }
    }
    Ok(())
}

pub fn preview(root: &Path, layout: &Layout) -> Result<Preview, String> {
    safe_dir(root).map_err(|e| e.to_string())?;
    let archive = root.join(ARCHIVE);
    if !vacant(&archive) {
        safe_dir(&archive).map_err(|_| "桌面收纳目录已被占用或重定向")?;
    }
    let listing = desktop(root, None);
    let mut skipped = vec![];
    if !listing.error.is_empty() {
        skipped.push(listing.error);
    }
    let mut entries = vec![];
    let classifier = crate::organizer::Classifier::new(layout);
    for item in listing.entries {
        if item.archived.is_some() {
            continue;
        }
        let name = &item.name;
        if in_use(layout, &item.path) {
            skipped.push(format!("{name} · 组件映射或背景正在使用"));
            continue;
        }
        if item.hidden || item.linked {
            skipped.push(format!("{name} · 隐藏项或重解析点"));
            continue;
        }
        if entries.len() >= LIMIT {
            skipped.push(format!("{name} · 单次最多 {LIMIT} 项"));
            continue;
        }
        let id = classifier.classify(&item).target;
        let Some(card) = layout.card(id) else {
            continue;
        };
        let group = safe_group(&card.title, id);
        let dir = archive.join(&group);
        if !leaf(&group) || (!vacant(&dir) && safe_dir(&dir).is_err()) || !vacant(&dir.join(name)) {
            skipped.push(format!("{name} · 目标同名或目录不可用"));
            continue;
        }
        match native::inspect(&item.path) {
            Ok(stamp) => entries.push(Entry {
                name: item.name,
                group,
                stamp,
            }),
            Err(_) => skipped.push(format!("{name} · 无法确认文件标识")),
        }
    }
    Ok(Preview {
        batch: Batch {
            root: root.into(),
            entries,
        },
        skipped,
    })
}

fn ensure_dir(path: &Path) -> io::Result<()> {
    match fs::create_dir(path) {
        Ok(()) => (),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
        Err(e) => return Err(e),
    }
    safe_dir(path)
}

fn transfer(root: &Path, entry: &Entry, undo: bool) -> Result<bool, String> {
    if !validate(entry) {
        return Err("记录中的路径无效".into());
    }
    let archive = root.join(ARCHIVE);
    let group = archive.join(&entry.group);
    let original = root.join(&entry.name);
    let filed = group.join(&entry.name);
    let invalid = |_| "目录不存在、被占用或已重定向".to_string();
    // A crash may leave a durable intent for an item that was never moved or already restored.
    if undo && native::inspect(&original).is_ok_and(|s| s.id == entry.stamp.id) {
        return Ok(false);
    }
    if !undo {
        if !native::inspect(&original).is_ok_and(|s| s == entry.stamp) {
            return Err(CHANGED.into());
        }
        ensure_dir(&archive).map_err(invalid)?;
    }
    let _archive_guard = native::guard_dir(&archive).map_err(invalid)?;
    if !undo {
        ensure_dir(&group).map_err(invalid)?;
    }
    let _group_guard = native::guard_dir(&group).map_err(invalid)?;
    let (source, destination) = if undo {
        (filed, original)
    } else {
        (original, filed)
    };
    if !vacant(&destination) {
        return Err("目标已有同名项目".into());
    }
    native::move_checked(&source, &destination, &entry.stamp, undo).map_err(|e| e.to_string())?;
    Ok(true)
}

/// The caller serializes journal access. Persist intent before the first mutation,
/// then narrow the log to entries still eligible for undo.
pub fn execute(
    root: &Path,
    batch: &Batch,
    undo: bool,
    mut persist: impl FnMut(Option<&Batch>) -> Result<(), String>,
) -> Result<Report, String> {
    if root != batch.root
        || batch.entries.is_empty()
        || batch.entries.len() > LIMIT
        || !batch.entries.iter().all(validate)
    {
        return Err("桌面位置已改变或批次记录无效".into());
    }
    let _root_guard = native::guard_dir(root).map_err(|_| "桌面目录不可用")?;
    if !undo {
        persist(Some(batch))?;
    }
    let mut remaining = Batch {
        root: root.to_owned(),
        entries: vec![],
    };
    let mut errors = vec![];
    let mut done = 0;
    for entry in &batch.entries {
        match transfer(root, entry, undo) {
            Ok(changed) => {
                if changed {
                    done += 1;
                }
                if !undo {
                    remaining.entries.push(entry.clone());
                }
            }
            Err(message) => {
                errors.push(format!("{} · {}", entry.name, message));
                if undo {
                    remaining.entries.push(entry.clone());
                }
            }
        }
    }
    let mut remaining = (!remaining.entries.is_empty()).then_some(remaining);
    if remaining.as_ref() != Some(batch) && persist(remaining.as_ref()).is_err() {
        errors.push("无法更新撤销记录，已保留完整批次供重试".into());
        remaining = Some(batch.clone());
    }
    Ok(Report {
        done,
        errors,
        remaining,
    })
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::{
        fs::{File, OpenOptions},
        mem::{offset_of, size_of},
        os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle},
    };
    use windows_sys::Win32::Storage::FileSystem::*;

    fn open(path: &Path, access: u32) -> io::Result<File> {
        OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES | access)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
    }

    pub(super) fn guard_dir(path: &Path) -> io::Result<File> {
        let handle = open(path, 0)?;
        let meta = handle.metadata()?;
        if !meta.is_dir() || attributes(&meta).2 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(handle)
    }

    fn stamp(file: &File) -> io::Result<Stamp> {
        let meta = file.metadata()?;
        if attributes(&meta) != (false, false, false) {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        let mut i = BY_HANDLE_FILE_INFORMATION::default();
        // The open handle pins the object until both identification and rename finish.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut i) } == 0 {
            return Err(io::Error::last_os_error());
        }
        if (i.nFileIndexHigh, i.nFileIndexLow) == (0, 0)
            || (!meta.is_dir() && i.nNumberOfLinks != 1)
        {
            return Err(io::ErrorKind::Unsupported.into());
        }
        let t = i.ftCreationTime;
        let m = i.ftLastWriteTime;
        Ok(Stamp {
            id: format!(
                "{}-{}-{}-{}-{}",
                i.dwVolumeSerialNumber,
                i.nFileIndexHigh,
                i.nFileIndexLow,
                t.dwHighDateTime,
                t.dwLowDateTime
            ),
            version: format!("{}-{}-{}", m.dwHighDateTime, m.dwLowDateTime, meta.len()),
            directory: meta.is_dir(),
        })
    }

    pub(super) fn inspect(path: &Path) -> io::Result<Stamp> {
        stamp(&open(path, 0)?)
    }

    pub(super) fn move_checked(
        from: &Path,
        to: &Path,
        expected: &Stamp,
        undo: bool,
    ) -> io::Result<()> {
        let file = open(from, DELETE)?;
        let now = stamp(&file)?;
        if now.id != expected.id
            || now.directory != expected.directory
            || (!undo && now != *expected)
        {
            return Err(io::Error::other(CHANGED));
        }
        let target: Vec<u16> = to.as_os_str().encode_wide().collect();
        let length = target.len() * 2;
        let bytes = size_of::<FILE_RENAME_INFO>() + length;
        let mut aligned = vec![0usize; bytes.div_ceil(size_of::<usize>())];
        // FILE_RENAME_INFO ends in a variable-length UTF-16 array. The zeroed flags
        // disable replacement; rename by handle avoids re-opening a swapped source.
        unsafe {
            let info = aligned.as_mut_ptr().cast::<FILE_RENAME_INFO>();
            (*info).FileNameLength = length as u32;
            let name = info
                .cast::<u8>()
                .add(offset_of!(FILE_RENAME_INFO, FileName))
                .cast::<u16>();
            std::ptr::copy_nonoverlapping(target.as_ptr(), name, target.len());
            if SetFileInformationByHandle(
                file.as_raw_handle(),
                FileRenameInfo,
                info.cast(),
                bytes as u32,
            ) == 0
            {
                return Err(io::Error::last_os_error());
            }
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod native {
    use super::*;
    pub(super) fn guard_dir(_: &Path) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
    pub(super) fn inspect(_: &Path) -> io::Result<Stamp> {
        Err(io::ErrorKind::Unsupported.into())
    }
    pub(super) fn move_checked(_: &Path, _: &Path, _: &Stamp, _: bool) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
}
