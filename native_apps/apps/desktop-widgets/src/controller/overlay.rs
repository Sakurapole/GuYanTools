//! Replacement desktop icons are driven by the Explorer view, including
//! non-file Shell objects. Box membership is matched by full path.
use super::desktop::GestureIcons;
use super::*;
use crate::{
    placement::Rect,
    shell_icons::{DesktopIcon, DesktopLayout},
    surface::DesktopSurface,
    window::DesktopDrag,
    CardWindow, DesktopTile, FileTile,
};
use slint::{Model, ModelRc, VecModel};
use std::{
    cell::RefCell,
    collections::{BTreeMap, HashSet},
    path::Path,
    rc::Rc,
};

pub(super) struct Overlay {
    surface: DesktopSurface,
    ui: CardWindow,
    rows: Rc<RefCell<Vec<PathBuf>>>,
    by_path: std::collections::HashMap<PathBuf, usize>,
    tiles: Rc<VecModel<DesktopTile>>,
    bounds: Rect,
    content_bounds: Rect,
    canvas: Rect,
    was_down: bool,
    selected: HashSet<PathBuf>,
    selection_dirty: bool,
    band_attempted: bool,
    device: Option<crate::surface::SelectionDevice>,
    highlights: Vec<Rect>,
    last_selection: Option<Rect>,
    prepared_at: Instant,
    selection_band: Option<crate::surface::SelectionBand>,
    selection_start: Option<Point>,
    selection_before_drag: Vec<bool>,
    row_bounds: Vec<Rect>,
}

impl Overlay {
    pub(super) fn has_row(&self, path: &Path) -> bool {
        self.by_path.contains_key(path)
    }

    fn new(events: std::sync::mpsc::Sender<Event>) -> Result<Self, PlatformError> {
        let (ui, surface) = DesktopSurface::new(0, events.clone())?;
        let rows = Rc::new(RefCell::new(Vec::<PathBuf>::new()));
        let tiles = Rc::new(VecModel::default());
        let clicked = rows.clone();
        let pointer = surface.action_pointer();
        ui.set_desktop_layer(true);
        ui.set_desktop_tiles(ModelRc::from(tiles.clone()));
        ui.on_action(move |key, index| {
            if let (Some(path), Some(point)) = (
                clicked.borrow().get(index as usize),
                pointer.get().or_else(platform::cursor),
            ) {
                let _ = events.send(Event::DesktopItem(key.to_string(), path.clone(), point));
            }
        });
        Ok(Self {
            surface,
            ui,
            rows,
            by_path: Default::default(),
            tiles,
            bounds: Rect::default(),
            content_bounds: Rect::default(),
            canvas: Rect::default(),
            was_down: false,
            selected: HashSet::new(),
            selection_dirty: false,
            band_attempted: false,
            device: None,
            highlights: Vec::new(),
            last_selection: None,
            prepared_at: Instant::now(),
            selection_band: None,
            selection_start: None,
            selection_before_drag: Vec::new(),
            row_bounds: Vec::new(),
        })
    }

    pub(super) fn hide(&mut self) {
        self.selection_start = None;
        self.selection_band = None;
        self.band_attempted = false;
        self.surface.hide();
        let _ = self.ui.hide();
    }

    pub(super) fn cancel_selection(&mut self) {
        self.selection_start = None;
        self.last_selection = None;
        if let Some(band) = self.selection_band.as_mut() {
            band.update(&[], None);
        }
        self.selection_dirty = true;
        self.was_down = platform::left_button_down();
    }

    fn set_bounds(&mut self, bounds: Rect) {
        if self.bounds != bounds {
            self.bounds = bounds;
            self.ui.set_desktop_origin_x(bounds.x);
            self.ui.set_desktop_origin_y(bounds.y);
        }
    }

    fn sync_selection(&mut self) {
        self.selection_dirty = true;
    }

    fn select(&mut self, path: &Path, toggle: bool, extend: bool) {
        if !toggle && !extend {
            self.selected.clear();
        }
        if !toggle || !self.selected.remove(path) {
            self.selected.insert(path.to_owned());
        }
        self.sync_selection();
    }

    fn present_selection(&mut self) {
        let hwnd = self.surface.hwnd();
        if hwnd.is_null() {
            return;
        }
        if self
            .selection_band
            .as_ref()
            .is_some_and(|s| s.anchor() != hwnd)
        {
            self.selection_band = None;
            self.band_attempted = false;
            self.selection_dirty = true;
        }
        if self.selection_band.is_none() && !self.band_attempted {
            self.band_attempted = true;
            let device = self
                .device
                .take()
                .unwrap_or_else(crate::surface::SelectionDevice::start);
            self.selection_band = crate::surface::SelectionBand::new(hwnd, self.canvas, device);
            self.selection_dirty = true;
        }
        if self.selection_start.is_none()
            && self
                .selection_band
                .as_mut()
                .is_some_and(|band| band.promote())
        {
            self.selection_dirty = true;
        }
        if self.selection_dirty && self.selection_start.is_none() {
            self.highlights.clear();
            self.highlights.extend(
                self.rows
                    .borrow()
                    .iter()
                    .zip(&self.row_bounds)
                    .filter_map(|(path, r)| self.selected.contains(path).then_some(*r)),
            );
            if let Some(band) = self.selection_band.as_mut() {
                band.update(&self.highlights, None);
            }
            self.selection_dirty = false;
        }
    }

    fn begin_selection(&mut self, point: Point, additive: bool) {
        self.selection_start = Some(point);
        self.last_selection = None;
        if !additive {
            self.selected.clear();
        }
        self.selection_before_drag.clear();
        self.selection_before_drag
            .extend(self.rows.borrow().iter().map(|p| self.selected.contains(p)));
        self.present_selection();
    }

    fn update_selection(&mut self, point: Point, down: bool) {
        let Some(start) = self.selection_start else {
            return;
        };
        let area = selection_rect(start, point);
        let active = area.w > 4 || area.h > 4;
        let hit = |i: usize, cell: Rect| {
            self.selection_before_drag.get(i).copied().unwrap_or(false)
                || (active && intersects(area, cell))
        };
        if self.last_selection != Some(area) {
            self.last_selection = Some(area);
            self.highlights.clear();
            self.highlights.extend(
                self.row_bounds
                    .iter()
                    .enumerate()
                    .filter_map(|(i, &r)| hit(i, r).then_some(r)),
            );
            if let Some(band) = self.selection_band.as_mut() {
                band.update(&self.highlights, (active && down).then_some(area));
            }
        }
        if !down {
            self.selected.clear();
            self.selected.extend(
                self.rows
                    .borrow()
                    .iter()
                    .zip(&self.row_bounds)
                    .enumerate()
                    .filter(|&(i, (_, &r))| hit(i, r))
                    .map(|(_, (path, _))| path.clone()),
            );
            self.selection_start = None;
            self.selection_before_drag.clear();
            if let Some(band) = self.selection_band.as_mut() {
                band.update(&self.highlights, None);
            }
        }
    }

    fn poll_selection(&mut self) {
        let down = platform::left_button_down();
        if down && !self.was_down {
            if let Some(point) = platform::cursor().filter(|&p| self.is_blank(p)) {
                self.begin_selection(
                    point,
                    modifier(windows_sys::Win32::UI::Input::KeyboardAndMouse::VK_CONTROL),
                );
            }
        }
        if self.selection_start.is_some() {
            if let Some(point) = platform::cursor() {
                self.update_selection(point, down);
            } else if !down {
                self.cancel_selection();
            }
        }
        self.was_down = down;
    }

