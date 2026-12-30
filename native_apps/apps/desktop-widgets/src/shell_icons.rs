//! Queries the Explorer desktop view and manages its global icon visibility.
#[cfg(windows)]
pub mod events;
use crate::placement::Point;
use std::path::PathBuf;

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct DesktopIcon {
    pub name: String,
    pub parsing_name: PathBuf,
    pub file: Option<PathBuf>,
    /// A copy of the desktop-relative ITEMIDLIST, valid outside this apartment.
    pub pidl: Option<std::sync::Arc<[u8]>>,
    pub position: Point,
    pub cell: crate::placement::Rect,
}

#[derive(Debug, PartialEq, Eq, Clone)]
pub struct DesktopLayout {
    pub icons: Vec<DesktopIcon>,
    pub origin: Point,
    pub size: i32,
    pub spacing: Point,
    pub font: String,
    pub font_size: i32,
    pub native_visible: bool,
}

#[cfg(windows)]
pub fn layout() -> Result<DesktopLayout, &'static str> {
    // Retain the indexed path for older Shell views without ordered enumeration.
    read_layout(true)
        .or_else(|| read_layout(false))
        .ok_or("无法完整读取 Explorer 桌面图标坐标，已保留 Windows 原生图标")
}

/// Explorer may enumerate a spatial order that differs from Item(index)
/// after a work-area change. Match physical origins and use a PIDL only
/// where more than one icon occupies the exact same slot.
#[cfg(any(windows, test))]
fn align_cells(
    icons: Vec<DesktopIcon>,
    cells: &[crate::placement::Rect],
    inset: Point,
    mut indexed_id: impl FnMut(usize) -> Option<std::sync::Arc<[u8]>>,
) -> Option<Vec<DesktopIcon>> {
    if icons.len() != cells.len() {
        return None;
    }
    let mut origins: std::collections::HashMap<_, Vec<_>> =
        std::collections::HashMap::with_capacity(icons.len());
    for icon in icons {
        origins
            .entry((
                icon.position.x.checked_add(inset.x)?,
                icon.position.y.checked_add(inset.y)?,
            ))
            .or_default()
            .push(icon);
    }
    let mut ordered = Vec::with_capacity(cells.len());
    for (index, &cell) in cells.iter().enumerate() {
        let same = origins.get_mut(&(cell.x, cell.y))?;
        let mut icon = if same.len() == 1 {
            same.pop()?
        } else {
            let key = indexed_id(index)?;
            let i = same
                .iter()
                .position(|item| item.pidl.as_ref() == Some(&key))?;
            same.swap_remove(i)
        };
        icon.position = Point {
            x: cell.x,
            y: cell.y,
        };
        icon.cell = cell;
        ordered.push(icon);
    }
    Some(ordered)
}

