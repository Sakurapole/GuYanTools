#[cfg(feature = "napi")]
use image::codecs::png::PngEncoder;
#[cfg(feature = "napi")]
use image::{ExtendedColorType, ImageEncoder};
#[cfg(feature = "napi")]
use napi::bindgen_prelude::{Buffer, Error, Result};
#[cfg(feature = "napi")]
use napi_derive::napi;
#[cfg(feature = "napi")]
use std::fs;
#[cfg(feature = "napi")]
use std::ptr::null_mut;
#[cfg(feature = "napi")]
use std::sync::{Mutex, OnceLock};

#[cfg(feature = "napi")]
struct CapturedDesktopFrame {
    width: u32,
    height: u32,
    origin_x: i32,
    origin_y: i32,
    scale_factor: f64,
    bgra: Vec<u8>,
}

#[cfg(feature = "napi")]
static LATEST_FRAME: OnceLock<Mutex<Option<CapturedDesktopFrame>>> = OnceLock::new();

pub fn dip_region_to_pixel_rect(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
) -> (i32, i32, u32, u32) {
    let scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    (
        (x * scale).round() as i32,
        (y * scale).round() as i32,
        (width * scale).round().max(1.0) as u32,
        (height * scale).round().max(1.0) as u32,
    )
}

#[cfg(feature = "napi")]
#[napi(js_name = "captureScreenshotFrameNative")]
pub async fn capture_screenshot_frame_native(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
) -> Result<String> {
    tokio::task::spawn_blocking(move || capture_desktop_frame(x, y, width, height, scale_factor))
        .await
        .map_err(|error| Error::from_reason(format!("桌面帧采集任务失败: {}", error)))?
        .map_err(Error::from_reason)
}

#[cfg(feature = "napi")]
#[napi(js_name = "writeScreenshotFrameNative")]
pub async fn write_screenshot_frame_native(file_path: String) -> Result<String> {
    tokio::task::spawn_blocking(move || {
        let frame = LATEST_FRAME
            .get_or_init(|| Mutex::new(None))
            .lock()
            .map_err(|_| "SCREENSHOT_FRAME_LOCK_POISONED".to_string())?;
        let frame = frame
            .as_ref()
            .ok_or_else(|| "SCREENSHOT_FRAME_UNAVAILABLE".to_string())?;
        fs::write(&file_path, &frame.bgra)
            .map_err(|error| format!("SCREENSHOT_FRAME_FILE_WRITE_FAILED: {}", error))?;
        serde_json::to_string(&serde_json::json!({
            "width": frame.width,
            "height": frame.height,
            "byteSize": frame.bgra.len(),
            "pixelFormat": "bgra8"
        }))
        .map_err(|error| format!("截图原始帧元数据序列化失败: {}", error))
    })
    .await
    .map_err(|error| Error::from_reason(format!("截图原始帧写入任务失败: {}", error)))?
    .map_err(Error::from_reason)
}

#[cfg(feature = "napi")]
#[napi(js_name = "clearScreenshotFrameNative")]
pub fn clear_screenshot_frame_native() -> Result<()> {
    let mut frame = LATEST_FRAME
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| Error::from_reason("SCREENSHOT_FRAME_LOCK_POISONED"))?;
    *frame = None;
    Ok(())
}

#[cfg(feature = "napi")]
fn capture_desktop_frame(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
) -> std::result::Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let (origin_x, origin_y, width, height, bgra) =
            capture_display_frame(x, y, width, height, scale_factor)?;
        let mut slot = LATEST_FRAME
            .get_or_init(|| Mutex::new(None))
            .lock()
            .map_err(|_| "SCREENSHOT_FRAME_LOCK_POISONED".to_string())?;
        *slot = Some(CapturedDesktopFrame {
            width,
            height,
            origin_x,
            origin_y,
            scale_factor: if scale_factor.is_finite() && scale_factor > 0.0 {
                scale_factor
            } else {
                1.0
            },
            bgra,
        });
        serde_json::to_string(&serde_json::json!({
            "width": width,
            "height": height,
            "originX": origin_x,
            "originY": origin_y,
        }))
        .map_err(|error| format!("截图帧元数据序列化失败: {}", error))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (x, y, width, height, scale_factor);
        Err("NATIVE_SCREEN_CAPTURE_UNSUPPORTED".to_string())
    }
}