    pub(super) fn is_blank(&self, point: Point) -> bool {
        selectable_blank(
            point,
            &self.row_bounds,
            self.surface.hit(point) || platform::desktop_blank(point),
        )
    }
}

fn selectable_blank(point: Point, row_bounds: &[Rect], desktop_blank: bool) -> bool {
    desktop_blank && !row_bounds.iter().any(|bounds| bounds.contains(point))
}

fn modifier(key: u16) -> bool {
    unsafe { windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(i32::from(key)) < 0 }
}

fn selection_rect(start: Point, end: Point) -> Rect {
    Rect {
        x: start.x.min(end.x),
        y: start.y.min(end.y),
        w: (start.x - end.x).abs().max(1),
        h: (start.y - end.y).abs().max(1),
    }
}

fn intersects(a: Rect, b: Rect) -> bool {
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

fn desktop_bounds(screens: &[Screen]) -> Rect {
    let mut x = i32::MAX;
    let mut y = i32::MAX;
    let mut right = i32::MIN;
    let mut bottom = i32::MIN;
    for screen in screens {
        x = x.min(screen.work.x);
        y = y.min(screen.work.y);
        right = right.max(screen.work.x + screen.work.w);
        bottom = bottom.max(screen.work.y + screen.work.h);
    }
    Rect {
        x,
        y,
        w: right.saturating_sub(x),
        h: bottom.saturating_sub(y),
    }
}

fn path_key(path: &Path) -> String {
    path.as_os_str().to_string_lossy().to_lowercase()
}

fn stays_on_desktop(icon: &DesktopIcon, grouped: &HashSet<String>) -> bool {
    icon.file
        .as_deref()
        .is_none_or(|path| !grouped.contains(&path_key(path)))
}

fn managed_origin(layout: &Layout, screens: &[Screen], icon: &DesktopIcon) -> Point {
    layout
        .desktop_positions
        .get(&path_key(&icon.parsing_name))
        .filter(|_| {
            layout
                .icon_slots
                .get(&path_key(&icon.parsing_name))
                .is_none_or(|slot| screens.iter().any(|s| s.id == slot.monitor))
        })
        .and_then(|&point| {
            screens
                .iter()
                .find(|screen| screen.work.contains(point))
                .map(|screen| screen.work.fit_origin(point, icon.cell))
        })
        .unwrap_or(icon.position)
}

#[cfg(test)]
fn desktop_grid_origin(native: &DesktopLayout, screen: &Screen) -> Point {
    grid_origin(native, screen, native.spacing)
}

fn grid_origin(native: &DesktopLayout, screen: &Screen, spacing: Point) -> Point {
    // Explorer's list origin includes the virtual-desktop offset. The visible
    // icon cells add a stable padding residue inside that list. Derive that
    // residue from the modal cell positions instead of from the first icon so
    // an empty first row or column cannot move the grid anchor.
    let mut x_residues = BTreeMap::<i32, usize>::new();
    let mut y_residues = BTreeMap::<i32, usize>::new();
    let local = native
        .icons
        .iter()
        .any(|icon| screen.work.contains(icon.position));
    for icon in native
        .icons
        .iter()
        .filter(|icon| !local || screen.work.contains(icon.position))
    {
        *x_residues
            .entry((icon.position.x - native.origin.x).rem_euclid(spacing.x))
            .or_default() += 1;
        *y_residues
            .entry((icon.position.y - native.origin.y).rem_euclid(spacing.y))
            .or_default() += 1;
    }
    let residue = |values: &BTreeMap<i32, usize>| {
        values
            .iter()
            .max_by_key(|(value, count)| (**count, -**value))
            .map_or(0, |(value, _)| *value)
    };
    Point {
        x: native.origin.x + residue(&x_residues),
        y: native.origin.y + residue(&y_residues),
    }
}

fn grid_index(value: i32, origin: i32, spacing: i32) -> i32 {
    ((value - origin) as f32 / spacing as f32).round() as i32
}

fn ceil_div(value: i32, divisor: i32) -> i32 {
    let quotient = value.div_euclid(divisor);
    if value.rem_euclid(divisor) == 0 {
        quotient
    } else {
        quotient + 1
    }
}

fn grid_limits(screen: &Screen, origin: Point, spacing: Point, cell: Rect) -> (i32, i32, i32, i32) {
    (
        ceil_div(screen.work.x - origin.x, spacing.x),
        (screen.work.x + screen.work.w - cell.w - origin.x).div_euclid(spacing.x),
        ceil_div(screen.work.y - origin.y, spacing.y),
        (screen.work.y + screen.work.h - cell.h - origin.y).div_euclid(spacing.y),
    )
}

fn grid_point(origin: Point, spacing: Point, column: i32, row: i32) -> Point {
    Point {
        x: origin.x + column * spacing.x,
        y: origin.y + row * spacing.y,
    }
}

/// Computed once per work area. Each grid has its own occupancy even when
/// monitors have equal local coordinates or are above the primary display.
struct Grid<'a> {
    screen: &'a Screen,
    origin: Point,
    spacing: Point,
    occupied: HashSet<(i32, i32)>,
}

impl<'a> Grid<'a> {
    fn new(native: &DesktopLayout, screen: &'a Screen) -> Self {
        let mut metrics = native.spacing;
        // Explorer can round the reported DIP spacing up while positioning
        // individual rows one physical pixel closer. Sample adjacent cells.
        let measure = |axis: fn(Point) -> i32, nominal: i32| {
            let mut coords: Vec<_> = native
                .icons
                .iter()
                .filter(|icon| screen.work.contains(icon.position))
                .map(|icon| axis(icon.position))
                .collect();
            coords.sort_unstable();
            coords.dedup();
            let mut freq = BTreeMap::new();
            for pair in coords.windows(2) {
                let d = pair[1] - pair[0];
                if (d - nominal).abs() <= 2 && d > 0 {
                    *freq.entry(d).or_insert(0usize) += 1;
                }
            }
            freq.into_iter()
                .filter(|(_, n)| *n >= 2)
                .max_by_key(|(_, n)| *n)
                .map_or(nominal, |(d, _)| d)
        };
        metrics.x = measure(|p| p.x, native.spacing.x);
        metrics.y = measure(|p| p.y, native.spacing.y);
        let origin = grid_origin(native, screen, metrics);
        Self {
            screen,
            origin,
            spacing: metrics,
            occupied: HashSet::new(),
        }
    }

    fn slot(&self, p: Point) -> (i32, i32) {
        (
            grid_index(p.x, self.origin.x, self.spacing.x),
            grid_index(p.y, self.origin.y, self.spacing.y),
        )
    }

    fn restore(&self, slot: &IconSlot, cell: Rect) -> Point {
        let (left, _, top, _) = grid_limits(self.screen, self.origin, self.spacing, cell);
        grid_point(
            self.origin,
            self.spacing,
            left + slot.column,
            top + slot.row,
        )
    }

