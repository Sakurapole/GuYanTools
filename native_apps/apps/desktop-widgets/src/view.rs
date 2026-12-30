//! Adapter between durable models and the short-lived Slint models.
mod file_rows;
use crate::{
    backup::History,
    model::*,
    organizer::{Group, Item},
    worker::Asset,
    BackupRow, BoxTab, CardRow, Face, FileTile, Mini, Prefs, RuleRow, Skin, UiTheme,
};
pub use file_rows::FileRows;
use guyantools_native_ui_kit_slint::{apply_ui_theme, desktop, ThemeMode};
use slint::{
    Color, ComponentHandle, Global, Image, Model, ModelRc, SharedPixelBuffer, SharedString,
    VecModel,
};
use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    sync::mpsc::Sender,
};

// One selection tint across the desktop compositor, GDI fallback and box tiles.
pub const ICON_SELECTION: [u8; 4] = [96, 177, 255, 39];
pub const HEADER_HEIGHT: i32 = 44;

const PALETTES: [(u32, u32, u32); 6] = [
    (0x142e46, 0xf3fbff, 0x80e7dc),
    (0x17433f, 0xf0fff8, 0xb0f0ba),
    (0x3c3559, 0xfdf7ff, 0xe4bcff),
    (0x242932, 0xf5f7ff, 0xa8d1ff),
    (0xe7f5fa, 0x173548, 0x007487),
    (0xffefce, 0x4e3427, 0x9f5116),
];

pub fn color(rgb: u32) -> Color {
    Color::from_rgb_u8((rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8)
}

fn light_ink(rgb: u32) -> bool {
    let linear = |shift: u32| {
        let v = ((rgb >> shift) & 255) as f32 / 255.;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    // At this relative luminance black and white have equal contrast.
    0.2126 * linear(16) + 0.7152 * linear(8) + 0.0722 * linear(0) < 0.179
}

pub fn colors() -> ModelRc<Color> {
    model(PALETTES.iter().map(|p| color(p.0)))
}

pub fn model<T: Clone + 'static>(rows: impl IntoIterator<Item = T>) -> ModelRc<T> {
    ModelRc::new(VecModel::from(rows.into_iter().collect::<Vec<_>>()))
}

pub fn theme<'a, T: ComponentHandle>(ui: &'a T, dark: bool)
where
    UiTheme<'a>: Global<'a, T>,
    crate::Paint<'a>: Global<'a, T>,
{
    let theme = ui.global::<UiTheme>();
    let paint = ui.global::<crate::Paint>();
    if paint.get_initialized() && theme.get_dark() == dark {
        return;
    }
    let mode = if dark {
        ThemeMode::Dark
    } else {
        ThemeMode::Light
    };
    let palette = desktop::theme(mode);
    theme.set_overlay(palette.tokens.overlay);
    theme.set_danger_soft(palette.tokens.danger_soft);
    apply_ui_theme!(theme, mode, palette.tokens);
    paint.set_secondary(palette.secondary);
    paint.set_secondary_hover(palette.secondary_hover);
    paint.set_secondary_ink(palette.secondary_ink);
    paint.set_initialized(true);
}

/// Winit can create the HWND after show() returns. Once it exists the
/// requested backdrop is either applied or replaced by an opaque fallback.
pub fn window_material<'a, T: ComponentHandle>(ui: &'a T, material: Material) -> bool
where
    UiTheme<'a>: Global<'a, T>,
    crate::Paint<'a>: Global<'a, T>,
{
    let dark = ui.global::<UiTheme>().get_dark();
    let enabled = desktop::window_material(ui.window(), dark, material.translucent());
    ui.global::<UiTheme>()
        .set_liquid_glass(material == Material::LiquidGlass);
    ui.global::<crate::Paint>()
        .set_acrylic(enabled == Some(true));
    enabled.is_some()
}

struct CachedImage {
    value: Option<Image>,
    ticket: std::sync::Arc<()>,
    retry: Option<std::time::Instant>,
    retried: bool,
}

