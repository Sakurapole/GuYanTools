use slint::{
    platform::software_renderer::{
        PremultipliedRgbaColor, RepaintBufferType, SoftwareRenderer, TargetPixel,
    },
    PhysicalSize,
};
use std::ptr::{null, null_mut};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT, SIZE},
    Graphics::Gdi::*,
    UI::WindowsAndMessaging::{
        UpdateLayeredWindow, UpdateLayeredWindowIndirect, ULW_ALPHA, ULW_EX_NORESIZE,
        UPDATELAYEREDWINDOWINFO,
    },
};

// Windows DIBs store premultiplied BGRA. Blend straight into the selected
// bitmap, avoiding a second framebuffer and a channel-swap pass per frame.
#[repr(transparent)]
#[derive(Clone, Copy, Default)]
struct Bgra(PremultipliedRgbaColor);

impl TargetPixel for Bgra {
    fn blend(&mut self, mut color: PremultipliedRgbaColor) {
        std::mem::swap(&mut color.red, &mut color.blue);
        self.0.blend(color);
    }

    fn from_rgb(r: u8, g: u8, b: u8) -> Self {
        Self(PremultipliedRgbaColor::from_rgb(b, g, r))
    }

    fn background() -> Self {
        Self::default()
    }
}

pub(super) struct Bitmap {
    pub size: PhysicalSize,
    dc: HDC,
    bitmap: HBITMAP,
    old: HGDIOBJ,
    pixels: *mut Bgra,
    presented: bool,
}

impl Bitmap {
    pub fn new(size: PhysicalSize) -> Option<Self> {
        let header = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: size.width as i32,
            biHeight: -(size.height as i32),
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..Default::default()
        };
        let info = BITMAPINFO {
            bmiHeader: header,
            ..Default::default()
        };
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return None;
            }
            let mut bits = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            if bitmap.is_null() || bits.is_null() {
                if !bitmap.is_null() {
                    DeleteObject(bitmap);
                }
                DeleteDC(dc);
                return None;
            }
            let old = SelectObject(dc, bitmap);
            if old.is_null() {
                DeleteObject(bitmap);
                DeleteDC(dc);
                return None;
            }
            Some(Self {
                size,
                dc,
                bitmap,
                old,
                pixels: bits.cast(),
                presented: false,
            })
        }
    }

    #[cfg(test)]
    pub fn alpha_samples(&self) -> (u8, u8) {
        let middle = ((self.size.height / 2) * self.size.width + self.size.width / 2) as usize;
        unsafe { ((*self.pixels).0.alpha, (*self.pixels.add(middle)).0.alpha) }
    }

    #[cfg(test)]
    pub fn opaque_color_at(&self, x: i32, y: i32) -> Option<u32> {
        let (x, y) = (x as usize, y as usize);
        let (w, h) = (self.size.width as usize, self.size.height as usize);
        if x >= w || y >= h {
            return None;
        }
        let px = unsafe { (*self.pixels.add(y * w + x)).0 };
        (px.alpha == 255).then(|| u32::from_le_bytes([px.blue, px.green, px.red, 0]))
    }

    pub fn draw(&mut self, hwnd: HWND, renderer: &SoftwareRenderer, reuse: bool) -> bool {
        let width = self.size.width as usize;
        let height = self.size.height as usize;
        let dimensions = SIZE {
            cx: width as i32,
            cy: height as i32,
        };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        // Top-down 32-bit DIBs have no padding. The mapping remains owned
        // by this bitmap for the duration of the synchronous render.
        let partial = reuse && self.presented;
        renderer.set_repaint_buffer_type(if partial {
            RepaintBufferType::ReusedBuffer
        } else {
            RepaintBufferType::NewBuffer
        });
        unsafe {
            let dst = std::slice::from_raw_parts_mut(self.pixels, width * height);
            let dirty = renderer.render(dst, width);
            if partial {
                let size = dirty.bounding_box_size();
                if size.width == 0 || size.height == 0 {
                    return true;
                }
                let origin = dirty.bounding_box_origin();
                let area = RECT {
                    left: origin.x,
                    top: origin.y,
                    right: origin.x + size.width as i32,
                    bottom: origin.y + size.height as i32,
                };
                if UpdateLayeredWindowIndirect(
                    hwnd,
                    &UPDATELAYEREDWINDOWINFO {
                        cbSize: std::mem::size_of::<UPDATELAYEREDWINDOWINFO>() as u32,
                        psize: &dimensions,
                        hdcSrc: self.dc,
                        pptSrc: &POINT::default(),
                        pblend: &blend,
                        dwFlags: ULW_ALPHA | ULW_EX_NORESIZE,
                        prcDirty: &area,
                        ..Default::default()
                    },
                ) != 0
                {
                    return true;
                }
            }
            self.presented = UpdateLayeredWindow(
                hwnd,
                null_mut(),
                null(),
                &dimensions,
                self.dc,
                &POINT::default(),
                0,
                &blend,
                ULW_ALPHA,
            ) != 0;
            self.presented
        }
    }
}

impl Drop for Bitmap {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.old);
            DeleteObject(self.bitmap);
            DeleteDC(self.dc);
        }
    }
}