    fn reserve(&mut self, requested: Point, cell: Rect) -> Option<(Point, IconSlot)> {
        let (left, right, top, bottom) = grid_limits(self.screen, self.origin, self.spacing, cell);
        if left > right || top > bottom {
            return None;
        }
        let (x, y) = self.slot(requested);
        let preferred = (x.clamp(left, right), y.clamp(top, bottom));
        let (col, row) = if !self.occupied.contains(&preferred) {
            preferred
        } else {
            let mut best = None;
            for row in top..=bottom {
                for col in left..=right {
                    if self.occupied.contains(&(col, row)) {
                        continue;
                    }
                    let distance = (col - preferred.0).abs() + (row - preferred.1).abs();
                    let candidate = (distance, row, col);
                    if best.is_none_or(|prev| candidate < prev) {
                        best = Some(candidate);
                    }
                }
            }
            let (_, row, col) = best?;
            (col, row)
        };
        self.occupied.insert((col, row));
        Some((
            grid_point(self.origin, self.spacing, col, row),
            IconSlot {
                monitor: self.screen.id.clone(),
                column: col - left,
                row: row - top,
            },
        ))
    }
}

fn save_slot(layout: &mut Layout, icon: &DesktopIcon, point: Point, slot: IconSlot) {
    let key = path_key(&icon.parsing_name);
    if point == icon.position {
        layout.desktop_positions.remove(&key);
        layout.icon_slots.remove(&key);
    } else {
        layout.desktop_positions.insert(key.clone(), point);
        layout.icon_slots.insert(key, slot);
    }
}

#[cfg(test)]
fn nearest_free_desktop_position(
    native: &DesktopLayout,
    screen: &Screen,
    requested: Point,
    cell: Rect,
    occupied: &HashSet<(i32, i32)>,
) -> Point {
    let mut grid = Grid::new(native, screen);
    grid.occupied.clone_from(occupied);
    grid.reserve(requested, cell).unwrap().0
}

impl Controller {
    pub(super) fn selecting(&self) -> bool {
        self.shell
            .layer
            .as_ref()
            .is_some_and(|layer| layer.selection_start.is_some())
    }

    pub(super) fn selected_files(&self, path: &Path) -> Vec<PathBuf> {
        if let Some(layer) = &self.shell.layer {
            if layer.selected.contains(path) {
                return layer.selected.iter().cloned().collect();
            }
        }
        vec![path.to_owned()]
    }

    pub(super) fn captured_drag(&self, id: Id) -> bool {
        if id == 0 {
            self.shell
                .layer
                .as_ref()
                .is_some_and(|layer| layer.surface.has_capture())
        } else {
            self.widgets
                .get(&id)
                .and_then(|widget| widget.surface.as_ref())
                .is_some_and(DesktopSurface::has_capture)
        }
    }

    pub(super) fn managed_desktop_blank(&self, point: Point) -> bool {
        self.shell.layer.as_ref().map_or_else(
            || platform::desktop_blank(point),
            |layer| layer.is_blank(point),
        )
    }

    pub(super) fn desktop_drop_area(&self, point: Point, from_desktop: bool) -> bool {
        self.screens
            .iter()
            .any(|screen| screen.work.contains(point))
            && self.shell.layer.as_ref().is_some_and(|layer| {
                layer.ui.window().is_visible()
                    && if from_desktop {
                        layer.surface.hit(point) || platform::desktop_blank(point)
                    } else {
                        layer.is_blank(point)
                    }
            })
    }

    pub(super) fn desktop_drag_from_box(&self, item: &Item) -> Option<DesktopDrag> {
        let icon = self.shell.layout.as_ref()?.icons.iter().find(|icon| {
            icon.file
                .as_ref()
                .is_some_and(|file| file.as_os_str().eq_ignore_ascii_case(item.path.as_os_str()))
        })?;
        Some(DesktopDrag {
            name: icon.parsing_name.clone(),
            offset: Point {
                x: icon.cell.w / 2,
                y: icon.cell.h / 2,
            },
        })
    }

    pub(super) fn place_desktop_icon(
        &mut self,
        drag: &DesktopDrag,
        release: Point,
        from_box: Option<&[PathBuf]>,
    ) -> Result<(), PlatformError> {
        if self.read_only {
            return Ok(());
        }
        let Some(icon) = self.shell.layout.as_ref().and_then(|layout| {
            layout
                .icons
                .iter()
                .find(|icon| icon.parsing_name == drag.name)
        }) else {
            return Ok(());
        };
        let Some(screen) = self
            .screens
            .iter()
            .find(|screen| screen.work.contains(release))
        else {
            return Ok(());
        };
        let native = self.shell.layout.as_ref().unwrap();
        let mut grid = Grid::new(native, screen);
        let layer = self.shell.layer.as_ref();
        let mut next = self.layout.clone();
        let mut returning = HashSet::new();
        if let Some(paths) = from_box {
            // A desktop drop reserves the entire group first. Unavailable or
            // archived entries must not leave behind partially changed pins.
            let wanted = paths.iter().map(|p| path_key(p)).collect::<HashSet<_>>();
            let mut remaining = wanted.clone();
            for item in &self.snapshot.desktop.entries {
                if !remaining.remove(&path_key(&item.path)) {
                    continue;
                }
                if item.archived.is_some() || item.hidden && !self.layout.options.hidden {
                    self.notice("所选项目包含归档或隐藏文件，无法整组放回桌面", true);
                    return Ok(());
                }
                next.pins.insert(item.assignment_key().into_owned(), 0);
            }
            let mut missing = wanted;
            for other in &native.icons {
                if other
                    .file
                    .as_ref()
                    .is_some_and(|p| missing.remove(&path_key(p)))
                {
                    returning.insert(&other.parsing_name);
                }
            }
            if !remaining.is_empty() || !missing.is_empty() || !returning.contains(&drag.name) {
                self.notice("所选图标已变化，请刷新后重试", true);
                return Ok(());
            }
        }
        let multi = if from_box.is_some() {
            returning.len() > 1
        } else {
            layer.is_some_and(|l| l.selected.len() > 1 && l.selected.contains(&drag.name))
        };
        let moving = |other: &DesktopIcon| {
            other.parsing_name == drag.name
                || (multi
                    && if from_box.is_some() {
                        returning.contains(&other.parsing_name)
                    } else {
                        layer.is_some_and(|l| l.selected.contains(&other.parsing_name))
                    })
        };
        for other in native.icons.iter().filter(|i| !moving(i)) {
            if !layer.is_some_and(|l| l.by_path.contains_key(&other.parsing_name)) {
                continue;
            }
            let p = managed_origin(&self.layout, &self.screens, other);
            if screen.work.contains(p) {
                grid.occupied.insert(grid.slot(p));
            }
        }
        let start = managed_origin(&self.layout, &self.screens, icon);
        let delta = Point {
            x: release.x - drag.offset.x - start.x,
            y: release.y - drag.offset.y - start.y,
        };
        for other in std::iter::once(icon).chain(
            native
                .icons
                .iter()
                .filter(|i| multi && moving(i) && i.parsing_name != drag.name),
        ) {
            // Box contents need not have adjacent Explorer coordinates. Reserve
            // nearby free cells at the drop point, while an actual desktop
            // selection retains its relative offsets.
            let p = if from_box.is_some() {
                start
            } else {
                managed_origin(&self.layout, &self.screens, other)
            };
            let requested = screen.work.fit_origin(
                Point {
                    x: p.x + delta.x,
                    y: p.y + delta.y,
                },
                other.cell,
            );
            let Some((point, slot)) = grid.reserve(requested, other.cell) else {
                self.notice("此屏幕没有足够的空位，图标保持原位", true);
                return Ok(());
            };
            save_slot(&mut next, other, point, slot);
        }
        if let Err(message) = next.validate() {
            self.notice(message, true);
            return Ok(());
        }
        if next != self.layout {
            self.layout = next;
            if from_box.is_some() {
                self.invalidate_move();
                self.rebuild()?;
                self.notice("已将项目放回桌面", false);
            } else {
                self.refresh_desktop_layer()?;
            }
            self.save_later();
        }
        Ok(())
    }

