//! A Shell index identifies the underlying artwork, including application
//! shortcuts. COM image lists stay on the worker apartment that acquired them.
use super::*;
use image::{imageops, RgbaImage};
use std::collections::HashMap;
use windows::{core::PCWSTR, Win32::UI::Shell::SHParseDisplayName};

#[derive(Default)]
pub struct IconSource {
    desktop: Option<windows::Win32::UI::Shell::IShellIcon>,
    lists: HashMap<u32, (IImageList, i32)>,
    pixels: HashMap<(i32, bool, i32), RgbaImage>,
    link_overlay: Option<i32>,
    arrows: HashMap<i32, RgbaImage>,
}

fn shell_index(path: &Path) -> Option<i32> {
    let wide = wide(path);
    let mut info = SHFILEINFOW::default();
    let len = size_of::<SHFILEINFOW>() as u32;
    // SHGFI_ICON | SHGFI_ADDOVERLAYS asks every registered overlay handler
    // to inspect every file and returns a redundant small HICON. Avoid both.
    let status = unsafe {
        if path.is_absolute() {
            SHGetFileInfoW(wide.as_ptr(), 0, &mut info, len, SHGFI_SYSICONINDEX)
        } else {
            let mut pidl = null_mut();
            SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None).ok()?;
            let status = SHGetFileInfoW(
                pidl.cast(),
                0,
                &mut info,
                len,
                SHGFI_SYSICONINDEX | SHGFI_PIDL,
            );
            CoTaskMemFree(pidl.cast());
            status
        }
    };
    (status != 0 && info.iIcon >= 0).then_some(info.iIcon)
}