pub struct Images {
    send: std::sync::Arc<Sender<crate::worker::ImageRequest>>,
    cache: HashMap<(PathBuf, Asset), CachedImage>,
    invalid: std::collections::HashSet<PathBuf>,
    next_retry: Option<std::time::Instant>,
    shell: HashMap<PathBuf, std::sync::Arc<[u8]>>,
    preview: bool,
    pub host_dark: bool,
    pub host_material: Material,
}

impl Images {
    pub fn new(
        send: impl Into<std::sync::Arc<Sender<crate::worker::ImageRequest>>>,
        preview: bool,
    ) -> Self {
        Self {
            send: send.into(),
            cache: HashMap::new(),
            invalid: Default::default(),
            next_retry: None,
            shell: Default::default(),
            preview,
            host_dark: false,
            host_material: Material::Normal,
        }
    }

    fn get(&mut self, path: &Path, asset: Asset) -> Option<Image> {
        if self.preview {
            return None;
        }
        let key = (path.to_owned(), asset.clone());
        let previous = self.cache.get(&key);
        if let Some(found) = previous {
            if found.retry.is_none_or(|at| std::time::Instant::now() < at) {
                return found.value.clone();
            }
        }
        // Keep the previous bitmap displayed until its replacement arrives.
        let fallback = previous.and_then(|row| row.value.clone());
        let retried = previous.is_some();
        let ticket = std::sync::Arc::new(());
        let fresh =
            matches!(asset, Asset::Icon(_) | Asset::DesktopIcon(_)) && self.invalid.remove(path);
        if self
            .send
            .send((
                key.0.clone(),
                asset,
                std::sync::Arc::downgrade(&ticket),
                fresh,
                self.shell.get(path).cloned(),
            ))
            .is_ok()
        {
            self.cache.insert(
                key,
                CachedImage {
                    ticket,
                    value: fallback.clone(),
                    retry: None,
                    retried,
                },
            );
        }
        fallback
    }

    // A transient failure may be the last event the desktop sees. Wake only
    // once per failed asset, while visible and outside a drag. No new timer.
    pub fn retry_due(&mut self, now: std::time::Instant, visible: impl Fn(&Path, &Asset) -> bool) {
        if self.next_retry.is_none_or(|deadline| now < deadline) {
            return;
        }
        self.next_retry = None;
        let mut due = Vec::new();
        for (key, slot) in &self.cache {
            if slot.retried {
                continue;
            }
            let Some(at) = slot.retry else { continue };
            if at > now {
                self.next_retry = Some(self.next_retry.unwrap_or(at).min(at));
            } else if visible(&key.0, &key.1) {
                due.push(key.clone());
                if due.len() == 24 {
                    self.next_retry = Some(now + std::time::Duration::from_millis(250));
                    break;
                }
            }
        }
        for (path, asset) in due {
            self.get(&path, asset);
        }
    }

    pub fn has_retry_due(&self, now: std::time::Instant) -> bool {
        self.next_retry.is_some_and(|deadline| now >= deadline)
    }

    pub fn set_shell_items(&mut self, layout: &crate::shell_icons::DesktopLayout) {
        self.cache.retain(|(_, kind), _| match kind {
            Asset::DesktopLabel { font, size, .. } => {
                font == &layout.font && *size == layout.font_size
            }
            _ => true,
        });
        self.shell = layout
            .icons
            .iter()
            .filter_map(|icon| Some((icon.parsing_name.clone(), icon.pidl.clone()?)))
            .collect();
    }

    pub fn reload_icons(&mut self) {
        self.cache.retain(|(path, asset), _| {
            if matches!(asset, Asset::Icon(_) | Asset::DesktopIcon(_)) {
                self.invalid.insert(path.clone());
                return false;
            }
            true
        });
    }

    pub fn invalidate(&mut self, paths: &std::collections::HashSet<PathBuf>) {
        if paths.is_empty() {
            return;
        }
        self.cache.retain(|(path, _), _| !paths.contains(path));
        if self.invalid.len() + paths.len() > 8192 {
            self.invalid.clear();
        }
        self.invalid.extend(paths.iter().take(8192).cloned());
    }