#[cfg(all(feature = "napi", target_os = "windows"))]
#[napi(js_name = "listVisibleWindowsNative")]
pub fn list_visible_windows_native() -> Result<String> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, RECT};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowRect, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
        IsWindowVisible,
    };

    struct WindowRecord {
        id: String,
        title: String,
        bounds: RECT,
        process_name: Option<String>,
    }

    unsafe extern "system" fn callback(hwnd: HWND, lparam: isize) -> i32 {
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let title_len = GetWindowTextLengthW(hwnd);
        if title_len <= 0 {
            return 1;
        }
        let mut title = vec![0u16; title_len as usize + 1];
        let copied = GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32);
        if copied <= 0 {
            return 1;
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect) == 0 || rect.right <= rect.left || rect.bottom <= rect.top
        {
            return 1;
        }
        let mut process_id = 0u32;
        GetWindowThreadProcessId(hwnd, &mut process_id);
        let process_name = if process_id == 0 {
            None
        } else {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process_id);
            if handle.is_null() {
                None
            } else {
                let mut buffer = vec![0u16; 1024];
                let mut length = buffer.len() as u32;
                let value =
                    if QueryFullProcessImageNameW(handle, 0, buffer.as_mut_ptr(), &mut length) != 0
                    {
                        std::path::PathBuf::from(std::ffi::OsString::from_wide(
                            &buffer[..length as usize],
                        ))
                        .file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                    } else {
                        None
                    };
                CloseHandle(handle);
                value
            }
        };
        let records = &mut *(lparam as *mut Vec<WindowRecord>);
        records.push(WindowRecord {
            id: format!("hwnd:{hwnd:?}"),
            title: String::from_utf16_lossy(&title[..copied as usize]),
            bounds: rect,
            process_name,
        });
        1
    }

    let mut records = Vec::<WindowRecord>::new();
    unsafe { EnumWindows(Some(callback), &mut records as *mut _ as isize) };
    let payload = records
        .into_iter()
        .map(|item| {
            serde_json::json!({
                "id": item.id,
                "title": item.title,
                "bounds": {
                    "x": item.bounds.left,
                    "y": item.bounds.top,
                    "width": item.bounds.right - item.bounds.left,
                    "height": item.bounds.bottom - item.bounds.top,
                },
                "processName": item.process_name,
            })
        })
        .collect::<Vec<_>>();
    serde_json::to_string(&payload).map_err(|error| Error::from_reason(error.to_string()))
}

#[cfg(all(feature = "napi", not(target_os = "windows")))]
#[napi(js_name = "listVisibleWindowsNative")]
pub fn list_visible_windows_native() -> Result<String> {
    Err(Error::from_reason("NATIVE_WINDOW_ENUM_UNSUPPORTED"))
}

#[cfg(feature = "napi")]
#[napi(js_name = "captureScreenshotRegionNativeToFile")]
pub async fn capture_screenshot_region_native_to_file(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
    allow_fresh_capture: bool,
    file_path: String,
) -> Result<String> {
    tokio::task::spawn_blocking(move || {
        let (pixel_width, pixel_height, bgra) =
            capture_region_bgra(x, y, width, height, scale_factor, allow_fresh_capture)?;
        fs::write(&file_path, &bgra)
            .map_err(|error| format!("SCREENSHOT_REGION_FILE_WRITE_FAILED: {}", error))?;
        serde_json::to_string(&serde_json::json!({
            "width": pixel_width,
            "height": pixel_height,
            "byteSize": bgra.len(),
            "pixelFormat": "bgra8"
        }))
        .map_err(|error| format!("截图原始区域元数据序列化失败: {}", error))
    })
    .await
    .map_err(|error| Error::from_reason(format!("截图原始区域写入任务失败: {}", error)))?
    .map_err(Error::from_reason)
}