    pub(super) fn normalize_desktop_positions(&mut self) {
        let Some(native) = self.shell.layout.as_ref() else {
            return;
        };
        if self.layout.desktop_positions.is_empty() {
            return;
        }
        let grouped = self.grouped_paths();
        let mut next = self.layout.clone();
        let mut grids: Vec<_> = self.screens.iter().map(|s| Grid::new(native, s)).collect();
        let mut displaced = Vec::new();
        for icon in native
            .icons
            .iter()
            .filter(|i| stays_on_desktop(i, &grouped))
        {
            let key = path_key(&icon.parsing_name);
            let old = next.desktop_positions.get(&key).copied();
            let saved = next.icon_slots.get(&key);
            let screen = if let Some(slot) = saved {
                grids.iter().position(|g| g.screen.id == slot.monitor)
            } else {
                old.and_then(|p| grids.iter().position(|g| g.screen.work.contains(p)))
            };
            if let (Some(index), Some(point)) = (screen, old) {
                let target = saved.map_or(point, |slot| grids[index].restore(slot, icon.cell));
                displaced.push((index, icon, target));
            } else if let Some(grid) = grids
                .iter_mut()
                .find(|g| g.screen.work.contains(icon.position))
            {
                grid.occupied.insert(grid.slot(icon.position));
            }
        }
        for (index, icon, point) in displaced {
            if let Some((position, slot)) = grids[index].reserve(point, icon.cell) {
                let key = path_key(&icon.parsing_name);
                if next.icon_slots.contains_key(&key) {
                    // A reduced work area may temporarily displace the icon.
                    // Keep the preferred grid column and row for resolution recovery.
                    next.desktop_positions.insert(key, position);
                } else {
                    save_slot(&mut next, icon, position, slot);
                }
            }
        }
        if next != self.layout && next.validate().is_ok() {
            self.layout = next;
            self.save_later();
        }
    }

    fn grouped_paths(&self) -> HashSet<String> {
        self.layout
            .cards
            .iter()
            .filter(|card| card.visible && card.kind == Kind::Desktop)
            .filter_map(|card| self.groups.get(&card.id))
            .flat_map(|group| group.items.iter())
            .map(|(item, _)| path_key(&item.path))
            .collect()
    }

    pub(super) fn wants_desktop_layer(&self) -> bool {
        !self.preview
            && self.host_connected
            && !self.read_only
            && !self.hidden
            && self.shell.competing != Some(true)
            && self
                .layout
                .cards
                .iter()
                .any(|card| card.visible && card.kind == Kind::Desktop)
    }

    pub(super) fn desktop_layout_received(
        &mut self,
        result: Result<DesktopLayout, &'static str>,
    ) -> Result<(), PlatformError> {
        self.shell.reading_layout = false;
        if !self.wants_desktop_layer() || !self.showing {
            return Ok(());
        }
        match result {
            Ok(layout) => {
                if self.shell.hiding_native && !self.shell.switching_native && layout.native_visible
                {
                    // Explorer may have restarted or recreated its view.
                    self.shell.hiding_native = false;
                }
                if self.shell.layout.as_ref() == Some(&layout) {
                    return Ok(());
                }
                self.images.set_shell_items(&layout);
                let names = layout
                    .icons
                    .iter()
                    .map(|icon| icon.parsing_name.as_path())
                    .collect();
                self.images.retain_desktop_icons(&names, layout.size);
                self.shell.layout = Some(layout);
                self.normalize_desktop_positions();
                self.refresh_desktop_layer()?;
            }
            Err(message) => {
                self.shell.gesture_icons = GestureIcons::Idle;
                self.shell.layer = None;
                self.shell.layout = None;
                self.images.drop_desktop_assets();
                self.shell.dirty_images.clear();
                self.next_desktop_icon_refresh = None;
                self.shell.next_layout = Some(Instant::now() + Duration::from_secs(2));
                self.sync_native_visibility(false, Instant::now());
                self.notice(message, true);
            }
        }
        Ok(())
    }

    pub(super) fn apply_desktop_images(&mut self) {
        let Some(layer) = self.shell.layer.as_ref() else {
            self.shell.dirty_images.clear();
            return;
        };
        let Some(layout) = self.shell.layout.as_ref() else {
            return;
        };
        for path in self.shell.dirty_images.drain() {
            let Some(&row) = layer.by_path.get(&path) else {
                continue;
            };
            let Some(mut tile) = layer.tiles.row_data(row) else {
                continue;
            };
            let mut changed = false;
            if let Some(icon) = self.images.desktop_icon(&path, layout.size) {
                if !tile.file.has_icon || tile.file.icon != icon {
                    tile.file.icon = icon;
                    tile.file.has_icon = true;
                    changed = true;
                }
            }
            if !tile.has_caption {
                if let Some(caption) = self.images.desktop_label(
                    &path,
                    tile.file.name.as_str(),
                    &layout.font,
                    layout.font_size,
                    tile.extent,
                    tile.caption_height,
                ) {
                    tile.caption = caption;
                    tile.has_caption = true;
                    changed = true;
                }
            }
            if changed {
                layer.tiles.set_row_data(row, tile);
            }
        }
    }

