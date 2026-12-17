use guyantools_native_ui_contract::gallery::Gallery;
use guyantools_native_ui_kit_slint::{
    dispatch_gallery, dispatch_value, render_gallery, GalleryWindow,
};
use slint::{ComponentHandle, PlatformError, Timer, TimerMode};
use std::{cell::RefCell, rc::Rc, time::Duration};

fn render(window: &GalleryWindow, gallery: &Gallery) {
    window.set_generated(gallery.generated());
    render_gallery(
        window,
        gallery.component(),
        gallery.props(),
        gallery.is_dark(),
    );
}

fn main() -> Result<(), PlatformError> {
    let window = GalleryWindow::new()?;
    #[cfg(windows)]
    window
        .global::<guyantools_native_ui_kit_slint::UiTheme>()
        .set_native_color_tools(true);
    let shared = Rc::new(RefCell::new(Gallery::new()));
    render(&window, &shared.borrow());
    let weak = window.as_weak();
    let state = shared.clone();
    window.on_dispatch(move |action, text| {
        let Some(window) = weak.upgrade() else { return };
        let mut gallery = state.borrow_mut();
        #[cfg(windows)]
        if gallery.component() == "color-picker"
            && matches!(action.as_str(), "choose-color" | "sample-color")
        {
            let props = gallery.props().clone();
            if props["disabled"] == true {
                return;
            }
            drop(gallery);
            let picked = if action == "choose-color" {
                choose_color(window.get_view().tint)
            } else {
                sample_color()
            };
            let mut gallery = state.borrow_mut();
            if let Some(rgb) = picked
                .filter(|_| gallery.component() == "color-picker" && gallery.props() == &props)
            {
                let value = format!(
                    "#{:02x}{:02x}{:02x}",
                    rgb & 255,
                    (rgb >> 8) & 255,
                    (rgb >> 16) & 255
                );
                dispatch_gallery(&window, &mut gallery, "change", serde_json::json!(value));
            }
            return;
        }
        let value = dispatch_value(gallery.component(), gallery.props(), &action, &text);
        dispatch_gallery(&window, &mut gallery, &action, value);
        #[cfg(windows)]
        if action == "activate"
            && gallery.component() == "file-input"
            && gallery.props()["disabled"] != true
        {
            let props = gallery.props().clone();
            drop(gallery);
            let paths = choose_files(&props);
            gallery = state.borrow_mut();
            if gallery.component() == "file-input" && gallery.props() == &props && !paths.is_empty()
            {
                dispatch_gallery(&window, &mut gallery, "change", serde_json::json!(paths));
            }
        }
    });
    let poll = Timer::default();
    let weak = window.as_weak();
    poll.start(TimerMode::Repeated, Duration::from_millis(16), move || {
        let Some(window) = weak.upgrade() else { return };
        let mut gallery = shared.borrow_mut();
        if gallery.poll() {
            render(&window, &gallery);
        }
        if gallery.closed() {
            let _ = slint::quit_event_loop();
        }
    });
    window.run()
}

#[cfg(windows)]
fn choose_files(props: &serde_json::Value) -> Vec<String> {
    use windows_sys::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_ALLOWMULTISELECT, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR,
        OFN_PATHMUSTEXIST, OPENFILENAMEW,
    };
    let extensions = props["accept"]
        .as_str()
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter_map(|s| s.strip_prefix('.'))
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .map(|s| format!("*.{s}"))
        .collect::<Vec<_>>()
        .join(";");
    let filter: Vec<u16> = if extensions.is_empty() {
        "All files\0*.*\0\0".to_string()
    } else {
        format!("{extensions}\0{extensions}\0All files\0*.*\0\0")
    }
    .encode_utf16()
    .collect();
    let mut names = vec![0u16; 65536];
    let mut options = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        lpstrFilter: filter.as_ptr(),
        lpstrFile: names.as_mut_ptr(),
        nMaxFile: names.len() as u32,
        Flags: OFN_EXPLORER | OFN_NOCHANGEDIR | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST,
        ..Default::default()
    };
    if props["multiple"] == true {
        options.Flags |= OFN_ALLOWMULTISELECT;
    }
    // Both UTF-16 buffers remain live for this synchronous native dialog.
    if unsafe { GetOpenFileNameW(&mut options) } == 0 {
        return vec![];
    }
    let mut parts = names
        .split(|c| *c == 0)
        .take_while(|s| !s.is_empty())
        .map(String::from_utf16_lossy);
    let Some(first) = parts.next() else {
        return vec![];
    };
    let files: Vec<_> = parts
        .map(|name| {
            std::path::Path::new(&first)
                .join(name)
                .to_string_lossy()
                .into_owned()
        })
        .collect();
    if files.is_empty() {
        vec![first]
    } else {
        files
    }
}

#[cfg(windows)]
fn choose_color(initial: slint::Color) -> Option<u32> {
    use windows_sys::Win32::UI::Controls::Dialogs::{
        ChooseColorW, CC_FULLOPEN, CC_RGBINIT, CHOOSECOLORW,
    };
    let mut custom = [0xffffffu32; 16];
    let mut options = CHOOSECOLORW {
        lStructSize: std::mem::size_of::<CHOOSECOLORW>() as u32,
        rgbResult: u32::from_le_bytes([initial.red(), initial.green(), initial.blue(), 0]),
        lpCustColors: custom.as_mut_ptr(),
        Flags: CC_FULLOPEN | CC_RGBINIT,
        ..Default::default()
    };
    // The common dialog borrows the 16 custom colors until it returns.
    (unsafe { ChooseColorW(&mut options) } != 0).then_some(options.rgbResult)
}

#[cfg(windows)]
fn sample_color() -> Option<u32> {
    use windows_sys::Win32::{
        Foundation::POINT,
        Graphics::Gdi::{GetDC, GetPixel, ReleaseDC},
        UI::WindowsAndMessaging::GetCursorPos,
    };
    let mut point = POINT::default();
    let desktop = std::ptr::null_mut();
    // Only sample on an explicit eyedropper release. Release the screen DC on the same thread.
    unsafe {
        if GetCursorPos(&mut point) == 0 {
            return None;
        }
        let dc = GetDC(desktop);
        if dc.is_null() {
            return None;
        }
        let rgb = GetPixel(dc, point.x, point.y);
        ReleaseDC(desktop, dc);
        (rgb != u32::MAX).then_some(rgb)
    }
}