    pub fn retain_backgrounds(&mut self, layout: &Layout) {
        self.cache.retain(|(path, asset), _| {
            let Asset::Background(blur) = asset else {
                return true;
            };
            let matches = |look: &Look| look.picture.as_ref() == Some(path) && *blur == look.blur;
            matches(&layout.look)
                || layout
                    .cards
                    .iter()
                    .any(|c| c.look.as_ref().is_some_and(matches))
        });
    }

    pub fn retain_icons(&mut self, visible: impl Iterator<Item = (PathBuf, i32)>) {
        if self.cache.len() < 384 {
            return;
        }
        let visible = visible.collect::<std::collections::HashSet<_>>();
        self.cache.retain(|(path, asset), _| match asset {
            Asset::Icon(size) => visible.contains(&(path.clone(), *size)),
            _ => true,
        });
    }

    pub fn desktop_icon(&mut self, name: &Path, size: i32) -> Option<Image> {
        self.get(name, Asset::DesktopIcon(size))
    }

    pub fn desktop_label(
        &mut self,
        key: &Path,
        text: &str,
        font: &str,
        size: i32,
        width: i32,
        height: i32,
    ) -> Option<Image> {
        self.get(
            key,
            Asset::DesktopLabel {
                text: text.to_owned(),
                font: font.to_owned(),
                size,
                width,
                height,
            },
        )
    }

    pub fn retain_desktop_icons(&mut self, names: &std::collections::HashSet<&Path>, size: i32) {
        self.cache.retain(|(path, asset), _| match asset {
            Asset::DesktopIcon(previous) => *previous == size && names.contains(path.as_path()),
            Asset::DesktopLabel { .. } => names.contains(path.as_path()),
            _ => true,
        });
    }

    pub fn drop_desktop_assets(&mut self) {
        self.shell.clear();
        self.cache.retain(|(_, asset), _| {
            !matches!(asset, Asset::DesktopIcon(_) | Asset::DesktopLabel { .. })
        });
    }

    pub fn complete(
        &mut self,
        key: (PathBuf, Asset),
        ticket: &std::sync::Weak<()>,
        image: Option<image::RgbaImage>,
        placeholder: bool,
    ) -> bool {
        if let Some(slot) = self.cache.get_mut(&key) {
            if !ticket.ptr_eq(&std::sync::Arc::downgrade(&slot.ticket)) {
                return false;
            }
            slot.retry = (placeholder || image.is_none())
                .then(|| std::time::Instant::now() + std::time::Duration::from_secs(5));
            if let Some(at) = slot.retry {
                if !slot.retried && !matches!(key.1, Asset::Background(_)) {
                    self.next_retry = Some(self.next_retry.unwrap_or(at).min(at));
                }
            }
            slot.value = image.map(|pixels| {
                Image::from_rgba8(SharedPixelBuffer::clone_from_slice(
                    pixels.as_raw(),
                    pixels.width(),
                    pixels.height(),
                ))
            });
            return slot.value.is_some();
        }
        false
    }