#[cfg(feature = "napi")]
#[napi(js_name = "captureScreenshotRegionNative")]
pub async fn capture_screenshot_region_native(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
    allow_fresh_capture: Option<bool>,
) -> Result<Buffer> {
    tokio::task::spawn_blocking(move || {
        let (pixel_width, pixel_height, bgra) = capture_region_bgra(
            x,
            y,
            width,
            height,
            scale_factor,
            allow_fresh_capture.unwrap_or(false),
        )?;
        encode_bgra_png(&bgra, pixel_width, pixel_height)
    })
    .await
    .map_err(|error| Error::from_reason(format!("截图捕获任务执行失败: {}", error)))?
    .map(Buffer::from)
    .map_err(Error::from_reason)
}

#[cfg(feature = "napi")]
fn capture_region_bgra(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
    allow_fresh_capture: bool,
) -> std::result::Result<(u32, u32, Vec<u8>), String> {
    #[cfg(target_os = "windows")]
    {
        let (left, top, pixel_width, pixel_height) =
            dip_region_to_pixel_rect(x, y, width, height, scale_factor);
        let cached_crop = {
            let frame = LATEST_FRAME
                .get_or_init(|| Mutex::new(None))
                .lock()
                .map_err(|_| "SCREENSHOT_FRAME_LOCK_POISONED".to_string())?;
            frame.as_ref().and_then(|frame| {
                if (frame.scale_factor - scale_factor).abs() > 0.01 {
                    return None;
                }
                crop_bgra_frame(
                    &frame.bgra,
                    frame.width,
                    frame.height,
                    frame.origin_x,
                    frame.origin_y,
                    left,
                    top,
                    pixel_width,
                    pixel_height,
                )
                .ok()
            })
        };
        let bgra = match cached_crop {
            Some(crop) => crop,
            None if allow_fresh_capture => capture_bgra(left, top, pixel_width, pixel_height)?,
            None => return Err("SCREENSHOT_CACHED_FRAME_UNAVAILABLE".to_string()),
        };
        Ok((pixel_width, pixel_height, bgra))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (x, y, width, height, scale_factor, allow_fresh_capture);
        Err("NATIVE_SCREEN_CAPTURE_UNSUPPORTED".to_string())
    }
}

fn crop_bgra_frame(
    frame: &[u8],
    frame_width: u32,
    frame_height: u32,
    origin_x: i32,
    origin_y: i32,
    screen_x: i32,
    screen_y: i32,
    width: u32,
    height: u32,
) -> std::result::Result<Vec<u8>, String> {
    let left = screen_x - origin_x;
    let top = screen_y - origin_y;
    if left < 0
        || top < 0
        || left as u32 + width > frame_width
        || top as u32 + height > frame_height
    {
        return Err("SCREENSHOT_REGION_OUTSIDE_CACHED_FRAME".to_string());
    }
    let expected = frame_width as usize * frame_height as usize * 4;
    if frame.len() != expected {
        return Err("SCREENSHOT_FRAME_SIZE_MISMATCH".to_string());
    }

    let row_bytes = width as usize * 4;
    let mut result = Vec::with_capacity(row_bytes * height as usize);
    for row in top as usize..(top as usize + height as usize) {
        let start = row * frame_width as usize * 4 + left as usize * 4;
        result.extend_from_slice(&frame[start..start + row_bytes]);
    }
    Ok(result)
}

#[cfg(all(feature = "napi", target_os = "windows"))]
fn capture_display_frame(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
) -> std::result::Result<(i32, i32, u32, u32, Vec<u8>), String> {
    let (origin_x, origin_y, pixel_width, pixel_height) =
        dip_region_to_pixel_rect(x, y, width, height, scale_factor);
    let bgra = capture_bgra(origin_x, origin_y, pixel_width, pixel_height)?;
    Ok((origin_x, origin_y, pixel_width, pixel_height, bgra))
}

