use super::Bitmap;
use crate::{placement::Point, FileDragWindow, FileTile};
use slint::{
    platform::{
        software_renderer::{MinimalSoftwareWindow, RepaintBufferType},
        WindowEvent,
    },
    ComponentHandle, PhysicalSize,
};
use std::{
    ptr::{null, null_mut},
    rc::Rc,
};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::HWND, System::LibraryLoader::GetModuleHandleW, UI::WindowsAndMessaging::*,
    },
};

pub struct DragPreview {
    hwnd: HWND,
    window: Rc<MinimalSoftwareWindow>,
    ui: FileDragWindow,
    bitmap: Bitmap,
}

impl DragPreview {
    pub fn new(entry: FileTile, point: Point, scale: f32, count: usize) -> Option<Self> {
        Self::create(entry, "", point, scale, count)
    }

    pub fn tab(title: &str, point: Point, scale: f32) -> Option<Self> {
        Self::create(FileTile::default(), title, point, scale, 0)
    }

    fn create(
        entry: FileTile,
        title: &str,
        point: Point,
        scale: f32,
        count: usize,
    ) -> Option<Self> {
        let window = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
        let ui = FileDragWindow::new_with_existing_window(&window).ok()?;
        window.dispatch_event(WindowEvent::ScaleFactorChanged {
            scale_factor: scale,
        });
        let (width, height) = if title.is_empty() {
            (42., 42.)
        } else {
            (148., 32.)
        };
        let size = PhysicalSize::new(
            (width * scale).round().max(1.) as u32,
            (height * scale).round().max(1.) as u32,
        );
        window.set_size(size);
        ui.set_entry(entry);
        ui.set_count(count.min(100) as i32);
        ui.set_tab_label(title.into());
        ui.show().ok()?;
        let bitmap = Bitmap::new(size)?;
        // Layered windows with WS_EX_TRANSPARENT are absent from pointer hit
        // testing, including when painted over a drop target on another monitor.
        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_LAYERED
                    | WS_EX_TRANSPARENT
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOOLWINDOW
                    | WS_EX_TOPMOST,
                w!("STATIC"),
                w!(""),
                WS_POPUP,
                point.x,
                point.y,
                size.width as i32,
                size.height as i32,
                null_mut(),
                null_mut(),
                GetModuleHandleW(null()),
                null(),
            )
        };
        if hwnd.is_null() {
            return None;
        }
        let mut preview = Self {
            hwnd,
            window,
            ui,
            bitmap,
        };
        preview.follow(point);
        let mut drawn = false;
        preview
            .window
            .draw_if_needed(|renderer| drawn = preview.bitmap.draw(hwnd, renderer, false));
        if !drawn {
            return None;
        }
        unsafe { ShowWindow(hwnd, SW_SHOWNOACTIVATE) };
        Some(preview)
    }

    pub fn follow(&self, point: Point) {
        let scale = self.window.scale_factor();
        unsafe {
            SetWindowPos(
                self.hwnd,
                HWND_TOPMOST,
                point.x + (9. * scale).round() as i32,
                point.y - (8. * scale).round() as i32,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOOWNERZORDER,
            );
        }
    }
}

impl Drop for DragPreview {
    fn drop(&mut self) {
        let _ = self.ui.hide();
        unsafe { DestroyWindow(self.hwnd) };
    }
}

#[test]
#[ignore = "requires an interactive desktop for the native drag preview"]
fn drag_image_follows_in_screen_coordinates_without_taking_pointer_input() {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    i_slint_backend_testing::init_no_event_loop();
    let image = slint::Image::from_rgba8(slint::SharedPixelBuffer::clone_from_slice(
        &[24, 167, 228, 255].repeat(32 * 32),
        32,
        32,
    ));
    let first = Point { x: 120, y: 200 };
    let preview = DragPreview::new(
        FileTile {
            icon: image,
            has_icon: true,
            ..Default::default()
        },
        first,
        1.25,
        4,
    )
    .unwrap();
    let hwnd = preview.hwnd;
    assert_eq!(preview.ui.get_count(), 4);
    assert!(preview.bitmap.alpha_samples().1 > 0);
    for point in [first, Point { x: 220, y: 230 }, Point { x: 320, y: 375 }] {
        preview.follow(point);
        let mut rect = RECT::default();
        unsafe {
            assert_ne!(GetWindowRect(hwnd, &mut rect), 0);
            assert_eq!((rect.left, rect.top), (point.x + 11, point.y - 10));
            assert_ne!(
                WindowFromPoint(POINT {
                    x: rect.left + 20,
                    y: rect.top + 20
                }),
                hwnd
            );
        }
    }
    drop(preview);
    assert_eq!(unsafe { IsWindow(hwnd) }, 0);
}