fn local_file(path: &Path) -> bool {
    use windows_sys::Win32::{
        Storage::FileSystem::GetDriveTypeW, System::WindowsProgramming::DRIVE_FIXED,
    };
    let Some(std::path::Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    let std::path::Prefix::Disk(letter) = prefix.kind() else {
        return false;
    };
    path.is_absolute()
        && unsafe { GetDriveTypeW([letter as u16, 58, 92, 0].as_ptr()) == DRIVE_FIXED }
}

/// Only read a local shortcut's icon resource. Never resolve, launch, or
/// update the target. Delegating other Shell object types preserves their icons.
pub(crate) fn resource_location(path: &Path) -> Option<(PathBuf, i32)> {
    use windows::{
        core::Interface,
        Win32::{
            System::Com::{CoCreateInstance, IPersistFile, CLSCTX_INPROC_SERVER, STGM_READ},
            UI::Shell::{IShellLinkW, ShellLink, SLGP_RAWPATH},
        },
    };
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    if !matches!(extension.as_str(), "lnk" | "exe" | "ico") || !local_file(path) {
        return None;
    }
    let mut index = 0;
    let mut target = path.to_path_buf();
    if extension == "lnk" {
        let mut buffer = vec![0u16; 32768];
        unsafe {
            let link: IShellLinkW =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
            link.cast::<IPersistFile>()
                .ok()?
                .Load(PCWSTR(wide(path).as_ptr()), STGM_READ)
                .ok()?;
            if link.GetIconLocation(&mut buffer, &mut index).is_err() || buffer[0] == 0 {
                index = 0;
                link.GetPath(&mut buffer, null_mut(), SLGP_RAWPATH.0 as u32)
                    .ok()?;
            }
        }
        let length = buffer.iter().position(|&c| c == 0)?;
        target = PathBuf::from(OsString::from_wide(&buffer[..length]));
        if !local_file(&target)
            || !matches!(
                target.extension()?.to_str()?.to_ascii_lowercase().as_str(),
                "exe" | "ico" | "dll" | "icl"
            )
        {
            return None;
        }
    }
    Some((target, index))
}

fn resource(file: &crate::icon_cache::IconFile<'_>, size: i32) -> Option<RgbaImage> {
    let (target, index) = file.location()?;
    let mut handle = null_mut();
    let source = 256;
    unsafe {
        if PrivateExtractIconsW(
            wide(target).as_ptr(),
            *index,
            source,
            source,
            &mut handle,
            null_mut(),
            1,
            0,
        ) != 1
            || handle.is_null()
        {
            return None;
        }
        let raw = rasterize(handle, source);
        DestroyIcon(handle);
        let raw = raw?;
        let bounds = icon_bounds(&raw)?;
        Some(fit(&raw, bounds, size as u32))
    }
}

// Some namespace extensions expose neither a system image index nor a
// usable image-list entry. Ask the Shell for artwork only, never a thumbnail.
fn item_icon(path: &Path, pidl: Option<&[u8]>, size: i32) -> Option<RgbaImage> {
    use windows::Win32::{
        Foundation::SIZE,
        UI::Shell::{
            IShellItemImageFactory, SHCreateItemFromIDList, SHCreateItemFromParsingName,
            SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY,
        },
    };
    unsafe {
        let factory: IShellItemImageFactory = pidl
            .and_then(|bytes| SHCreateItemFromIDList(bytes.as_ptr().cast()).ok())
            .or_else(|| SHCreateItemFromParsingName(PCWSTR(wide(path).as_ptr()), None).ok())?;
        let hbm = factory
            .GetImage(
                SIZE { cx: size, cy: size },
                SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK,
            )
            .ok()?
            .0;
        let mut bmp = BITMAP::default();
        let valid = GetObjectW(
            hbm,
            size_of::<BITMAP>() as i32,
            (&mut bmp as *mut BITMAP).cast(),
        ) == size_of::<BITMAP>() as i32;
        let (w, h) = (bmp.bmWidth, bmp.bmHeight);
        let dc = CreateCompatibleDC(null_mut());
        let image = if valid && !dc.is_null() && (1..=1024).contains(&w) && (1..=1024).contains(&h)
        {
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut pixels = vec![0u8; (w * h * 4) as usize];
            (GetDIBits(
                dc,
                hbm,
                0,
                h as u32,
                pixels.as_mut_ptr().cast(),
                &mut info,
                DIB_RGB_COLORS,
            ) == h)
                .then(|| bgra_icon(w, h, pixels))
                .flatten()
        } else {
            None
        };
        if !dc.is_null() {
            DeleteDC(dc);
        }
        DeleteObject(hbm);
        let raw = image?;
        Some(fit(&raw, icon_bounds(&raw)?, size as u32))
    }
}

impl IconSource {
    // Display-only. A failed Shell lookup must never enter either icon cache.
    pub fn placeholder(size: i32) -> Option<RgbaImage> {
        unsafe {
            let icon = LoadIconW(null_mut(), IDI_APPLICATION);
            (!icon.is_null()).then(|| rasterize(icon, size)).flatten()
        }
    }

    fn source(&mut self, index: i32, list_id: u32, flags: u32) -> Option<RgbaImage> {
        unsafe {
            if let std::collections::hash_map::Entry::Vacant(entry) = self.lists.entry(list_id) {
                let list = SHGetImageList::<IImageList>(list_id as i32).ok()?;
                let (mut width, mut height) = (0, 0);
                list.GetIconSize(&mut width, &mut height).ok()?;
                if width != height || !(16..=256).contains(&width) {
                    return None;
                }
                entry.insert((list, width));
            }
            let (list, size) = self.lists.get(&list_id)?;
            let icon = list.GetIcon(index, flags).ok()?;
            let result = rasterize(icon.0 as HICON, *size);
            DestroyIcon(icon.0 as HICON);
            result
        }
    }

    pub fn load(
        &mut self,
        file: &crate::icon_cache::IconFile<'_>,
        size: i32,
        fresh: bool,
        pidl: Option<&[u8]>,
    ) -> Option<RgbaImage> {
        use windows::{core::Interface, Win32::UI::Shell::SHGetDesktopFolder};
        let path = file.path;
        let size = size.clamp(16, 256);
        let link = path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("lnk") || ext.eq_ignore_ascii_case("url"));
        if let Some(mut result) = resource(file, size) {
            if link {
                self.badge(&mut result, size);
            }
            return Some(result);
        }
        let local = pidl.and_then(|bytes| unsafe {
            // Only copies from IFolderView::Item are accepted. No serialized
            // or user-provided PIDL is ever passed to the Shell.
            if self.desktop.is_none() {
                self.desktop = SHGetDesktopFolder().ok()?.cast().ok();
            }
            self.desktop
                .as_ref()?
                .GetIconOf(bytes.as_ptr().cast(), 0)
                .ok()
                .filter(|i| *i >= 0)
        });
        let Some(index) = local.or_else(|| shell_index(path)) else {
            return item_icon(path, pidl, size);
        };
        let key = (index, link, size);
        if !fresh {
            if let Some(image) = self.pixels.get(&key) {
                return Some(image.clone());
            }
        }
        let mut best = None;
        let mut longest = 0;
        // Evaluate the native pixel bounds before resizing. A 256px entry
        // sometimes contains only a padded 16px legacy icon.
        for list in [SHIL_JUMBO, SHIL_EXTRALARGE, SHIL_LARGE] {
            let Some(raw) = self.source(index, list, ILD_NORMAL.0) else {
                continue;
            };
            let Some(bounds) = icon_bounds(&raw) else {
                continue;
            };
            let extent = bounds.2.max(bounds.3);
            if extent > longest {
                longest = extent;
                best = Some((list, raw, bounds));
                if extent >= size as u32 || extent * 4 >= size as u32 * 3 && list == SHIL_JUMBO {
                    break;
                }
            }
        }
        let Some((_, raw, bounds)) = best else {
            return item_icon(path, pidl, size);
        };
        let mut result = fit(&raw, bounds, size as u32);
        if link {
            self.badge(&mut result, size);
        }
        if self.pixels.len() >= 96 {
            self.pixels.clear();
        }
        self.pixels.insert(key, result.clone());
        Some(result)
    }

    fn badge(&mut self, image: &mut RgbaImage, size: i32) {
        if !self.arrows.contains_key(&size) && self.link_overlay != Some(-1) {
            let slot = *self.link_overlay.get_or_insert_with(|| unsafe {
                SHGetIconOverlayIndexW(null(), IDO_SHGIOI_LINK as i32)
            });
            let index = unsafe {
                SHGetImageList::<IImageList>(SHIL_EXTRALARGE as i32)
                    .and_then(|list| list.GetOverlayImage(slot))
                    .ok()
            };
            if let Some(badge) = index.and_then(|i| self.source(i, SHIL_EXTRALARGE, 0)) {
                self.arrows.insert(
                    size,
                    imageops::resize(
                        &badge,
                        size as u32,
                        size as u32,
                        imageops::FilterType::Triangle,
                    ),
                );
            } else {
                self.link_overlay = Some(-1);
            }
        }
        if let Some(arrow) = self.arrows.get(&size) {
            imageops::overlay(image, arrow, 0, 0);
        }
    }
}