    pub(super) fn refresh_desktop_layer(&mut self) -> Result<(), PlatformError> {
        if !self.wants_desktop_layer() || !self.showing {
            self.images.drop_desktop_assets();
            self.shell.layer = None;
            self.shell.layout = None;
            self.shell.next_layout = None;
            return Ok(());
        }
        let Some(layout) = self.shell.layout.as_ref() else {
            return Ok(());
        };
        let grouped = self.grouped_paths();
        let bounds = desktop_bounds(&self.screens);
        let entries: Vec<_> = layout
            .icons
            .iter()
            .filter(|icon| stays_on_desktop(icon, &grouped))
            .map(|icon| {
                let image = self.images.desktop_icon(&icon.parsing_name, layout.size);
                let caption_height = icon
                    .cell
                    .h
                    .saturating_sub(layout.size)
                    .max(layout.font_size + 2);
                let caption = self.images.desktop_label(
                    &icon.parsing_name,
                    &icon.name,
                    &layout.font,
                    layout.font_size,
                    icon.cell.w,
                    caption_height,
                );
                let position = managed_origin(&self.layout, &self.screens, icon);
                let row = DesktopTile {
                    left: position.x,
                    top: position.y,
                    size: layout.size.min(icon.cell.w),
                    extent: icon.cell.w,
                    caption_height,
                    has_caption: caption.is_some(),
                    caption: caption.unwrap_or_default(),
                    file: FileTile {
                        name: icon.name.as_str().into(),
                        has_icon: image.is_some(),
                        icon: image.unwrap_or_default(),
                        ..Default::default()
                    },
                };
                (icon.parsing_name.clone(), row)
            })
            .collect();
        if self.shell.layer.is_none() {
            let mut layer = Overlay::new(self.io.tx.clone())?;
            layer.device = self
                .shell
                .device
                .take()
                .or_else(|| Some(crate::surface::SelectionDevice::start()));
            self.shell.layer = Some(layer);
        }
        let layer = self.shell.layer.as_mut().unwrap();
        if layer.canvas != bounds {
            if layer.selection_band.take().is_some() {
                layer.device = Some(crate::surface::SelectionDevice::start());
            }
            layer.band_attempted = false;
            layer.canvas = bounds;
        }
        layer.ui.set_desktop_font(layout.font.as_str().into());
        layer.ui.set_desktop_font_size(layout.font_size);
        let paths = entries
            .iter()
            .map(|(path, _)| path.clone())
            .collect::<Vec<_>>();
        layer.row_bounds = entries
            .iter()
            .map(|(_, tile)| Rect {
                x: tile.left,
                y: tile.top,
                w: tile.extent,
                h: tile.size + tile.caption_height + 3,
            })
            .collect();
        layer.content_bounds = layer
            .row_bounds
            .iter()
            .filter_map(|rect| {
                let x = rect.x.max(bounds.x);
                let y = rect.y.max(bounds.y);
                let w = (rect.x + rect.w).min(bounds.x + bounds.w) - x;
                let h = (rect.y + rect.h).min(bounds.y + bounds.h) - y;
                (w > 0 && h > 0).then_some(Rect { x, y, w, h })
            })
            .reduce(Rect::union)
            .unwrap_or(Rect {
                w: 1,
                h: 1,
                ..bounds
            });
        layer.set_bounds(layer.content_bounds);
        layer.sync_selection();
        if *layer.rows.borrow() != paths {
            layer.cancel_selection();
            let known: HashSet<_> = paths.iter().collect();
            layer.selected.retain(|path| known.contains(path));
            layer.by_path = paths
                .iter()
                .cloned()
                .enumerate()
                .map(|(i, path)| (path, i))
                .collect();
            *layer.rows.borrow_mut() = paths;
            layer
                .tiles
                .set_vec(entries.into_iter().map(|(_, row)| row).collect::<Vec<_>>());
            layer.sync_selection();
        } else {
            for (index, (_, tile)) in entries.into_iter().enumerate() {
                if layer.tiles.row_data(index).as_ref() != Some(&tile) {
                    layer.tiles.set_row_data(index, tile);
                }
            }
        }
        Ok(())
    }

    pub(super) fn sync_native_visibility(&mut self, takeover: bool, now: Instant) {
        // Releasing the rendered layer on a double click must not relinquish
        // the worker's saved Explorer state. Normal hide and shutdown still do.
        let hide = takeover || self.desktop_blanked();
        if self.preview || self.shell.switching_native || hide == self.shell.hiding_native {
            return;
        }
        if self.shell.retry_native.is_some_and(|retry| now < retry) {
            return;
        }
        self.shell.switching_native = true;
        self.send(Job::DesktopVisibility(!hide));
    }

    pub(super) fn desktop_visibility_received(
        &mut self,
        visible: bool,
        result: Result<(), &'static str>,
    ) {
        self.shell.switching_native = false;
        if let Err(message) = result {
            self.shell.retry_native = Some(Instant::now() + Duration::from_secs(3));
            self.notice(message, true);
            if !visible {
                if let Some(layer) = self.shell.layer.as_mut() {
                    layer.hide();
                }
            }
        } else {
            self.shell.hiding_native = !visible;
            self.shell.retry_native = None;
        }
        if self.hidden || !self.showing {
            self.sync_native_visibility(false, Instant::now());
        }
    }

    pub(super) fn tick_desktop_layer(
        &mut self,
        now: Instant,
        check_screen: bool,
    ) -> Result<(), PlatformError> {
        if self.preview || !self.host_connected || self.read_only {
            return Ok(());
        }
        if !self.showing
            || !self
                .layout
                .cards
                .iter()
                .any(|c| c.visible && c.kind == Kind::Desktop)
        {
            self.shell.events = None;
            self.shell.device = None;
            if self.showing {
                self.shell.gesture_icons = GestureIcons::Idle;
            } else if check_screen && !self.shell.switching_native {
                // Explorer can replace its list while the overlay and its
                // event subscription are gone. Use the existing monitor tick.
                if let GestureIcons::Hidden { list } = &mut self.shell.gesture_icons {
                    let current = crate::surface::desktop_list() as isize;
                    if current != 0 && *list != current {
                        *list = current;
                        self.shell.hiding_native = false;
                    }
                }
            }
            if self.shell.competing.take() == Some(true) {
                self.panel.global::<Desk>().set_external_desktop(false);
            }
            self.sync_native_visibility(false, now);
            return Ok(());
        }
        if check_screen || self.shell.competing.is_none() {
            let busy = crate::surface::competing_desktop();
            if self.shell.competing != Some(busy) {
                let resumed = self.shell.competing == Some(true);
                self.shell.competing = Some(busy);
                self.panel.global::<Desk>().set_external_desktop(busy);
                self.shell.next_layout = None;
                if busy {
                    self.shell.layer = None;
                    self.shell.layout = None;
                    self.images.drop_desktop_assets();
                    self.notice(
                        "检测到其他桌面整理程序。收纳盒仍可用，退出另一程序后自动接管图标。",
                        true,
                    );
                } else if resumed && self.ready {
                    self.notice("已恢复桌面图标管理", false);
                }
            }
        }
        let wants = self.wants_desktop_layer()
            && self.showing
            && self.desktop_scanned
            && !self.widgets.values().any(|w| w.unavailable);
        if !wants {
            self.shell.events = None;
        } else {
            if check_screen
                && self
                    .shell
                    .events
                    .as_ref()
                    .is_some_and(|events| !events.current())
            {
                self.shell.events = None;
                self.shell.next_layout = None;
            }
            if self.shell.events.is_none() && (check_screen || self.shell.next_layout.is_none()) {
                self.shell.events = crate::shell_icons::events::ViewEvents::observe();
            }
            if self
                .shell
                .events
                .as_mut()
                .is_some_and(|events| events.changed(now))
            {
                self.shell.next_layout = None;
            }
        }
        if wants
            && self.drag.is_none()
            && !self.shell.reading_layout
            && self.shell.next_layout.is_none_or(|time| time <= now)
            && !self.selecting()
        {
            if self.shell.layer.is_none() && self.shell.device.is_none() {
                self.shell.device = Some(crate::surface::SelectionDevice::start());
            }
            self.shell.reading_layout = self.io.shell_reads.try_send(()).is_ok();
            self.shell.next_layout =
                Some(now + Duration::from_secs(if self.shell.events.is_some() { 60 } else { 5 }));
        }
        if wants && self.shell.layer.is_none() && self.shell.layout.is_some() {
            self.refresh_desktop_layer()?;
        }
        let mut takeover = false;
        if let Some(layer) = self.shell.layer.as_mut() {
            if wants && self.shell.retry_native.is_none_or(|retry| now >= retry) {
                // Keep the real desktop visible during cold extraction. An
                // unresponsive Shell extension cannot delay the switch forever.
                if layer.surface.hwnd().is_null()
                    && !self.shell.hiding_native
                    && now.saturating_duration_since(layer.prepared_at) < Duration::from_secs(2)
                    && layer
                        .tiles
                        .iter()
                        .any(|tile| !tile.file.has_icon || !tile.has_caption)
                {
                    return Ok(());
                }
                if !layer.ui.window().is_visible() {
                    layer.ui.show()?;
                }
                if self.drag.is_none() {
                    layer.poll_selection();
                } else if layer.selection_start.is_some() {
                    layer.cancel_selection();
                }
                // Defer hover changes while rubber-banding. DWM only needs the
                // band geometry, never a full icon surface on the critical path.
                takeover = (layer.selection_start.is_some()
                    && !check_screen
                    && !layer.surface.hwnd().is_null())
                    || layer.surface.present(layer.bounds, 1., check_screen);
                if takeover {
                    layer.present_selection();
                } else {
                    layer.selection_band = None;
                    layer.band_attempted = false;
                }
            } else if layer.ui.window().is_visible() {
                layer.hide();
            }
        }
        if let GestureIcons::Resuming { until } = self.shell.gesture_icons {
            if self.shell.layer.is_none()
                && now < until
                && self.wants_desktop_layer()
                && !self.widgets.values().any(|w| w.unavailable)
            {
                return Ok(());
            }
            self.shell.gesture_icons = GestureIcons::Idle;
        }
        self.sync_native_visibility(takeover, now);
        Ok(())
    }

