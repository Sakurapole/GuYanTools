use crate::{lyrics::Lyrics, session::LoadResult};
use guyantools_app_sdk::{FileKind, GuyanApp};
use std::path::PathBuf;

pub fn load(app: &GuyanApp, preview: bool, initial: Option<PathBuf>) -> LoadResult {
    let path = if preview {
        match initial {
            Some(path) => path,
            None => match preview_picker()? {
                Some(path) => path,
                None => return Ok(None),
            },
        }
    } else {
        let Some(file) = app
            .files_open(FileKind::Lyrics)
            .map_err(|_| "无法打开文件选择器，请检查插件权限")?
        else {
            return Ok(None);
        };
        PathBuf::from(file.path)
    };
    Lyrics::read(&path).map(Some)
}

#[cfg(windows)]
fn preview_picker() -> Result<Option<PathBuf>, &'static str> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows_sys::Win32::UI::Controls::Dialogs::*;

    let mut path = vec![0u16; 32768];
    let filter: Vec<u16> = "LRC (*.lrc)\0*.lrc\0\0".encode_utf16().collect();
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        lpstrFilter: filter.as_ptr(),
        lpstrFile: path.as_mut_ptr(),
        nMaxFile: path.len() as u32,
        Flags: OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER,
        ..Default::default()
    };
    // Both UTF-16 buffers live for the entire synchronous call on the preview worker.
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        return if unsafe { CommDlgExtendedError() } == 0 {
            Ok(None)
        } else {
            Err("无法打开文件选择器")
        };
    }
    let len = path.iter().position(|&c| c == 0).ok_or("文件路径过长")?;
    Ok(Some(OsString::from_wide(&path[..len]).into()))
}

#[cfg(not(windows))]
fn preview_picker() -> Result<Option<PathBuf>, &'static str> {
    Err("请使用 --preview <文件路径> 载入歌词")
}