#[cfg(windows)]
#[allow(clippy::cmp_owned)]
fn read_layout(batched: bool) -> Option<DesktopLayout> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, ptr::null_mut};
    use windows::{
        core::{Interface, PWSTR},
        Win32::{
            Foundation::POINT,
            System::{Com::CoTaskMemFree, Variant::VARIANT},
            UI::{
                Accessibility::{AccessibleObjectFromWindow, IAccessible},
                Shell::{
                    Common::ITEMIDLIST, IEnumIDList, IFolderView2, IShellItem,
                    SHCreateItemWithParent, SHGetDesktopFolder, _SVGIO, FVM_ICON,
                    SIGDN_DESKTOPABSOLUTEPARSING, SIGDN_FILESYSPATH, SIGDN_NORMALDISPLAY,
                    SVGIO_ALLVIEW, SVGIO_FLAG_VIEWORDER,
                },
            },
        },
    };
    use windows_sys::Win32::{
        Graphics::Gdi::{ClientToScreen, LOGFONTW},
        UI::HiDpi::{GetDpiForWindow, SystemParametersInfoForDpi},
        UI::WindowsAndMessaging::{SystemParametersInfoW, OBJID_CLIENT, SPI_GETICONTITLELOGFONT},
    };

    unsafe fn name(value: PWSTR) -> Option<PathBuf> {
        let text = (!value.is_null()).then(|| OsString::from_wide(value.as_wide()));
        CoTaskMemFree(Some(value.0.cast()));
        text.map(PathBuf::from)
    }

    struct Pidl(*mut ITEMIDLIST);
    impl Drop for Pidl {
        fn drop(&mut self) {
            unsafe { CoTaskMemFree(Some(self.0.cast())) }
        }
    }

    impl Pidl {
        fn copy(&self) -> Option<std::sync::Arc<[u8]>> {
            if self.0.is_null() {
                return None;
            }
            unsafe {
                let len = windows::Win32::UI::Shell::ILGetSize(Some(self.0)) as usize;
                (2..=65536).contains(&len).then(|| {
                    std::sync::Arc::from(std::slice::from_raw_parts(self.0.cast::<u8>(), len))
                })
            }
        }
    }

    // The view owns ordering. Each PIDL is kept together with its display name,
    // parsing name, file identity and coordinates even if the view changes mid-read.
    unsafe fn ordered_ids(view: &IFolderView2, count: usize) -> Option<Vec<Pidl>> {
        let flags = _SVGIO(SVGIO_ALLVIEW.0 | SVGIO_FLAG_VIEWORDER.0);
        let iter: IEnumIDList = view.Items(flags).ok()?;
        let mut result = Vec::with_capacity(count);
        while result.len() < count {
            let mut batch = [null_mut(); 64];
            let take = (count - result.len()).min(batch.len());
            let mut fetched = 0;
            let status = iter.Next(&mut batch[..take], Some(&mut fetched));
            // Failed Next calls leave their output array undefined. S_FALSE
            // still transfers ownership of the reported partial batch.
            if status.is_err() {
                return None;
            }
            let before = result.len();
            result.extend(
                batch
                    .into_iter()
                    .take(fetched as usize)
                    .filter(|p| !p.is_null())
                    .map(Pidl),
            );
            if fetched as usize != take || result.len() - before != take {
                return None;
            }
        }
        Some(result)
    }

    fn read(batched: bool) -> Option<DesktopLayout> {
        unsafe {
            let list = crate::surface::desktop_list();
            let mut origin = windows_sys::Win32::Foundation::POINT::default();
            if list.is_null() || ClientToScreen(list, &mut origin) == 0 {
                return None;
            }
            let dpi = GetDpiForWindow(list).max(96);
            let view: IFolderView2 = desktop_view().ok()?.cast().ok()?;
            let mut mode = FVM_ICON;
            let mut size = 0;
            view.GetViewModeAndIconSize(&mut mode, &mut size).ok()?;
            let mut spacing = POINT::default();
            view.GetSpacing(&mut spacing).ok()?;
            let count = view.ItemCount(SVGIO_ALLVIEW).ok()?;
            if !(0..=8192).contains(&count) || size <= 0 || spacing.x <= 0 || spacing.y <= 0 {
                return None;
            }
            let mut icons = Vec::with_capacity(count as usize);
            let mut accessible = null_mut();
            let accessible = if AccessibleObjectFromWindow(
                windows::Win32::Foundation::HWND(list),
                OBJID_CLIENT as u32,
                &IAccessible::IID,
                &mut accessible,
            )
            .is_ok()
                && !accessible.is_null()
            {
                Some(IAccessible::from_raw(accessible))
            } else {
                None
            };
            let physical_size = desktop_physical_size(size, dpi);
            let mut identities = std::collections::HashSet::new();
            // A PIDL position is the image origin, MSAA describes the cell. Measure
            // the inset once. Two extra cross-process calls per item are expensive.
            let mut inset = None;
            let mut cells = Vec::with_capacity(if batched { count as usize } else { 0 });
            let mut ids = if batched && count > 0 {
                Some((
                    ordered_ids(&view, count as usize)?.into_iter(),
                    SHGetDesktopFolder().ok()?,
                ))
            } else {
                None
            };
            for index in 0..count {
                let (pidl, item) = if let Some((rows, desktop)) = &mut ids {
                    let pidl = rows.next()?;
                    let item: IShellItem = SHCreateItemWithParent(None, &*desktop, pidl.0).ok()?;
                    (pidl, item)
                } else {
                    let pidl = Pidl(view.Item(index).ok()?);
                    if pidl.0.is_null() {
                        return None;
                    }
                    (pidl, view.GetItem::<IShellItem>(index).ok()?)
                };
                let position = view.GetItemPosition(pidl.0).ok()?;
                let file = item
                    .GetDisplayName(SIGDN_FILESYSPATH)
                    .ok()
                    .and_then(|value| name(value));
                let parsing_name = if let Some(file) = &file {
                    file.clone()
                } else {
                    name(item.GetDisplayName(SIGDN_DESKTOPABSOLUTEPARSING).ok()?)?
                };
                let display = name(item.GetDisplayName(SIGDN_NORMALDISPLAY).ok()?)?;
                if parsing_name.as_os_str().is_empty() || !identities.insert(parsing_name.clone()) {
                    return None;
                }
                let image_x = origin.x + position.x;
                let image_y = origin.y + position.y;
                let mut extent = None;
                if batched {
                    let accessible = accessible.as_ref()?;
                    let (mut x, mut y, mut w, mut h) = (0, 0, 0, 0);
                    accessible
                        .accLocation(&mut x, &mut y, &mut w, &mut h, &VARIANT::from(index + 1))
                        .ok()?;
                    if w <= 0 || h <= 0 {
                        return None;
                    }
                    if index == 0 {
                        let first = Pidl(view.Item(0).ok()?);
                        if first.0.is_null() {
                            return None;
                        }
                        let pos = view.GetItemPosition(first.0).ok()?;
                        let dx = x - origin.x - pos.x;
                        let dy = y - origin.y - pos.y;
                        if dx.abs() >= spacing.x || dy.abs() >= spacing.y {
                            return None;
                        }
                        inset = Some((dx, dy));
                    }
                    cells.push(crate::placement::Rect {
                        x,
                        y,
                        w: w.min(spacing.x),
                        h: h.min(spacing.y).max(physical_size),
                    });
                } else if let Some(accessible) = accessible.as_ref() {
                    let child = VARIANT::from(index + 1);
                    let (mut x, mut y, mut w, mut h) = (0, 0, 0, 0);
                    if (inset.is_some()
                        || (index < 8
                            && accessible
                                .get_accName(&child)
                                .is_ok_and(|label| label.to_string() == display.to_string_lossy())))
                        && accessible
                            .accLocation(&mut x, &mut y, &mut w, &mut h, &child)
                            .is_ok()
                        && w > 0
                        && h > 0
                        && (image_x - x).abs() < spacing.x
                        && (image_y - y).abs() < spacing.y
                    {
                        let current = (x - image_x, y - image_y);
                        if inset.is_none_or(|(dx, dy): (i32, i32)| {
                            (current.0 - dx).abs() <= 1 && (current.1 - dy).abs() <= 1
                        }) {
                            inset.get_or_insert(current);
                            extent = Some((w.min(spacing.x), h.min(spacing.y)));
                        }
                    }
                }
                let (dx, dy) = if batched {
                    (0, 0)
                } else {
                    inset.unwrap_or((-((spacing.x - physical_size).max(0) / 2), 0))
                };
                let cell = crate::placement::Rect {
                    x: image_x + dx,
                    y: image_y + dy,
                    w: extent.map_or(spacing.x, |v| v.0),
                    h: extent
                        .map_or(spacing.y.saturating_sub(16), |v| v.1)
                        .max(physical_size),
                };
                icons.push(DesktopIcon {
                    name: display.to_string_lossy().into_owned(),
                    parsing_name,
                    file,
                    pidl: pidl.copy(),
                    position: Point {
                        x: cell.x,
                        y: cell.y,
                    },
                    cell,
                });
            }
            if batched && count > 0 {
                let (x, y) = inset?;
                icons = align_cells(icons, &cells, Point { x, y }, |i| {
                    Pidl(view.Item(i as i32).ok()?).copy()
                })?;
            }
            if list != crate::surface::desktop_list()
                || view.ItemCount(SVGIO_ALLVIEW).ok()? != count
            {
                return None;
            }
            let mut title_font = LOGFONTW::default();
            let font_bytes = std::mem::size_of::<LOGFONTW>() as u32;
            let font_ptr = (&mut title_font as *mut LOGFONTW).cast();
            let has_font =
                SystemParametersInfoForDpi(SPI_GETICONTITLELOGFONT, font_bytes, font_ptr, 0, dpi)
                    != 0
                    || SystemParametersInfoW(SPI_GETICONTITLELOGFONT, font_bytes, font_ptr, 0) != 0;
            let face = &title_font.lfFaceName;
            let font = String::from_utf16_lossy(
                &face[..face.iter().position(|&c| c == 0).unwrap_or(face.len())],
            );
            Some(DesktopLayout {
                icons,
                origin: Point {
                    x: origin.x,
                    y: origin.y,
                },
                size: physical_size,
                spacing: Point {
                    x: spacing.x,
                    y: spacing.y,
                },
                font: if has_font && !font.is_empty() {
                    font
                } else {
                    "Segoe UI".into()
                },
                font_size: if has_font {
                    title_font.lfHeight.abs().clamp(10, 48)
                } else {
                    15
                },
                native_visible: view.GetCurrentFolderFlags().ok()?
                    & windows::Win32::UI::Shell::FWF_NOICONS.0 as u32
                    == 0,
            })
        }
    }
    read(batched)
}