    pub(super) fn desktop_item(
        &mut self,
        action: &str,
        name: &Path,
        point: Point,
    ) -> Result<(), PlatformError> {
        // Input can arrive during the short interval between the visibility
        // request and Explorer acknowledging FWF_NOICONS. The replacement
        // layer is already authoritative once it has a layout and rows, so do
        // not drop the initial drag event while that acknowledgement is in
        // flight.
        if self.busy || !self.showing || !self.wants_desktop_layer() {
            return Ok(());
        }
        let Some(layer) = self.shell.layer.as_ref() else {
            return Ok(());
        };
        if !layer.ui.window().is_visible() || !layer.rows.borrow().iter().any(|path| path == name) {
            return Ok(());
        }
        let icon = self
            .shell
            .layout
            .as_ref()
            .and_then(|layout| layout.icons.iter().find(|icon| icon.parsing_name == name));
        match (action, icon) {
            ("drag", Some(icon)) => {
                use windows_sys::Win32::UI::Input::KeyboardAndMouse::{VK_CONTROL, VK_SHIFT};
                let toggle = modifier(VK_CONTROL);
                let extend = modifier(VK_SHIFT);
                let origin = managed_origin(&self.layout, &self.screens, icon);
                if let Some(layer) = self.shell.layer.as_mut() {
                    layer.cancel_selection();
                    if toggle || extend || !layer.selected.contains(name) {
                        layer.select(name, toggle, extend);
                    }
                }
                if toggle || extend {
                    return Ok(());
                }
                let item = icon
                    .file
                    .as_ref()
                    .and_then(|path| {
                        self.snapshot.desktop.entries.iter().find(|item| {
                            item.path.as_os_str().eq_ignore_ascii_case(path.as_os_str())
                        })
                    })
                    .cloned()
                    .unwrap_or_else(|| Item {
                        // Virtual Shell items such as Recycle Bin do not have a
                        // filesystem path. Their parsing name is still a stable
                        // identity for desktop positioning and icon extraction.
                        path: icon.file.clone().unwrap_or_else(|| name.to_owned()),
                        name: icon.name.clone(),
                        directory: false,
                        hidden: false,
                        linked: false,
                        archived: None,
                        shared: false,
                        modified: None,
                        bytes: None,
                    });
                {
                    let screen = self
                        .screens
                        .iter()
                        .find(|screen| screen.work.contains(point))
                        .unwrap_or_else(|| selected(&self.screens, ""));
                    let bounds = self
                        .shell
                        .layer
                        .as_ref()
                        .map(|layer| layer.bounds)
                        .unwrap_or_default();
                    self.drag = Some(Drag {
                        id: 0,
                        handle: Handle::File(item, Vec::new()),
                        start: point,
                        bounds,
                        initial_scale: screen.scale,
                        original: None,
                        active: false,
                        target: None,
                        desktop: Some(DesktopDrag {
                            name: name.to_owned(),
                            offset: Point {
                                x: point.x - origin.x,
                                y: point.y - origin.y,
                            },
                        }),
                    });
                }
            }
            ("open", Some(icon)) => self.request(Job::OpenDesktopItem(icon.parsing_name.clone())),
            ("menu", Some(icon)) => {
                if !self
                    .shell
                    .layer
                    .as_ref()
                    .is_some_and(|layer| layer.selected.contains(name))
                {
                    if let Some(layer) = self.shell.layer.as_mut() {
                        layer.select(name, false, false);
                    }
                }
                let hwnd = self
                    .shell
                    .layer
                    .as_ref()
                    .map(|layer| layer.surface.hwnd() as isize)
                    .unwrap_or_default();
                let outcome = crate::shell_menu::open_desktop(hwnd, &icon.parsing_name, point);
                self.shell.gesture.reset(platform::left_button_down());
                if let Err(message) = outcome {
                    self.notice(message, true);
                }
            }
            _ => (),
        }
        Ok(())
    }
}

#[test]
fn grouping_suppresses_only_the_matching_shell_identity() {
    use crate::shell_icons::DesktopIcon;
    let file = |path: &str| DesktopIcon {
        pidl: None,
        name: "同名快捷方式".into(),
        parsing_name: path.into(),
        file: Some(path.into()),
        position: Point { x: 200, y: -70 },
        cell: Rect {
            x: 200,
            y: -70,
            w: 95,
            h: 127,
        },
    };
    let public = file(r"C:\Users\Public\Desktop\同名快捷方式.lnk");
    let personal = file(r"C:\Users\Me\Desktop\同名快捷方式.lnk");
    let system = DesktopIcon {
        pidl: None,
        name: "回收站".into(),
        parsing_name: "::{645FF040-5081-101B-9F08-00AA002F954E}".into(),
        file: None,
        position: Point { x: 12, y: 40 },
        cell: Rect {
            x: 12,
            y: 40,
            w: 95,
            h: 127,
        },
    };
    let mut grouped = HashSet::from([path_key(public.file.as_deref().unwrap())]);
    assert!(!stays_on_desktop(&public, &grouped));
    assert!(stays_on_desktop(&personal, &grouped));
    assert!(stays_on_desktop(&system, &grouped));
    grouped.clear();
    assert!(stays_on_desktop(&public, &grouped));
    assert_eq!(public.position, Point { x: 200, y: -70 });
}

#[test]
fn managed_icon_hit_is_neither_a_box_selection_start_nor_desktop_blank() {
    let icon = Rect {
        x: 100,
        y: 80,
        w: 92,
        h: 125,
    };
    assert!(!selectable_blank(Point { x: 120, y: 100 }, &[icon], true));
    assert!(selectable_blank(Point { x: 205, y: 100 }, &[icon], true));
    assert!(!selectable_blank(Point { x: 205, y: 100 }, &[icon], false));
}

