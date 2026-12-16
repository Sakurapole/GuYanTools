use guyantools_app_sdk::GuyanApp;
use image::{ImageDecoder, ImageReader, Limits, RgbaImage};
use serde_json::{json, Value};
use std::{
    io::{BufRead, Seek},
    path::PathBuf,
};

pub type Load = Result<Option<(String, RgbaImage)>, &'static str>;
const INVALID: &str = "无法解码图片，请检查文件是否完整或换一张试试";
const LARGE: &str = "图片尺寸过大，请选择较小的图片";
const MAX_BYTES: u64 = 256 * 1024 * 1024;
fn decode(data: impl BufRead + Seek, max: u32) -> Result<RgbaImage, &'static str> {
    let mut reader = ImageReader::new(data)
        .with_guessed_format()
        .map_err(|_| INVALID)?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(max);
    limits.max_image_height = Some(max);
    limits.max_alloc = Some(MAX_BYTES);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|error| match error {
        image::ImageError::Limits(_) => LARGE,
        _ => INVALID,
    })?;
    let (w, h) = decoder.dimensions();
    if w == 0 || h == 0 {
        return Err(INVALID);
    }
    if w > max
        || h > max
        || u64::from(w) * u64::from(h) > MAX_BYTES / 4
        || decoder.total_bytes() > MAX_BYTES
    {
        return Err(LARGE);
    }
    let orientation = decoder.orientation().map_err(|_| INVALID)?;
    let mut image = image::DynamicImage::from_decoder(decoder).map_err(|_| INVALID)?;
    image.apply_orientation(orientation);
    Ok(image.into_rgba8())
}
fn selection(result: &Value) -> Result<Option<PathBuf>, &'static str> {
    if result.is_null() {
        return Ok(None);
    }
    result["path"]
        .as_str()
        .filter(|p| !p.is_empty())
        .map(|p| Some(PathBuf::from(p)))
        .ok_or("未收到图片路径，请重新选择")
}
pub fn load(app: &GuyanApp, preview: bool, initial: Option<PathBuf>, max: u32) -> Load {
    let path = if preview {
        match initial {
            Some(path) => Some(path),
            None => preview_dialog()?,
        }
    } else {
        let result = app
            .request("files.open", json!({"kind":"image"}))
            .map_err(|_| "无法打开文件选择器，请检查插件权限")?;
        selection(&result)?
    };
    let Some(path) = path else { return Ok(None) };
    let file = std::fs::File::open(&path).map_err(|_| "无法读取图片，请检查文件或访问权限")?;
    let image = decode(std::io::BufReader::new(file), max)?;
    Ok(Some((
        path.file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        image,
    )))
}
#[cfg(windows)]
fn preview_dialog() -> Result<Option<PathBuf>, &'static str> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::UI::Controls::Dialogs::*;
    let filter: Vec<_> = "图片\0*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif;*.ico;*.tif;*.tiff\0\0"
        .encode_utf16()
        .collect();
    let mut path = vec![0u16; 32768];
    // Optional fields allow zero initialization. Both buffers outlive the synchronous call.
    let mut dialog: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    dialog.lStructSize = std::mem::size_of_val(&dialog) as u32;
    dialog.lpstrFilter = filter.as_ptr();
    dialog.lpstrFile = path.as_mut_ptr();
    dialog.nMaxFile = path.len() as u32;
    dialog.Flags = OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER;
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        return if unsafe { CommDlgExtendedError() } == 0 {
            Ok(None)
        } else {
            Err("无法打开文件选择器")
        };
    }
    let end = path.iter().position(|c| *c == 0).ok_or("图片路径太长")?;
    Ok(Some(std::ffi::OsString::from_wide(&path[..end]).into()))
}
#[cfg(not(windows))]
fn preview_dialog() -> Result<Option<PathBuf>, &'static str> {
    Err("请通过 --preview 图片路径 打开图片")
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    #[test]
    fn decodes_png_with_alpha_and_rejects_oversized_texture() {
        let rgba = RgbaImage::from_raw(2, 1, vec![255, 0, 0, 0, 0, 0, 255, 127]).unwrap();
        let mut bytes = Cursor::new(Vec::new());
        rgba.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        bytes.set_position(0);
        assert_eq!(decode(&mut bytes, 2).unwrap(), rgba);
        bytes.set_position(0);
        assert_eq!(decode(bytes, 1), Err(LARGE));
    }
    #[test]
    fn corrupt_or_unknown_data_is_recoverable() {
        for data in [b"\x89PNG\r\n\x1a\n".as_slice(), b"not an image"] {
            assert_eq!(decode(Cursor::new(data), 1024), Err(INVALID));
        }
    }
    #[test]
    fn distinguishes_cancel_from_invalid_response() {
        assert_eq!(selection(&Value::Null), Ok(None));
        assert!(selection(&json!({"path":""})).is_err());
        assert_eq!(
            selection(&json!({"name":"图.png","path":"D:/图.png"})),
            Ok(Some("D:/图.png".into()))
        );
    }
}