#[cfg(windows)]
fn desktop_physical_size(size: i32, dpi: u32) -> i32 {
    // Explorer reports 48 for Medium on the 120-DPI desktop. Its icon
    // occupies 60 physical pixels, while view spacing is already physical.
    ((size * dpi as i32 + 48) / 96).clamp(16, 256)
}

#[cfg(windows)]
#[test]
fn desktop_icon_size_uses_the_explorer_view_dpi() {
    assert_eq!(desktop_physical_size(48, 96), 48);
    assert_eq!(desktop_physical_size(48, 120), 60);
    assert_eq!(desktop_physical_size(48, 144), 72);
}

#[cfg(not(windows))]
pub fn layout() -> Result<DesktopLayout, &'static str> {
    Err("当前平台不支持接管 Windows 桌面")
}
#[cfg(windows)]
fn desktop_view() -> windows::core::Result<windows::Win32::UI::Shell::IShellView> {
    use windows::{
        core::Interface,
        Win32::{
            System::{
                Com::{CoCreateInstance, IServiceProvider, CLSCTX_LOCAL_SERVER},
                Variant::VARIANT,
            },
            UI::Shell::{
                IShellBrowser, IShellWindows, SID_STopLevelBrowser, ShellWindows, CSIDL_DESKTOP,
                SWC_DESKTOP, SWFO_NEEDDISPATCH,
            },
        },
    };
    // The desktop view is queried for each operation. Explorer can restart at any time.
    unsafe {
        let shell: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER)?;
        let mut hwnd = 0;
        let dispatch = shell.FindWindowSW(
            &VARIANT::from(CSIDL_DESKTOP as i32),
            &VARIANT::default(),
            SWC_DESKTOP,
            &mut hwnd,
            SWFO_NEEDDISPATCH,
        )?;
        let provider: IServiceProvider = dispatch.cast()?;
        let browser: IShellBrowser = provider.QueryService(&SID_STopLevelBrowser)?;
        browser.QueryActiveShellView()
    }
}

