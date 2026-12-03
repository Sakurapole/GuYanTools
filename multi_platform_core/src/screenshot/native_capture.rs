#[cfg(feature = "napi")]
use image::codecs::png::PngEncoder;
#[cfg(feature = "napi")]
use image::{ExtendedColorType, ImageEncoder};
#[cfg(feature = "napi")]
use napi::bindgen_prelude::{Buffer, Error, Result};
#[cfg(feature = "napi")]
use napi_derive::napi;
#[cfg(feature = "napi")]
use std::ptr::null_mut;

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
#[napi(js_name = "captureScreenshotRegionNative")]
pub async fn capture_screenshot_region_native(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
) -> Result<Buffer> {
    tokio::task::spawn_blocking(move || capture_region_png(x, y, width, height, scale_factor))
        .await
        .map_err(|error| Error::from_reason(format!("截图捕获任务执行失败: {}", error)))?
        .map(Buffer::from)
        .map_err(Error::from_reason)
}

#[cfg(feature = "napi")]
fn capture_region_png(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
) -> std::result::Result<Vec<u8>, String> {
    #[cfg(target_os = "windows")]
    {
        capture_region_png_windows(x, y, width, height, scale_factor)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (x, y, width, height, scale_factor);
        Err("NATIVE_SCREEN_CAPTURE_UNSUPPORTED".to_string())
    }
}

#[cfg(all(feature = "napi", target_os = "windows"))]
fn capture_region_png_windows(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
) -> std::result::Result<Vec<u8>, String> {
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, SRCCOPY,
    };
    use windows_sys::Win32::Graphics::Gdi::{GetDC, ReleaseDC};

    let (left, top, pixel_width, pixel_height) =
        dip_region_to_pixel_rect(x, y, width, height, scale_factor);
    if pixel_width > 16_384 || pixel_height > 16_384 {
        return Err("SCREENSHOT_REGION_TOO_LARGE".to_string());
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
        biWidth: pixel_width as i32,
        biHeight: -(pixel_height as i32),
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        biSizeImage: pixel_width.saturating_mul(pixel_height).saturating_mul(4),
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
            pixel_width as i32,
            pixel_height as i32,
            screen_dc,
            left,
            top,
            SRCCOPY,
        )
    } != 0;

    let rgba = if copied {
        let byte_len = pixel_width as usize * pixel_height as usize * 4;
        let bgra = unsafe { std::slice::from_raw_parts(bitmap_bits.cast::<u8>(), byte_len) };
        let mut rgba = Vec::with_capacity(byte_len);
        for pixel in bgra.chunks_exact(4) {
            rgba.extend_from_slice(&[pixel[2], pixel[1], pixel[0], 255]);
        }
        Ok(rgba)
    } else {
        Err("SCREENSHOT_BITBLT_FAILED".to_string())
    };

    unsafe {
        SelectObject(memory_dc, previous);
        DeleteObject(bitmap as HGDIOBJ);
        DeleteDC(memory_dc);
        ReleaseDC(null_mut(), screen_dc);
    }

    let rgba = rgba?;
    let mut png = Vec::new();
    PngEncoder::new(&mut png)
        .write_image(&rgba, pixel_width, pixel_height, ExtendedColorType::Rgba8)
        .map_err(|error| format!("截图 PNG 编码失败: {}", error))?;
    Ok(png)
}

#[cfg(test)]
mod tests {
    use super::dip_region_to_pixel_rect;

    #[test]
    fn converts_dip_region_to_scaled_pixel_rect() {
        assert_eq!(
            dip_region_to_pixel_rect(600.0, 166.4, 1493.6, 803.2, 1.25),
            (750, 208, 1867, 1004)
        );
    }

    #[test]
    fn preserves_negative_virtual_desktop_coordinates() {
        assert_eq!(
            dip_region_to_pixel_rect(-320.0, -100.0, 160.0, 80.0, 1.5),
            (-480, -150, 240, 120)
        );
    }
}