    pub fn skin(&mut self, look: &Look) -> Skin {
        let custom = look.custom_color.as_deref().and_then(parse_rgb);
        let dark = custom.map_or_else(|| look.dark(self.host_dark), light_ink);
        let (background, foreground, accent) = if let Some(rgb) = custom {
            if dark {
                (rgb, 0xffffff, 0xe6f3ff)
            } else {
                (rgb, 0x080d12, 0x102537)
            }
        } else if look.palette == 0 {
            desktop::card_colors(dark)
        } else if dark {
            const DARK: [(u32, u32, u32); 6] = [
                PALETTES[0],
                PALETTES[1],
                PALETTES[2],
                PALETTES[3],
                (0x1a313d, 0xe7f5fa, 0x80d8ea),
                (0x372b1b, 0xffefce, 0xffc279),
            ];
            DARK[look.palette as usize]
        } else {
            const LIGHT: [(u32, u32, u32); 6] = [
                (0xeaf3fe, 0x142e46, 0x086aa5),
                (0xe8f7ef, 0x17433f, 0x17664f),
                (0xf3ecfa, 0x3c3559, 0x7645a0),
                (0xf0f2f6, 0x242932, 0x405e8e),
                PALETTES[4],
                PALETTES[5],
            ];
            LIGHT[look.palette as usize]
        };
        let picture = look
            .picture
            .as_ref()
            .and_then(|p| self.get(p, Asset::Background(look.blur)));
        let [red, green, blue, alpha] = ICON_SELECTION;
        let material = look.resolved_material(self.host_material);
        Skin {
            selection: Color::from_argb_u8(alpha, red, green, blue),
            dark,
            custom_color: custom.is_some(),
            acrylic: material.translucent(),
            liquid_glass: material == Material::LiquidGlass,
            color_mode: look.color_mode as i32,
            material: look.material as i32,
            background: color(background),
            foreground: color(foreground),
            accent: color(accent),
            radius: look.radius,
            opacity: look.opacity as f32 / 100.,
            hover_opaque: look.hover_opaque,
            border: look.border,
            title_bar: look.title_bar,
            title_bottom: look.title_bottom,
            title_size: look.title_size,
            tab_size: look.tab_size,
            blur: look.blur,
            has_source: look.picture.is_some(),
            title_shade: look.title_shade as f32 / 100.,
            tabs_bottom: look.tabs_bottom,
            icon_size: look.icon_size,
            font_size: look.font_size,
            font: look.font.as_str().into(),
            shadow: look.shadow,
            has_picture: picture.is_some(),
            picture: picture.unwrap_or_default(),
            cover: look.cover,
        }
    }

    pub fn tile(&mut self, item: &Item, load: bool, size: i32) -> FileTile {
        let icon = if load {
            self.get(&item.path, Asset::Icon(size))
        } else {
            None
        };
        Self::file_tile(item, icon)
    }

    fn file_tile(item: &Item, icon: Option<Image>) -> FileTile {
        let ext = item
            .path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("FILE")
            .to_uppercase();
        let ink = match ext.as_str() {
            "PDF" | "PPTX" | "PPT" => 0xda6352,
            "DOCX" | "DOC" | "MD" => 0x347cd4,
            "XLSX" | "XLS" | "CSV" => 0x298b69,
            "WEBP" | "JPG" | "PNG" => 0x9967c7,
            "ZIP" | "7Z" | "RAR" => 0xd08c29,
            _ => 0x447997,
        };
        FileTile {
            name: if matches!(ext.as_str(), "LNK" | "URL" | "APPREF-MS") && !item.directory {
                item.name
                    .rsplit_once('.')
                    .map_or(item.name.as_str(), |(stem, _)| stem)
                    .into()
            } else {
                item.name.as_str().into()
            },
            directory: item.directory,
            archived: item.archived.is_some(),
            picked: false,
            size_label: item.bytes.map_or_else(SharedString::default, size_label),
            has_icon: icon.is_some(),
            icon: icon.unwrap_or_default(),
            suffix: ext.chars().take(4).collect::<String>().into(),
            tint: color(ink),
        }
    }
}

fn size_label(bytes: u64) -> SharedString {
    if bytes < 1024 {
        return format!("{bytes} B").into();
    }
    let mut value = bytes as f64;
    let mut unit = "B";
    for next in ["KiB", "MiB", "GiB", "TiB", "PiB", "EiB"] {
        if value < 1024. {
            break;
        }
        value /= 1024.;
        unit = next;
    }
    format!("{value:.1} {unit}").into()
}

pub fn kind(kind: Kind) -> SharedString {
    match kind {
        Kind::Desktop => "desktop",
        Kind::Folder => "folder",
        _ => "plugin",
    }
    .into()
}

pub fn card_row(card: &Card, groups: &BTreeMap<Id, Group>) -> CardRow {
    let detail = if !card.visible {
        "已隐藏".into()
    } else if let Some(group) = groups.get(&card.id) {
        format!("{}   {} 项", card.kind.title(), group.items.len())
    } else {
        format!("{} × {}", card.pos.width, card.pos.height)
    };
    CardRow {
        id: card.id as i32,
        kind: kind(card.kind),
        detail: detail.into(),
        title: card.title.as_str().into(),
        visible: card.visible,
        locked: card.locked,
        folded: card.folded,
    }
}