#[cfg(all(feature = "napi", target_os = "windows"))]
fn capture_bgra(
    left: i32,
    top: i32,
    width: u32,
    height: u32,
) -> std::result::Result<Vec<u8>, String> {
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, SRCCOPY,
    };
    use windows_sys::Win32::Graphics::Gdi::{GetDC, ReleaseDC};

    if width == 0 || height == 0 || width > 16_384 || height > 16_384 {
        return Err("SCREENSHOT_REGION_INVALID_SIZE".to_string());
    }
    let screen_dc: HDC = unsafe { GetDC(null_mut()) };
    if screen_dc.is_null() {
        return Err("SCREENSHOT_GET_DC_FAILED".to_string());
    }
    let memory_dc = unsafe { CreateCompatibleDC(screen_dc) };
    if memory_dc.is_null() {
        unsafe { ReleaseDC(null_mut(), screen_dc) };
        return Err("SCREENSHOT_CREATE_MEMORY_DC_FAILED".to_string());
    }

    let mut info = BITMAPINFO::default();
    info.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: width as i32,
        biHeight: -(height as i32),
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        biSizeImage: width.saturating_mul(height).saturating_mul(4),
        ..Default::default()
    };
    let mut bitmap_bits = null_mut();
    let bitmap: HBITMAP = unsafe {
        CreateDIBSection(
            screen_dc,
            &info,
            DIB_RGB_COLORS,
            &mut bitmap_bits,
            null_mut(),
            0,
        )
    };
    if bitmap.is_null() || bitmap_bits.is_null() {
        unsafe {
            DeleteDC(memory_dc);
            ReleaseDC(null_mut(), screen_dc);
        }
        return Err("SCREENSHOT_CREATE_DIB_FAILED".to_string());
    }

    let previous: HGDIOBJ = unsafe { SelectObject(memory_dc, bitmap as HGDIOBJ) };
    let copied = unsafe {
        BitBlt(
            memory_dc,
            0,
            0,
            width as i32,
            height as i32,
            screen_dc,
            left,
            top,
            SRCCOPY,
        )
    } != 0;
    let pixels = if copied {
        let byte_len = width as usize * height as usize * 4;
        Ok(unsafe { std::slice::from_raw_parts(bitmap_bits.cast::<u8>(), byte_len) }.to_vec())
    } else {
        Err("SCREENSHOT_BITBLT_FAILED".to_string())
    };
    unsafe {
        SelectObject(memory_dc, previous);
        DeleteObject(bitmap as HGDIOBJ);
        DeleteDC(memory_dc);
        ReleaseDC(null_mut(), screen_dc);
    }
    pixels
}

#[cfg(feature = "napi")]
fn encode_bgra_png(bgra: &[u8], width: u32, height: u32) -> std::result::Result<Vec<u8>, String> {
    let mut rgba = Vec::with_capacity(bgra.len());
    for pixel in bgra.chunks_exact(4) {
        rgba.extend_from_slice(&[pixel[2], pixel[1], pixel[0], 255]);
    }
    let mut png = Vec::new();
    PngEncoder::new(&mut png)
        .write_image(&rgba, width, height, ExtendedColorType::Rgba8)
        .map_err(|error| format!("截图 PNG 编码失败: {}", error))?;
    Ok(png)
}

#[cfg(test)]
mod tests {
    use super::{crop_bgra_frame, dip_region_to_pixel_rect};

    #[test]
    fn converts_dip_region_to_scaled_pixel_rect() {
        assert_eq!(
            dip_region_to_pixel_rect(600.0, 166.4, 1493.6, 803.2, 1.25),
            (750, 208, 1867, 1004)
        );
    }

    #[test]
    fn crops_bgra_frame_using_virtual_desktop_origin() {
        let frame = vec![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
        let cropped = crop_bgra_frame(&frame, 2, 2, 10, 20, 11, 21, 1, 1).unwrap();
        assert_eq!(cropped, vec![13, 14, 15, 16]);
    }

    #[test]
    fn rejects_crop_outside_cached_frame() {
        let frame = vec![0; 16];
        assert!(crop_bgra_frame(&frame, 2, 2, 0, 0, 1, 1, 2, 2).is_err());
    }

    #[test]
    fn preserves_negative_virtual_desktop_coordinates() {
        assert_eq!(
            dip_region_to_pixel_rect(-320.0, -100.0, 160.0, 80.0, 1.5),
            (-480, -150, 240, 120)
        );
    }
}