#[cfg(windows)]
fn desktop_icons(set_visible: Option<bool>) -> windows::core::Result<bool> {
    use windows::{
        core::Interface,
        Win32::UI::Shell::{IFolderView2, FWF_NOICONS},
    };
    unsafe {
        let view: IFolderView2 = desktop_view()?.cast()?;
        let mask = FWF_NOICONS.0 as u32;
        if let Some(visible) = set_visible {
            view.SetCurrentFolderFlags(mask, if visible { 0 } else { mask })?;
        }
        Ok(view.GetCurrentFolderFlags()? & mask == 0)
    }
}

pub fn visibility(desired: Option<bool>) -> Result<bool, &'static str> {
    #[cfg(windows)]
    if let Ok(current) = desktop_icons(desired) {
        if desired.is_some_and(|wanted| wanted != current) {
            return Err("Windows 未接受图标设置，请在桌面右键菜单的“查看”中调整");
        }
        return Ok(current);
    }
    #[cfg(not(windows))]
    let _ = desired;
    Err("无法访问资源管理器的桌面视图，请稍后重试")
}

#[test]
fn shuffled_and_overlapping_icons_keep_their_own_accessible_cell() {
    use crate::placement::Rect;
    let icon = |x, id: u8| DesktopIcon {
        name: "same label".into(),
        parsing_name: format!("object-{id}").into(),
        file: None,
        pidl: Some(std::sync::Arc::from([id, 0])),
        position: Point { x, y: -101 },
        cell: Rect::default(),
    };
    let items = vec![icon(120, 3), icon(10, 1), icon(120, 2)];
    let rect = |x, h| Rect {
        x,
        y: -98,
        w: 92,
        h,
    };
    let cells = [rect(104, 87), rect(-6, 110), rect(104, 90)];
    let inset = Point { x: -16, y: 3 };
    let mut calls = 0;
    let result = align_cells(items.clone(), &cells, inset, |i| {
        calls += 1;
        assert_eq!(i, 0);
        Some(std::sync::Arc::from([2, 0]))
    })
    .unwrap();
    assert_eq!(calls, 1);
    for (i, id) in [2, 1, 3].into_iter().enumerate() {
        assert_eq!(result[i].pidl.as_ref().unwrap()[0], id);
        assert_eq!(result[i].cell, cells[i]);
    }
    assert!(align_cells(items.clone(), &cells, inset, |_| None).is_none());
    assert!(align_cells(items, &cells, Point::default(), |_| None).is_none());
}