pub fn rules(layout: &Layout) -> ModelRc<RuleRow> {
    model(layout.rules.iter().map(|r| {
        RuleRow {
            title: r.title.as_str().into(),
            pattern: r.pattern.as_str().into(),
            suffix: r.suffix.as_str().into(),
            target: layout
                .card(r.target)
                .map_or("", |c| c.title.as_str())
                .into(),
            enabled: r.enabled,
        }
    }))
}

pub fn backups(history: &History) -> ModelRc<BackupRow> {
    model(history.0.iter().map(|b| {
        BackupRow {
            id: b.id,
            label: b.label.as_str().into(),
            daily: b.daily,
            detail: format!(
                "{} 个组件，{} 条规则",
                b.layout.cards.len(),
                b.layout.rules.len()
            )
            .into(),
            rects: model(b.layout.cards.iter().filter(|c| c.visible).map(|c| {
                let p = &c.pos;
                let w = p.work_width.max(p.x + p.width).max(1) as f32;
                let h = p.work_height.max(p.y + p.height).max(1) as f32;
                Mini {
                    left: p.x as f32 / w,
                    top: p.y as f32 / h,
                    w: p.width as f32 / w,
                    h: p.height as f32 / h,
                }
            })),
        }
    }))
}

impl From<&Options> for Prefs {
    fn from(o: &Options) -> Self {
        Self {
            watch: o.watch,
            hidden: o.hidden,
            hover_expand: o.hover_expand,
            hover_tabs: o.hover_tabs,
            navigate: o.navigate,
            animations: o.animations,
            double_click: o.double_click,
            desktop_menu: o.desktop_menu,
            collect_unmatched: o.collect_unmatched,
            group_folders: o.group_folders,
            native_menu: o.native_menu,
            snap: o.snap,
            adapt: o.adapt,
            sort: o.sort,
            daily: o.daily,
            keep_days: o.keep_days,
            toggle_key: o.toggle_key.as_str().into(),
            refresh_key: o.refresh_key.as_str().into(),
        }
    }
}

#[derive(Default)]
pub struct Navigation {
    pub folder: Option<PathBuf>,
    pub tab: usize,
    pub start: usize,
    pub first: usize,
    pub capacity: usize,
    pub scale: f32,
    pub icon_px: i32,
    pub work_size: Option<(i32, i32)>,
    pub visible: std::rc::Rc<FileRows>,
}

impl Navigation {
    pub fn viewport(&self) -> impl Iterator<Item = &Item> {
        // Bound the range before looking up rows, even near the end of a large folder.
        (self.first..(self.first + self.capacity).min(self.visible.row_count()))
            .filter_map(|i| self.visible.get(i))
    }

    pub fn scroll_to(&mut self, first: usize) {
        self.first = first.min(self.visible.row_count().saturating_sub(1));
        self.visible
            .release_outside(self.first..self.first + self.capacity);
    }

    /// Keep the grid model stable while icons arrive. Replacing the complete
    /// face on every directory icon resets hover and can cancel a double-click.
    pub fn refresh_icons(&self, images: &mut Images) {
        for (index, item) in self.viewport().enumerate() {
            self.visible
                .refresh(self.first + index, item, images, self.icon_px);
        }
    }