#[test]
fn shell_loss_cancels_pending_pixels_and_recovers_the_current_icon_size_without_moving_files() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let (send, images) = std::sync::mpsc::channel();
    c.images = Images::new(send, false);
    c.preview = false;
    c.host_connected = true;
    c.screens = vec![Screen::default()];
    let saved = c.layout.clone();
    let path = PathBuf::from("::{isolated}");
    let data = |size| DesktopLayout {
        icons: vec![DesktopIcon {
            pidl: None,
            name: "系统对象".into(),
            parsing_name: path.clone(),
            file: None,
            position: Point::default(),
            cell: Rect {
                x: 0,
                y: 0,
                w: 128,
                h: 148,
            },
        }],
        origin: Point::default(),
        size,
        spacing: Point { x: 128, y: 160 },
        font: "Segoe UI".into(),
        font_size: 15,
        native_visible: true,
    };
    c.desktop_layout_received(Ok(data(48))).unwrap();
    let old = images.try_recv().unwrap();
    let caption = images.try_recv().unwrap();
    assert_eq!(old.1, crate::worker::Asset::DesktopIcon(48));
    assert!(images.try_recv().is_err());
    c.shell.dirty_images.insert(path.clone());
    c.desktop_layout_received(Err("测试暂时断开")).unwrap();
    assert!(c.shell.layer.is_none());
    assert!(c.shell.next_layout.is_some() && c.shell.dirty_images.is_empty());
    assert_eq!(old.2.strong_count(), 0);
    assert_eq!(caption.2.strong_count(), 0);
    assert_eq!(c.layout, saved);
    c.desktop_layout_received(Ok(data(48))).unwrap();
    let replacement = images.try_recv().unwrap();
    let _caption = images.try_recv().unwrap();
    assert!(!c.images.complete(
        (old.0, old.1),
        &old.2,
        Some(image::RgbaImage::new(48, 48)),
        false
    ));
    assert_eq!(replacement.2.strong_count(), 1);
    c.desktop_layout_received(Ok(data(96))).unwrap();
    let recent = images.try_recv().unwrap();
    assert_eq!(recent.1, crate::worker::Asset::DesktopIcon(96));
    assert_eq!(replacement.2.strong_count(), 0);
    assert!(c.images.complete(
        (recent.0, recent.1),
        &recent.2,
        Some(image::RgbaImage::new(96, 96)),
        false
    ));
    c.shell.dirty_images.insert(path);
    c.apply_desktop_images();
    let tile = c.shell.layer.as_ref().unwrap().tiles.row_data(0).unwrap();
    assert_eq!(tile.size, 96);
    assert!(tile.file.has_icon);
    assert_eq!(tile.file.icon.size().width, 96);
    assert_eq!(c.layout, saved);
}

#[test]
fn managed_drop_keeps_its_position_across_refresh_and_layout_reload() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.preview = false;
    c.host_connected = true;
    c.screens = vec![
        Screen::default(),
        Screen {
            id: "left".into(),
            work: Rect {
                x: -1920,
                y: -80,
                w: 1920,
                h: 1000,
            },
            primary: false,
            scale: 1.25,
        },
    ];
    let name: PathBuf = "::{645FF040-5081-101B-9F08-00AA002F954E}".into();
    let original = Point { x: 96, y: 0 };
    let native = DesktopLayout {
        icons: vec![DesktopIcon {
            pidl: None,
            name: "回收站".into(),
            parsing_name: name.clone(),
            file: None,
            position: original,
            cell: Rect {
                x: original.x,
                y: original.y,
                w: 96,
                h: 110,
            },
        }],
        origin: Point { x: 0, y: 0 },
        size: 48,
        spacing: Point { x: 96, y: 128 },
        font: "Segoe UI".into(),
        font_size: 15,
        native_visible: false,
    };
    c.layout
        .desktop_positions
        .insert(path_key(&name), Point { x: 123, y: 77 });
    c.desktop_layout_received(Ok(native)).unwrap();
    assert_eq!(
        c.layout.desktop_positions.get(&path_key(&name)),
        Some(&Point { x: 96, y: 128 })
    );
    let drag = DesktopDrag {
        name,
        offset: Point { x: 32, y: 16 },
    };
    c.place_desktop_icon(&drag, Point { x: -339, y: -19 }, None)
        .unwrap();
    let rect = || Rect {
        x: -384,
        y: 0,
        w: 96,
        h: 113,
    };
    assert_eq!(c.shell.layer.as_ref().unwrap().row_bounds[0], rect());
    assert_eq!(c.shell.layout.as_ref().unwrap().icons[0].position, original);
    assert!(c.layout.portable().desktop_positions.is_empty());
    c.layout = serde_json::from_str(&serde_json::to_string(&c.layout).unwrap()).unwrap();
    c.refresh_desktop_layer().unwrap();
    assert_eq!(c.shell.layer.as_ref().unwrap().row_bounds[0], rect());
    c.place_desktop_icon(&drag, Point { x: 112, y: 41 }, None)
        .unwrap();
    assert!(c.layout.desktop_positions.is_empty());
}

#[test]
fn desktop_drop_uses_a_fixed_explorer_grid_and_skips_occupied_slots() {
    let native = DesktopLayout {
        icons: Vec::new(),
        origin: Point { x: 100, y: 50 },
        size: 48,
        spacing: Point { x: 96, y: 128 },
        font: "Segoe UI".into(),
        font_size: 15,
        native_visible: false,
    };
    let screen = Screen {
        id: "primary".into(),
        work: Rect {
            x: 0,
            y: 0,
            w: 640,
            h: 640,
        },
        primary: true,
        scale: 1.,
    };
    let cell = Rect {
        x: 0,
        y: 0,
        w: 96,
        h: 110,
    };
    let requested = Point { x: 250, y: 190 };
    assert_eq!(
        nearest_free_desktop_position(&native, &screen, requested, cell, &HashSet::new()),
        Point { x: 292, y: 178 }
    );
    let occupied = HashSet::from([(2, 1)]);
    let replacement = nearest_free_desktop_position(&native, &screen, requested, cell, &occupied);
    assert_eq!(replacement, Point { x: 292, y: 50 });
    assert_eq!((replacement.x - native.origin.x) % native.spacing.x, 0);
    assert_eq!((replacement.y - native.origin.y) % native.spacing.y, 0);

    let native_with_padding = DesktopLayout {
        icons: vec![DesktopIcon {
            pidl: None,
            name: "示例".into(),
            parsing_name: "C:\\示例.lnk".into(),
            file: Some("C:\\示例.lnk".into()),
            position: Point { x: 17, y: 2 },
            cell,
        }],
        origin: Point { x: 0, y: -1440 },
        ..native
    };
    let empty_monitor = Screen {
        work: Rect {
            x: 1920,
            y: 0,
            w: 1920,
            h: 1080,
        },
        ..screen
    };
    assert_eq!(
        desktop_grid_origin(&native_with_padding, &empty_monitor),
        Point { x: 17, y: -1406 }
    );
}

