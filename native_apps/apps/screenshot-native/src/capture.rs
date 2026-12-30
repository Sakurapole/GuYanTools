use crate::pixels::Background;
use guyantools_native_screenshot_contract::Display;

pub(crate) struct CapturedFrame {
    pub background: Background,
    pub owner: FrameOwner,
}

#[cfg(windows)]
pub(crate) struct FrameOwner(Option<std::os::windows::io::OwnedHandle>);

#[cfg(not(windows))]
pub(crate) struct FrameOwner;

#[cfg(test)]
impl CapturedFrame {
    pub(crate) fn synthetic(background: Background) -> Self {
        Self {
            background,
            owner: FrameOwner::synthetic(),
        }
    }
}

#[cfg(all(test, windows))]
impl FrameOwner {
    fn synthetic() -> Self {
        Self(None)
    }
}

#[cfg(all(test, not(windows)))]
impl FrameOwner {
    fn synthetic() -> Self {
        Self
    }
}

pub(crate) fn capture(display: &Display, session_id: &str) -> Result<CapturedFrame, String> {
    #[cfg(windows)]
    {
        capture_windows(display, session_id)
    }
    #[cfg(not(windows))]
    {
        let _ = (display, session_id);
        Err("NATIVE_SCREEN_CAPTURE_UNSUPPORTED".into())
    }
}

#[cfg(windows)]
fn capture_windows(display: &Display, session_id: &str) -> Result<CapturedFrame, String> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle};
    use windows_sys::Win32::Foundation::{GetLastError, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Graphics::Gdi::SRCCOPY;
    use windows_sys::Win32::System::Memory::{CreateFileMappingW, PAGE_READWRITE};

    let bounds = display.physical_bounds;
    if !bounds.is_valid()
        || session_id.len() != 36
        || !session_id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
        || bounds.x.fract() != 0.0
        || bounds.y.fract() != 0.0
        || bounds.width.fract() != 0.0
        || bounds.height.fract() != 0.0
        || bounds.x < i32::MIN as f64
        || bounds.x > i32::MAX as f64
        || bounds.y < i32::MIN as f64
        || bounds.y > i32::MAX as f64
        || !(1.0..=16_384.0).contains(&bounds.width)
        || !(1.0..=16_384.0).contains(&bounds.height)
    {
        return Err("SCREENSHOT_BOUNDS_INVALID".into());
    }
    let width = bounds.width as u32;
    let height = bounds.height as u32;
    let byte_size = width as usize * height as usize * 4;
    let mapping_name = format!(r"Local\GuYanTools.Screenshot.{session_id}");
    let mapping_name_wide: Vec<_> = mapping_name.encode_utf16().chain([0]).collect();
    let raw_mapping = unsafe {
        CreateFileMappingW(
            INVALID_HANDLE_VALUE,
            std::ptr::null(),
            PAGE_READWRITE,
            (byte_size >> 32) as u32,
            byte_size as u32,
            mapping_name_wide.as_ptr(),
        )
    };
    let mapping_error = unsafe { GetLastError() };
    if raw_mapping.is_null() {
        return Err(format!("SCREENSHOT_MAPPING_CREATE_FAILED: {mapping_error}"));
    }
    if mapping_error == windows_sys::Win32::Foundation::ERROR_ALREADY_EXISTS {
        unsafe { windows_sys::Win32::Foundation::CloseHandle(raw_mapping) };
        return Err("SCREENSHOT_MAPPING_COLLISION".into());
    }
    let owner = FrameOwner(Some(unsafe {
        std::os::windows::io::OwnedHandle::from_raw_handle(raw_mapping)
    }));
    let mapping_handle = owner.0.as_ref().ok_or("SCREENSHOT_MAPPING_OWNER_INVALID")?;
    blit(
        bounds.x as i32, bounds.y as i32, width, height,
        mapping_handle.as_raw_handle(), SRCCOPY, |_| (),
    )?;

    let background = Background {
        display_id: display.id,
        logical_bounds: display.logical_bounds,
        origin_x: bounds.x as i32,
        origin_y: bounds.y as i32,
        width,
        height,
        stride: width * 4,
        byte_size,
        pixel_format: "bgra8".into(),
        mapping_name,
    };
    background.validate()?;
    Ok(CapturedFrame { background, owner })
}

#[cfg(windows)]
pub(crate) fn popup_backdrop(x: i32, y: i32, width: u32, height: u32) -> Result<crate::pixels::Pixels, String> {
    use windows_sys::Win32::Graphics::Gdi::{CAPTUREBLT, SRCCOPY};
    blit(x, y, width, height, std::ptr::null_mut(), SRCCOPY | CAPTUREBLT, |bytes| {
        crate::pixels::to_rgba(bytes, width, height)
    })
}

#[cfg(windows)]
fn blit<T>(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    section: windows_sys::Win32::Foundation::HANDLE,
    raster_op: u32,
    read: impl FnOnce(&[u8]) -> T,
) -> Result<T, String> {
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDC,
        ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
        HDC, HGDIOBJ,
    };
    let byte_size = width as usize * height as usize * 4;
    let screen_dc: HDC = unsafe { GetDC(std::ptr::null_mut()) };
    if screen_dc.is_null() {
        return Err("SCREENSHOT_GET_DC_FAILED".into());
    }
    let memory_dc = unsafe { CreateCompatibleDC(screen_dc) };
    if memory_dc.is_null() {
        unsafe { ReleaseDC(std::ptr::null_mut(), screen_dc) };
        return Err("SCREENSHOT_CREATE_MEMORY_DC_FAILED".into());
    }

    let mut info = BITMAPINFO::default();
    info.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: width as i32,
        biHeight: -(height as i32),
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB,
        biSizeImage: byte_size as u32,
        ..Default::default()
    };
    let mut bitmap_bits = std::ptr::null_mut();
    let bitmap: HBITMAP = unsafe {
        CreateDIBSection(
            screen_dc,
            &info,
            DIB_RGB_COLORS,
            &mut bitmap_bits,
            section,
            0,
        )
    };
    if bitmap.is_null() || bitmap_bits.is_null() {
        unsafe {
            if !bitmap.is_null() { DeleteObject(bitmap); }
            DeleteDC(memory_dc);
            ReleaseDC(std::ptr::null_mut(), screen_dc);
        }
        return Err("SCREENSHOT_CREATE_DIB_FAILED".into());
    }

    let previous: HGDIOBJ = unsafe { SelectObject(memory_dc, bitmap as HGDIOBJ) };
    let copied = !previous.is_null()
        && unsafe {
            BitBlt(
                memory_dc,
                0,
                0,
                width as i32,
                height as i32,
                screen_dc,
                x,
                y,
                raster_op,
            )
        } != 0
        && unsafe { GdiFlush() } != 0;
    // The DIB memory stays valid until DeleteObject. Do not let a pixel slice escape it.
    let result = copied.then(|| {
        let bytes = unsafe { std::slice::from_raw_parts(bitmap_bits.cast::<u8>(), byte_size) };
        read(bytes)
    });
    unsafe {
        if !previous.is_null() {
            SelectObject(memory_dc, previous);
        }
        DeleteObject(bitmap as HGDIOBJ);
        DeleteDC(memory_dc);
        ReleaseDC(std::ptr::null_mut(), screen_dc);
    }
    result.ok_or_else(|| "SCREENSHOT_BITBLT_FAILED".into())
}
