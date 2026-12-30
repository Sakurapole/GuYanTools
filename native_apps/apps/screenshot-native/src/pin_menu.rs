use crate::{MenuPanel, MenuRow, ScreenshotPinMenu, UiPalette, UiTheme};
use guyantools_native_ui_kit_slint::apply_ui_theme;
use slint::winit_030::{winit::event::WindowEvent, EventResult, WinitWindowAccessor};
use slint::{ComponentHandle, Model, PhysicalPosition, PhysicalSize, Timer, VecModel};
use std::cell::Cell;
use std::rc::Rc;
use std::time::Duration;

const MAIN_WIDTH: i32 = 128;
const SUBMENU_WIDTH: i32 = 164;
const ROW_HEIGHT: i32 = 30;
const GROUP_GAP: i32 = 13;
const MENU_INSET: i32 = 5;

#[derive(Clone, Copy, Default)]
pub(super) struct PinAppearance {
    pub dark: bool,
    pub acrylic: bool,
    pub liquid_glass: bool,
    pub reduced_motion: bool,
}

#[derive(Clone, Copy)]
struct Item {
    command: &'static str,
    label: &'static str,
    icon: &'static str,
}
const fn item(command: &'static str, label: &'static str, icon: &'static str) -> Item {
    Item {
        command,
        label,
        icon,
    }
}
const DIVIDER: Item = item("", "", "");
const IMAGE_ACTIONS: Item = item("image-actions", "图像处理", "image");
const IMAGE_ITEMS: &[Item] = &[
    item("rotate-left", "向左旋转", "rotate-left"),
    item("rotate-right", "向右旋转", "rotate-right"),
    item("flip-horizontal", "水平翻转", "flip-horizontal"),
    item("flip-vertical", "垂直翻转", "flip-vertical"),
    DIVIDER,
    item("opacity-down", "降低不透明度", "minus"),
    item("opacity-up", "提高不透明度", "plus"),
];
fn main_items(pinned: bool) -> [Item; 9] {
    [
        IMAGE_ACTIONS,
        DIVIDER,
        item("copy", "复制图像", "copy"),
        item("save", "保存图像", "download"),
        item("annotate", "标注", "pencil"),
        DIVIDER,
        item(
            "always-on-top",
            if pinned {
                "取消置顶"
            } else {
                "窗口置顶"
            },
            "pin",
        ),
        item("close", "关闭", "close"),
        item("destroy", "销毁", "trash"),
    ]
}
fn row_height(item: Item) -> i32 {
    if item.command.is_empty() {
        GROUP_GAP
    } else {
        ROW_HEIGHT
    }
}
fn panel_height(items: &[Item]) -> i32 {
    MENU_INSET * 2 + items.iter().copied().map(row_height).sum::<i32>()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Bounds {
    x: i32,
    y: i32,
    right: i32,
    bottom: i32,
}
impl Bounds {
    fn width(self) -> u32 {
        (self.right - self.x) as u32
    }
    fn height(self) -> u32 {
        (self.bottom - self.y) as u32
    }
    fn union(self, other: Self) -> Self {
        Self {
            x: self.x.min(other.x),
            y: self.y.min(other.y),
            right: self.right.max(other.right),
            bottom: self.bottom.max(other.bottom),
        }
    }
    fn outset(self, amount: i32) -> Self {
        Self {
            x: self.x - amount,
            y: self.y - amount,
            right: self.right + amount,
            bottom: self.bottom + amount,
        }
    }
}
struct Placement {
    main: Bounds,
    submenu: Bounds,
    scale: f32,
    submenu_left: bool,
}
impl Placement {
    fn new(anchor: PhysicalPosition, work: Bounds, scale: f32) -> Self {
        let px = |v| (v as f32 * scale).round() as i32;
        let gap = px(4);
        let w = px(MAIN_WIDTH).min(work.width() as i32);
        let h = px(panel_height(&main_items(true))).min(work.height() as i32);
        let clamp_x = |x: i32, width: i32| x.clamp(work.x, work.right - width);
        let clamp_y = |y: i32, height: i32| y.clamp(work.y, work.bottom - height);
        let x = clamp_x(
            if anchor.x + w <= work.right {
                anchor.x
            } else {
                anchor.x - w
            },
            w,
        );
        let y = clamp_y(
            if anchor.y + h <= work.bottom {
                anchor.y
            } else {
                anchor.y - h
            },
            h,
        );
        let main = Bounds {
            x,
            y,
            right: x + w,
            bottom: y + h,
        };
        let sw = px(SUBMENU_WIDTH).min(work.width() as i32);
        let sh = px(panel_height(IMAGE_ITEMS)).min(work.height() as i32);
        let submenu_left = main.right + gap + sw > work.right;
        let sx = clamp_x(
            if submenu_left {
                main.x - gap - sw
            } else {
                main.right + gap
            },
            sw,
        );
        let sy = clamp_y(y, sh);
        Self {
            main,
            submenu: Bounds {
                x: sx,
                y: sy,
                right: sx + sw,
                bottom: sy + sh,
            },
            scale,
            submenu_left,
        }
    }
    fn frame(&self, expanded: bool) -> Bounds {
        let content = if expanded {
            self.main.union(self.submenu)
        } else {
            self.main
        };
        content.outset((24. * self.scale).ceil() as i32)
    }
}

// The component lives for one popup, shared by its two panels. A separate Winit
// window lets the menu extend past even a 1px image and close on focus loss.
pub(super) struct PinMenu {
    window: ScreenshotPinMenu,
    panels: Rc<VecModel<MenuPanel>>,
    placement: Placement,
    active: Cell<Option<(usize, usize)>>,
    expanded: Cell<bool>,
    closed: Cell<bool>,
    items: [Item; 9],
    on_finish: Box<dyn Fn(Option<&str>)>,
    #[cfg(windows)]
    backdrop: Option<crate::pixels::Pixels>,
}
impl PinMenu {
    pub fn open(
        anchor: PhysicalPosition,
        scale: f32,
        pinned: bool,
        appearance: PinAppearance,
        on_finish: impl Fn(Option<&str>) + 'static,
    ) -> Result<Rc<Self>, slint::PlatformError> {
        let work = monitor_work_area(anchor).unwrap_or(Bounds {
            x: anchor.x - 400,
            y: anchor.y - 400,
            right: anchor.x + 600,
            bottom: anchor.y + 500,
        });
        let placement = Placement::new(anchor, work, scale);
        let window = ScreenshotPinMenu::new()?;
        apply_ui_theme!(window.global::<UiTheme>(), animated UiPalette);
        #[cfg(windows)]
        let backdrop = {
            // Snapshot only the pixels immediately behind the popup before it is shown.
            // The software backend doesn't composite a live DWM backdrop on this transparent surface.
            let area = placement.frame(true);
            crate::capture::popup_backdrop(area.x, area.y, area.width(), area.height()).ok()
        };
        let menu = Rc::new(Self {
            window,
            panels: Rc::new(VecModel::default()),
            placement,
            active: Cell::new(None),
            expanded: Cell::new(false),
            closed: Cell::new(false),
            items: main_items(pinned),
            on_finish: Box::new(on_finish),
            #[cfg(windows)]
            backdrop,
        });
        menu.window.set_panels(menu.panels.clone().into());
        menu.set_appearance(appearance);
        menu.layout();
        let weak = Rc::downgrade(&menu);
        menu.window.on_send(move |kind, payload| {
            if let Some(menu) = weak.upgrade() {
                menu.handle(&kind, &payload);
            }
        });
        let weak = Rc::downgrade(&menu);
        menu.window.window().on_winit_window_event(move |_, event| {
            if matches!(event, WindowEvent::Focused(false)) {
                let weak = weak.clone();
                // Do not hide/destroy inside Winit's event-filter borrow.
                Timer::single_shot(Duration::ZERO, move || {
                    if let Some(menu) = weak.upgrade() {
                        menu.finish(None);
                    }
                });
            }
            EventResult::Propagate
        });
        let weak = Rc::downgrade(&menu);
        menu.window.window().on_close_requested(move || {
            let weak = weak.clone();
            Timer::single_shot(Duration::ZERO, move || {
                if let Some(menu) = weak.upgrade() {
                    menu.finish(None);
                }
            });
            slint::CloseRequestResponse::KeepWindowShown
        });
        menu.window.show()?;
        menu.window.invoke_focus_menu();
        menu.window.set_revealed(true);
        Ok(menu)
    }

    pub fn set_appearance(&self, appearance: PinAppearance) {
        if self.closed.get() {
            return;
        }
        let theme = self.window.global::<UiTheme>();
        let backdrop_changed = theme.get_dark() != appearance.dark
            || self.window.get_acrylic() != appearance.acrylic
            || self.window.get_main_backdrop().size().width == 0;
        theme.set_reduced_motion(appearance.reduced_motion);
        theme.set_dark(appearance.dark);
        theme.set_liquid_glass(appearance.liquid_glass);
        self.window.set_acrylic(appearance.acrylic);
        if backdrop_changed && appearance.acrylic {
            self.set_backdrops(appearance.dark);
        }
    }
    #[cfg(windows)]
    fn set_backdrops(&self, dark: bool) {
        let Some(backdrop) = &self.backdrop else {
            return;
        };
        let Some(image) = image::RgbaImage::from_raw(
            backdrop.width(),
            backdrop.height(),
            backdrop.as_bytes().to_vec(),
        ) else {
            return;
        };
        let mut image = image::imageops::fast_blur(&image, 16. * self.placement.scale);
        let saturation = if dark { 1.12 } else { 1.6 };
        for pixel in image.pixels_mut() {
            let luma = 0.213 * f32::from(pixel[0])
                + 0.715 * f32::from(pixel[1])
                + 0.072 * f32::from(pixel[2]);
            for channel in &mut pixel.0[..3] {
                *channel = (luma + (f32::from(*channel) - luma) * saturation)
                    .round()
                    .clamp(0., 255.) as u8;
            }
        }
        let area = self.placement.frame(true);
        let extract = |panel: Bounds| {
            let pixels = image::imageops::crop_imm(
                &image,
                (panel.x - area.x) as u32,
                (panel.y - area.y) as u32,
                panel.width(),
                panel.height(),
            )
            .to_image();
            slint::Image::from_rgba8(slint::SharedPixelBuffer::clone_from_slice(
                pixels.as_raw(),
                panel.width(),
                panel.height(),
            ))
        };
        self.window.set_main_backdrop(extract(self.placement.main));
        self.window
            .set_submenu_backdrop(extract(self.placement.submenu));
    }
    #[cfg(not(windows))]
    fn set_backdrops(&self, _dark: bool) {}

    pub fn hide(&self) {
        if !self.closed.replace(true) {
            let _ = self.window.hide();
        }
    }

    fn finish(&self, command: Option<&str>) {
        if !self.closed.get() {
            self.hide();
            (self.on_finish)(command);
        }
    }

    fn layout(&self) {
        let expanded = self.expanded.get();
        let frame = self.placement.frame(expanded);
        self.window
            .window()
            .set_position(PhysicalPosition::new(frame.x, frame.y));
        self.window
            .window()
            .set_size(PhysicalSize::new(frame.width(), frame.height()));
        for (depth, area) in [self.placement.main, self.placement.submenu]
            .into_iter()
            .take(if expanded { 2 } else { 1 })
            .enumerate()
        {
            let mut panel = self.panels.row_data(depth).unwrap_or_else(|| {
                let mut y = MENU_INSET;
                let rows: Vec<_> = self
                    .items(depth)
                    .iter()
                    .copied()
                    .enumerate()
                    .map(|(index, item)| {
                        let height = row_height(item);
                        let row = MenuRow {
                            index: index as i32,
                            y: y as f32,
                            height: height as f32,
                            label: item.label.into(),
                            icon: item.icon.into(),
                            divider: item.command.is_empty(),
                            disabled: false,
                            danger: item.command == "destroy",
                            branch: item.command == IMAGE_ACTIONS.command,
                            left: self.placement.submenu_left,
                            active: false,
                            expanded: false,
                        };
                        y += height;
                        row
                    })
                    .collect();
                MenuPanel {
                    has_icons: true,
                    rows: slint::ModelRc::new(VecModel::from(rows)),
                    ..MenuPanel::default()
                }
            });
            let scale = self.placement.scale;
            panel.x = (area.x - frame.x) as f32 / scale;
            panel.y = (area.y - frame.y) as f32 / scale;
            panel.width = area.width() as f32 / scale;
            panel.height = area.height() as f32 / scale;
            if depth < self.panels.row_count() {
                self.panels.set_row_data(depth, panel);
            } else {
                self.panels.push(panel);
            }
        }
        if !expanded && self.panels.row_count() == 2 {
            self.panels.remove(1);
        }
    }

    fn sync_rows(&self) {
        for (depth, panel) in self.panels.iter().enumerate() {
            for (index, mut row) in panel.rows.iter().enumerate() {
                let active = self.active.get() == Some((depth, index));
                let expanded = row.branch && self.expanded.get();
                if row.active != active || row.expanded != expanded {
                    row.active = active;
                    row.expanded = expanded;
                    panel.rows.set_row_data(index, row);
                }
            }
        }
    }
    fn select(&self, depth: usize, index: usize, expanded: bool) {
        let geometry_changed = self.expanded.replace(expanded) != expanded;
        if self.active.replace(Some((depth, index))) != Some((depth, index)) || geometry_changed {
            if geometry_changed {
                self.layout();
            }
            self.sync_rows();
        }
    }
    fn items(&self, depth: usize) -> &[Item] {
        if depth == 0 {
            &self.items
        } else {
            IMAGE_ITEMS
        }
    }
    fn pick(&self, depth: usize, index: usize) {
        let Some(item) = self.items(depth).get(index) else {
            return;
        };
        match item.command {
            "" => {}
            "image-actions" => self.select(1, 0, true),
            command => self.finish(Some(command)),
        }
    }
    fn handle(&self, kind: &str, payload: &str) {
        if self.closed.get() {
            return;
        }
        match (kind, payload) {
            ("close", _) | ("menu-key", "Escape") => self.finish(None),
            ("menu-hover" | "menu-pick", address) => {
                let Some((depth, index)) = address.split_once(':') else {
                    return;
                };
                let (Ok(depth), Ok(index)) = (depth.parse::<usize>(), index.parse::<usize>())
                else {
                    return;
                };
                if kind == "menu-hover" {
                    self.select(depth, index, depth == 1 || index == 0);
                } else {
                    self.pick(depth, index);
                }
            }
            ("menu-key", key) => {
                let (depth, current) = self.active.get().unwrap_or((0, usize::MAX));
                let items = self.items(depth);
                let eligible: Vec<_> = items
                    .iter()
                    .enumerate()
                    .filter(|(_, item)| !item.command.is_empty())
                    .map(|(i, _)| i)
                    .collect();
                let i = eligible.iter().position(|index| *index == current);
                let n = eligible.len();
                let next = match key {
                    "ArrowDown" => i.map_or(0, |i| (i + 1) % n),
                    "ArrowUp" => i.map_or(n - 1, |i| (i + n - 1) % n),
                    "Home" => 0,
                    "End" => n - 1,
                    "ArrowRight" if depth == 0 && current == 0 => {
                        self.select(1, 0, true);
                        return;
                    }
                    "ArrowLeft" if depth == 1 => {
                        self.select(0, 0, false);
                        return;
                    }
                    "Enter" | " " => {
                        self.pick(depth, current);
                        return;
                    }
                    _ => return,
                };
                self.select(depth, eligible[next], depth == 1);
            }
            _ => {}
        }
    }
}

#[cfg(windows)]
fn monitor_work_area(anchor: PhysicalPosition) -> Option<Bounds> {
    use windows_sys::Win32::{
        Foundation::POINT,
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST},
    };
    let monitor = unsafe {
        MonitorFromPoint(
            POINT {
                x: anchor.x,
                y: anchor.y,
            },
            MONITOR_DEFAULTTONEAREST,
        )
    };
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if unsafe { GetMonitorInfoW(monitor, &mut info) } == 0 {
        return None;
    }
    let r = info.rcWork;
    (r.right > r.left && r.bottom > r.top).then_some(Bounds {
        x: r.left,
        y: r.top,
        right: r.right,
        bottom: r.bottom,
    })
}
#[cfg(not(windows))]
fn monitor_work_area(_: PhysicalPosition) -> Option<Bounds> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn panels_flip_inside_the_work_area_at_fractional_dpi() {
        let work = Bounds {
            x: -2560,
            y: 0,
            right: 0,
            bottom: 1400,
        };
        let layout = Placement::new(PhysicalPosition::new(-34, 1360), work, 1.25);
        assert!(layout.submenu_left);
        assert!(layout.submenu.right < layout.main.x);
        for panel in [layout.main, layout.submenu] {
            assert_eq!(panel.union(work), work);
        }
        assert_eq!(layout.main.width(), 160);
        assert_eq!(
            layout.main.height(),
            (panel_height(&main_items(true)) as f32 * 1.25).round() as u32
        );
    }
}