    pub fn face(
        &mut self,
        card: &Card,
        layout: &Layout,
        groups: &BTreeMap<Id, Group>,
        images: &mut Images,
        preview: bool,
    ) -> Face {
        let mut face = Face {
            kind: kind(card.kind),
            location: self
                .folder
                .as_deref()
                .or(card.folder.as_deref())
                .map(|p| p.to_string_lossy().as_ref().into())
                .unwrap_or_default(),
            title: card.title.as_str().into(),
            native_menu: layout.options.native_menu,
            hover_tabs: !preview && layout.options.hover_tabs,
            locked: card.locked,
            folded: card.folded,
            click_through: card.click_through,
            ..Default::default()
        };
        if let Some(stack) = layout.stack(card.id) {
            let tabs: Vec<_> = stack
                .members
                .iter()
                .filter_map(|&id| layout.card(id).filter(|member| member.visible))
                .map(|member| BoxTab {
                    id: member.id as i32,
                    label: member.title.as_str().into(),
                    active: member.id == card.id,
                })
                .collect();
            if tabs.len() > 1 {
                face.box_tabs = model(tabs);
            }
        }
        let Some(g) = groups.get(&card.id) else {
            self.visible = Default::default();
            return face;
        };
        if let Some(folder) = &self.folder {
            face.can_back = Some(folder) != card.folder.as_ref();
            if face.can_back {
                face.title = folder
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&card.title)
                    .into();
            }
        }
        let mut tabs = vec!["全部".to_owned()];
        if g.tabs.len() > 1 {
            tabs.extend_from_slice(&g.tabs);
        }
        let look = card.look.as_ref().unwrap_or(&layout.look);
        let (limit_w, limit_h) = self.work_size.unwrap_or((card.pos.width, card.pos.height));
        let w = if preview {
            328
        } else {
            card.pos.width.min(limit_w)
        };
        let h = card.pos.height.min(limit_h).max(1);
        let tab_capacity = ((w - 80) / 64).clamp(3, 7) as usize;
        self.start = self.start.min(tabs.len().saturating_sub(tab_capacity));
        if self.tab >= tabs.len() {
            self.tab = 0;
        }
        face.tab = self.tab as i32;
        face.tab_start = self.start as i32;
        face.more_tabs = self.start + tab_capacity < tabs.len();
        face.tabs = model(
            tabs.iter()
                .skip(self.start)
                .take(tab_capacity)
                .map(|t| SharedString::from(t.as_str())),
        );
        face.list_view = card.list_view;
        let order = card.effective_order(&layout.options);
        face.order_title = order.short_title().into();
        face.order_index = FileOrder::index(card.file_order) as i32;
        face.order_options = model(
            FileOrder::CHOICES
                .iter()
                .map(|(_, label)| SharedString::from(*label)),
        );
        face.show_sizes = card.list_view && order == FileOrder::Size;
        let icon_size = if card.list_view {
            face.columns = 1;
            face.row_height = (look.font_size + 20).max(36);
            look.icon_size.min(24)
        } else {
            face.columns = ((w - 28) / (look.icon_size + 36).max(70)).max(1);
            face.row_height = (look.icon_size + look.font_size + 23).max(64);
            look.icon_size
        };
        let category = (self.tab != 0).then(|| tabs[self.tab].as_str());
        FileRows::bind(&mut self.visible, g, category);
        face.count = g.items.len() as i32;
        if self.first >= self.visible.row_count() {
            self.first = 0;
        }
        self.capacity = if preview {
            16
        } else {
            ((h / face.row_height + 4) * face.columns).max(16) as usize
        };
        self.icon_px = ((icon_size as f32 * self.scale.max(1.)).round() as i32).clamp(16, 256);
        self.scroll_to(self.first);
        self.refresh_icons(images);
        face.files = ModelRc::from(self.visible.clone());
        face.detail = if !g.error.is_empty() {
            g.error.as_str()
        } else if self.visible.row_count() == 0 {
            if card.kind == Kind::Desktop {
                "暂无项目，调整规则或拖入文件"
            } else {
                "这个文件夹是空的"
            }
        } else if card.kind == Kind::Folder {
            "映射文件夹"
        } else if g.has_archived {
            "圆点标记已收纳项目"
        } else {
            "双击打开"
        }
        .into();
        face
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hiding_desktop_drops_completed_shell_assets_and_does_not_keep_pending_entries() {
        let (send, requests) = std::sync::mpsc::channel();
        let mut images = Images::new(send, false);
        let icon = PathBuf::from("C:/desktop/icon.lnk");
        let caption = icon.join("#desktop-label");
        let _ = images.desktop_icon(&icon, 48);
        let _ = images.desktop_label(&caption, "icon", "Segoe UI", 14, 90, 44);
        let pending: Vec<_> = requests.try_iter().collect();
        assert_eq!(pending.len(), 2);
        let pixels = || image::RgbaImage::from_pixel(2, 2, image::Rgba([255, 255, 255, 255]));
        assert!(images.complete(
            (icon.clone(), Asset::DesktopIcon(48)),
            &pending[0].2,
            Some(pixels()),
            false,
        ));
        assert!(images.complete(
            (
                caption,
                Asset::DesktopLabel {
                    text: "icon".into(),
                    font: "Segoe UI".into(),
                    size: 14,
                    width: 90,
                    height: 44,
                },
            ),
            &pending[1].2,
            Some(pixels()),
            false,
        ));
        assert_eq!(images.cache.len(), 2);
        images.drop_desktop_assets();
        assert!(images.cache.is_empty());
    }