#[cfg(test)]
#[path = "overlay_probe.rs"]
mod probe;
#[test]
fn selection_reversal_and_multi_drop_keep_sources_and_do_not_move_virtual_items() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.preview = false;
    c.host_connected = true;
    c.screens = vec![Screen::default()];
    let paths: Vec<_> = c
        .snapshot
        .desktop
        .entries
        .iter()
        .take(2)
        .map(|item| item.path.clone())
        .collect();
    c.layout = Layout::desktop_mode_default();
    let id = c.layout.add(Kind::Desktop).unwrap();
    c.rebuild().unwrap();
    let icons = paths
        .iter()
        .cloned()
        .chain([PathBuf::from("::{fixture}")])
        .enumerate()
        .map(|(i, path)| {
            let position = Point {
                x: 20 + i as i32 * 90,
                y: 10,
            };
            DesktopIcon {
                pidl: None,
                name: format!("row {i}"),
                file: (i < 2).then(|| path.clone()),
                parsing_name: path,
                position,
                cell: Rect {
                    x: position.x,
                    y: 10,
                    w: 78,
                    h: 92,
                },
            }
        })
        .collect();
    c.desktop_layout_received(Ok(DesktopLayout {
        icons,
        origin: Point::default(),
        spacing: Point { x: 90, y: 105 },
        size: 48,
        font: "Segoe UI".into(),
        font_size: 14,
        native_visible: true,
    }))
    .unwrap();
    let layer = c.shell.layer.as_mut().unwrap();
    let from = Point { x: 0, y: 0 };
    let to = Point { x: 290, y: 115 };
    layer.begin_selection(from, false);
    layer.update_selection(to, true);
    assert_eq!(layer.highlights.len(), 3);
    layer.update_selection(from, true);
    assert!(layer.highlights.is_empty());
    layer.update_selection(Point { x: 54, y: 70 }, false);
    assert_eq!(layer.selected.len(), 1);
    layer.begin_selection(to, true);
    layer.update_selection(Point { x: 104, y: 4 }, false);
    assert_eq!(layer.selected.len(), 3);
    let files = c.selected_files(&paths[0]);
    c.drop_files(id, files).unwrap();
    assert_eq!(c.layout.pins.len(), 2);
    assert_eq!(c.groups[&id].items.len(), 2);
    let layer = c.shell.layer.as_ref().unwrap();
    assert_eq!(&*layer.rows.borrow(), &[PathBuf::from("::{fixture}")]);
    assert!(c.layout.desktop_positions.is_empty());
    assert_eq!(c.snapshot.desktop.entries[0].path, paths[0]);
    let item = c.snapshot.desktop.entries[0].clone();
    let drag = c.desktop_drag_from_box(&item).unwrap();
    let old = c.layout.clone();
    let work = c.screens[0].work;
    c.screens[0].work = Rect {
        x: 200,
        y: 10,
        w: 78,
        h: 92,
    };
    c.place_desktop_icon(&drag, Point { x: 214, y: 21 }, Some(&paths))
        .unwrap();
    assert_eq!(
        c.layout, old,
        "occupied destination must preserve the box assignment"
    );
    c.screens[0].work = work;
    c.place_desktop_icon(
        &drag,
        Point { x: 378, y: 180 },
        Some(std::slice::from_ref(&item.path)),
    )
    .unwrap();
    assert_eq!(c.groups[&id].items.len(), 1);
    assert_eq!(c.layout.pins.get(item.assignment_key().as_ref()), Some(&0));
    c.drop_file(id, item.path.clone()).unwrap();
    let original = c.layout.clone();
    c.place_desktop_icon(
        &drag,
        Point { x: 378, y: 180 },
        Some(&[item.path.clone(), "stale".into()]),
    )
    .unwrap();
    assert_eq!(c.layout, original);
    c.place_desktop_icon(&drag, Point { x: 378, y: 180 }, Some(&paths))
        .unwrap();
    assert!(c.groups[&id].items.is_empty());
    assert!(c.layout.pins.values().all(|&target| target == 0));
    assert_eq!(c.layout.desktop_positions.len(), 2);
}

#[test]
fn smaller_work_area_repositions_the_icon_without_discarding_the_preferred_slot() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let full = Screen {
        id: "wide".into(),
        work: Rect {
            x: 0,
            y: 0,
            w: 1200,
            h: 900,
        },
        ..Screen::default()
    };
    let small = Screen {
        work: Rect {
            x: 0,
            y: 0,
            w: 320,
            h: 250,
        },
        ..full.clone()
    };
    c.screens = vec![full.clone()];
    c.preview = false;
    c.host_connected = true;
    let name = PathBuf::from("::{fixture}");
    let key = path_key(&name);
    c.desktop_layout_received(Ok(DesktopLayout {
        icons: vec![DesktopIcon {
            name: "示例".into(),
            parsing_name: name,
            file: None,
            pidl: None,
            position: Point::default(),
            cell: Rect {
                x: 0,
                y: 0,
                w: 92,
                h: 105,
            },
        }],
        origin: Point::default(),
        spacing: Point { x: 96, y: 128 },
        size: 60,
        font: "Segoe UI".into(),
        font_size: 14,
        native_visible: true,
    }))
    .unwrap();
    let preferred = IconSlot {
        monitor: full.id.clone(),
        column: 10,
        row: 5,
    };
    let point = Point { x: 960, y: 640 };
    c.layout.icon_slots.insert(key.clone(), preferred.clone());
    c.layout.desktop_positions.insert(key.clone(), point);
    for _ in 0..3 {
        c.update_screens(vec![small.clone()], false).unwrap();
        assert_eq!(c.layout.icon_slots[&key], preferred);
        assert_eq!(c.layout.desktop_positions[&key], Point { x: 192, y: 128 });
        c.update_screens(vec![full.clone()], false).unwrap();
        assert_eq!(c.layout.icon_slots[&key], preferred);
        assert_eq!(c.layout.desktop_positions[&key], point);
    }
}

#[test]
fn monitor_local_grid_measures_real_row_pitch_and_restores_on_relocation() {
    let mut icons = Vec::new();
    for (origin, pitch) in [
        (Point { x: -1000, y: 0 }, 127),
        (Point { x: 22, y: -1000 }, 128),
    ] {
        for i in 0..4 {
            let position = Point {
                x: origin.x,
                y: origin.y + i * pitch,
            };
            icons.push(DesktopIcon {
                pidl: None,
                name: String::new(),
                parsing_name: format!("v-{i}-{pitch}").into(),
                file: None,
                position,
                cell: Rect {
                    x: position.x,
                    y: position.y,
                    w: 94,
                    h: 108,
                },
            });
        }
    }
    let data = DesktopLayout {
        icons,
        origin: Point { x: -1000, y: -1000 },
        spacing: Point { x: 95, y: 128 },
        size: 60,
        font: "Segoe UI".into(),
        font_size: 15,
        native_visible: true,
    };
    let mut screen = Screen {
        id: "left".into(),
        work: Rect {
            x: -1000,
            y: 0,
            w: 1000,
            h: 950,
        },
        scale: 1.25,
        primary: false,
    };
    let mut left = Grid::new(&data, &screen);
    assert_eq!(left.spacing.y, 127);
    let cell = data.icons[0].cell;
    let (p, slot) = left.reserve(Point { x: -998, y: 251 }, cell).unwrap();
    assert_eq!(p, Point { x: -1000, y: 254 });
    assert_eq!((slot.column, slot.row), (0, 2));
    screen.work = Rect {
        x: 20,
        y: -1000,
        w: 1000,
        h: 950,
    };
    let right = Grid::new(&data, &screen);
    assert_eq!(right.spacing.y, 128);
    assert_eq!(right.restore(&slot, cell), Point { x: 22, y: -744 });
}