#[cfg(windows)]
#[test]
#[ignore = "read-only comparison of two Explorer snapshots; requires a stable desktop"]
fn ordered_shell_ids_match_indexed_identity_and_geometry() {
    use std::time::Instant;
    unsafe {
        windows_sys::Win32::UI::HiDpi::SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _com = crate::platform::Apartment::start();
    for i in 0..4 {
        let capture = |batch| {
            let start = Instant::now();
            let layout = read_layout(batch).expect("complete desktop enumeration");
            (layout, start.elapsed().as_micros())
        };
        let (first, t1) = capture(i % 2 == 0);
        let (second, t2) = capture(i % 2 != 0);
        assert_eq!(first.icons.len(), second.icons.len());
        for (index, (a, b)) in first.icons.iter().zip(&second.icons).enumerate() {
            assert!(
                a.name == b.name && a.parsing_name == b.parsing_name && a.file == b.file,
                "identity mismatch at index {index}"
            );
            assert_eq!(a.cell, b.cell, "cell mismatch at index {index}");
            assert_eq!(a.position, b.position);
            assert!(a.pidl.is_some() && b.pidl.is_some());
        }
        let (batched, indexed) = if i % 2 == 0 { (t1, t2) } else { (t2, t1) };
        println!(
            "IDENTITY items={} batch_us={batched} indexed_us={indexed}",
            first.icons.len()
        );
    }
}

#[cfg(windows)]
#[test]
#[ignore = "requires an interactive Explorer session; read-only"]
fn desktop_layout_reads_shell_items_by_identity() {
    unsafe {
        use windows_sys::Win32::UI::HiDpi::SetThreadDpiAwarenessContext;
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _com = crate::platform::Apartment::start();
    let layout = layout().unwrap();
    println!(
        "items={} icon={} spacing={:?}",
        layout.icons.len(),
        layout.size,
        layout.spacing
    );
    assert!(layout
        .icons
        .iter()
        .all(|item| !item.name.is_empty() && !item.parsing_name.as_os_str().is_empty()));
}

#[cfg(windows)]
#[test]
#[ignore = "requires an interactive Explorer session; read-only"]
fn native_desktop_coordinates_agree_with_accessibility() {
    use windows::{
        core::Interface,
        Win32::{
            Foundation::HWND,
            System::Variant::VARIANT,
            UI::Accessibility::{AccessibleObjectFromWindow, IAccessible},
        },
    };
    unsafe {
        use windows_sys::Win32::UI::{
            HiDpi::SetThreadDpiAwarenessContext, WindowsAndMessaging::OBJID_CLIENT,
        };
        SetThreadDpiAwarenessContext(-4isize as _);
        let _com = crate::platform::Apartment::start();
        let list = crate::surface::desktop_list();
        let data = layout().unwrap();
        let mut accessible = std::ptr::null_mut();
        AccessibleObjectFromWindow(
            HWND(list),
            OBJID_CLIENT as u32,
            &IAccessible::IID,
            &mut accessible,
        )
        .unwrap();
        let accessible = IAccessible::from_raw(accessible);
        let mut compared = 0;
        for (index, item) in data.icons.iter().enumerate() {
            let child = VARIANT::from(index as i32 + 1);
            if !accessible.get_accName(&child).is_ok_and(|label| {
                #[allow(clippy::cmp_owned)]
                let value = label.to_string();
                value == item.name
            }) {
                continue;
            }
            let (mut x, mut y, mut w, mut h) = (0, 0, 0, 0);
            if accessible
                .accLocation(&mut x, &mut y, &mut w, &mut h, &child)
                .is_ok()
                && w > 0
                && h > 0
            {
                if compared < 8 {
                    println!("position {:?} msaa ({x},{y},{w},{h})", item.position);
                }
                assert!(
                    (x - item.position.x).abs() <= 1
                        && (y - item.position.y).abs() <= 1
                        && (w - item.cell.w).abs() <= 1
                        && item.cell.h == h.min(data.spacing.y).max(data.size),
                    "physical cell {:?} diverged from MSAA ({x},{y})",
                    item.position
                );
                compared += 1;
            }
        }
        println!("compared {compared} accessible icons");
        assert!(
            data.icons.is_empty() || compared > 0,
            "wrong desktop list or stale Explorer generation"
        );
    }
}

#[cfg(windows)]
#[test]
#[ignore = "requires an interactive Explorer session; read-only"]
fn reads_explorer_preference_without_changing_it() {
    let _com = crate::platform::Apartment::start();
    let first = visibility(None).unwrap();
    assert_eq!(visibility(None).unwrap(), first);
}

#[cfg(windows)]
#[test]
#[ignore = "temporarily hides and restores icons on the interactive Explorer desktop"]
fn native_icons_can_be_hidden_and_restored() {
    let _com = crate::platform::Apartment::start();
    struct Restore(bool);
    impl Drop for Restore {
        fn drop(&mut self) {
            let _ = visibility(Some(self.0));
        }
    }
    let original = Restore(visibility(None).unwrap());
    assert!(!visibility(Some(false)).unwrap());
    assert!(!visibility(None).unwrap());
    assert_eq!(visibility(Some(original.0)).unwrap(), original.0);
}