pub(super) fn fit(
    raw: &RgbaImage,
    (x, y, width, height): (u32, u32, u32, u32),
    canvas: u32,
) -> RgbaImage {
    let longest = width.max(height);
    let content = canvas - (canvas / 24);
    let scale = |n: u32| ((n * content + longest / 2) / longest).max(1);
    let mut source = imageops::crop_imm(raw, x, y, width, height).to_image();
    // Resample premultiplied channels so transparent black does not bleed
    // into anti-aliased edges on light wallpapers.
    for pixel in source.pixels_mut() {
        let a = u16::from(pixel[3]);
        for c in &mut pixel.0[..3] {
            *c = ((u16::from(*c) * a + 127) / 255) as u8;
        }
    }
    let mut result = imageops::resize(
        &source,
        scale(width),
        scale(height),
        imageops::FilterType::CatmullRom,
    );
    for pixel in result.pixels_mut() {
        let a = u16::from(pixel[3]);
        if a != 0 && a != 255 {
            for c in &mut pixel.0[..3] {
                *c = ((u16::from(*c) * 255 + a / 2) / a).min(255) as u8;
            }
        }
    }
    let mut out = RgbaImage::new(canvas, canvas);
    imageops::replace(
        &mut out,
        &result,
        ((canvas - result.width()) / 2).into(),
        ((canvas - result.height()) / 2).into(),
    );
    out
}
#[test]
fn shortcut_selects_real_256px_resource_and_preserves_fine_edges() {
    use image::{codecs::png::PngEncoder, ImageEncoder, Rgba};
    use windows::{
        core::Interface,
        Win32::{
            System::Com::{CoCreateInstance, IPersistFile, CLSCTX_INPROC_SERVER},
            UI::Shell::{IShellLinkW, ShellLink},
        },
    };
    let _com = Apartment::start();
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("双尺寸.ico");
    let lnk = root.path().join("测试图标.lnk");
    // Deliberately different artwork. Upscaling the small red frame fails.
    let mut directory = vec![0, 0, 1, 0, 2, 0];
    let mut frames = vec![];
    for n in [16, 256] {
        let image = RgbaImage::from_fn(n, n, |x, _| {
            if n == 16 {
                Rgba([255, 0, 0, 255])
            } else if x / 8 % 2 == 0 {
                Rgba([20, 46, 250, 255])
            } else {
                Rgba([235, 244, 255, 255])
            }
        });
        let mut bytes = Vec::new();
        PngEncoder::new(&mut bytes)
            .write_image(&image, n, n, image::ExtendedColorType::Rgba8)
            .unwrap();
        directory.extend_from_slice(&[n as u8, n as u8, 0, 0, 1, 0, 32, 0]);
        directory.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
        directory.extend_from_slice(&(38u32 + frames.len() as u32).to_le_bytes());
        frames.extend_from_slice(&bytes);
    }
    directory.extend_from_slice(&frames);
    std::fs::write(&file, directory).unwrap();
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
        link.SetPath(PCWSTR(wide(&file).as_ptr())).unwrap();
        link.SetIconLocation(PCWSTR(wide(&file).as_ptr()), 0)
            .unwrap();
        link.cast::<IPersistFile>()
            .unwrap()
            .Save(PCWSTR(wide(&lnk).as_ptr()), true)
            .unwrap();
    }
    let mut source = IconSource::default();
    let cache = crate::icon_cache::Cache::default();
    for size in [48u32, 60, 96, 128] {
        let result = cache
            .load(&lnk, size as i32, false, |request| {
                assert_eq!(request.location().unwrap().0, file);
                source.load(request, size as i32, false, None)
            })
            .unwrap();
        assert_eq!(result.dimensions(), (size, size));
        let row: Vec<_> = result
            .rows()
            .nth(size as usize / 3)
            .unwrap()
            .filter(|px| px[3] > 128)
            .collect();
        let edges = row
            .windows(2)
            .filter(|pair| (pair[0][0] > 128) != (pair[1][0] > 128))
            .count();
        assert!(
            edges >= 29 && row.iter().all(|px| px[2] > 210),
            "missing high-resolution stripes at {size}px: {edges}"
        );
        if let Some(out) = std::env::var_os("GT_WIDGET_SNAPSHOTS") {
            std::fs::create_dir_all(&out).unwrap();
            result
                .save(PathBuf::from(out).join(format!("shortcut-{size}.png")))
                .unwrap();
        }
    }
    assert!(cache
        .load(&lnk, 60, false, |_| panic!("warm icon miss"))
        .is_some());
    std::fs::write(&file, b"changed target").unwrap();
    assert!(
        cache.load(&lnk, 60, false, |_| None).is_none(),
        "a shortcut cannot keep a stale target icon"
    );
}