    #[test]
    fn failed_lookups_use_a_temporary_image_then_allow_a_retry() {
        let (send, requests) = std::sync::mpsc::channel();
        let mut images = Images::new(send, false);
        let file = PathBuf::from("temporary.ico");
        images.desktop_icon(&file, 48);
        let (_, asset, ticket, _, _) = requests.try_recv().unwrap();
        let key = (file.clone(), asset);
        assert!(images.complete(
            key.clone(),
            &ticket,
            Some(image::RgbaImage::new(48, 48)),
            true
        ));
        assert!(images.desktop_icon(&file, 48).is_some());
        assert!(requests.try_recv().is_err());
        images.cache.get_mut(&key).unwrap().retry = Some(std::time::Instant::now());
        images.desktop_icon(&file, 48);
        let (_, _, new_ticket, _, _) = requests.try_recv().unwrap();
        assert!(!ticket.ptr_eq(&new_ticket));
    }

    #[test]
    fn retries_visible_placeholders_once_and_does_not_wake_for_hidden_or_stale_rows() {
        let (send, requests) = std::sync::mpsc::channel();
        let mut images = Images::new(send, false);
        let icon = PathBuf::from("visible.lnk");
        let other = PathBuf::from("hidden.lnk");
        let pixels = || Some(image::RgbaImage::new(48, 48));
        for path in [&icon, &other] {
            images.desktop_icon(path, 48);
            let (path, asset, ticket, _, _) = requests.try_recv().unwrap();
            let key = (path, asset);
            images.complete(key.clone(), &ticket, pixels(), true);
            images.cache.get_mut(&key).unwrap().retry = Some(std::time::Instant::now());
        }
        let now = std::time::Instant::now() + std::time::Duration::from_secs(10);
        images.retry_due(now, |path, _| path == icon);
        let (path, asset, ticket, _, _) = requests.try_recv().unwrap();
        assert_eq!(path, icon);
        assert!(
            images.desktop_icon(&icon, 48).is_some(),
            "retain the previous bitmap until ready"
        );
        images.complete((path, asset), &ticket, pixels(), true);
        images.retry_due(now + std::time::Duration::from_secs(30), |_, _| true);
        assert!(requests.try_recv().is_err());
        assert!(!images.has_retry_due(now));
    }

    #[test]
    fn pending_requests_are_deduplicated_and_stale_pixels_never_overwrite_new_requests() {
        let (send, requests) = std::sync::mpsc::channel();
        let mut images = Images::new(send, false);
        let file = PathBuf::from("sample.lnk");
        images.desktop_icon(&file, 60);
        images.desktop_icon(&file, 60);
        let old = requests.try_recv().unwrap();
        assert!(requests.try_recv().is_err());
        images.invalidate(&[file.clone()].into());
        images.desktop_icon(&file, 60);
        let latest = requests.try_recv().unwrap();
        assert_eq!(old.2.strong_count(), 0);
        assert!(!images.complete(
            (file.clone(), old.1),
            &old.2,
            Some(image::RgbaImage::new(60, 60)),
            false,
        ));
        assert!(images.complete(
            (file.clone(), latest.1),
            &latest.2,
            Some(image::RgbaImage::new(60, 60)),
            false,
        ));
        assert!(images.desktop_icon(&file, 60).is_some());
        assert!(images.desktop_icon(&file, 96).is_none());
        assert_eq!(requests.try_recv().unwrap().1, Asset::DesktopIcon(96));
    }
}
