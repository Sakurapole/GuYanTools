//! A Slint row number indexes one immutable group snapshot. Only the viewport
//! owns presentation data. The same snapshot resolves pointer events, too.
use super::{FileTile, Group, Images, Item};
use slint::{Model, ModelNotify, ModelTracker};
use std::{
    cell::{Cell, RefCell},
    collections::{BTreeSet, HashMap, HashSet},
    path::PathBuf,
    rc::Rc,
};

#[derive(Default)]
pub struct FileRows {
    items: Rc<Vec<(Item, String)>>,
    category: Option<String>,
    indices: Vec<usize>,
    tiles: RefCell<HashMap<usize, FileTile>>,
    // Indices belong only to this immutable row snapshot. Never attach picks
    // to cached icon tiles, which are recycled when they leave the viewport.
    picked: RefCell<BTreeSet<usize>>,
    anchor: Cell<Option<usize>>,
    notify: ModelNotify,
}

impl FileRows {
    pub(super) fn bind(current: &mut Rc<Self>, group: &Group, category: Option<&str>) {
        if Rc::ptr_eq(&current.items, &group.items) && current.category.as_deref() == category {
            return;
        }
        let mut rows = Self {
            items: group.items.clone(),
            category: category.map(str::to_owned),
            ..Default::default()
        };
        if let Some(name) = category {
            rows.indices = rows
                .items
                .iter()
                .enumerate()
                .filter_map(|(index, (_, tab))| (tab == name).then_some(index))
                .collect();
        }
        *current = Rc::new(rows);
    }

    pub fn get(&self, row: usize) -> Option<&Item> {
        let index = if self.category.is_some() {
            *self.indices.get(row)?
        } else {
            row
        };
        self.items.get(index).map(|(item, _)| item)
    }

    pub fn entries(&self) -> impl Iterator<Item = &Item> {
        (0..self.row_count()).map(|i| self.get(i).expect("row belongs to this snapshot"))
    }

    pub fn picked_paths(&self) -> Vec<PathBuf> {
        self.picked
            .borrow()
            .iter()
            .filter_map(|&i| self.get(i).map(|item| item.path.clone()))
            .collect()
    }

    #[cfg(windows)]
    pub fn picked_pin_keys(
        &self,
        pins: &std::collections::BTreeMap<String, crate::model::Id>,
    ) -> Vec<String> {
        self.picked
            .borrow()
            .iter()
            .filter_map(|&i| self.get(i))
            .map(|item| item.assignment_key())
            .filter(|key| pins.contains_key(key.as_ref()))
            .map(|key| key.into_owned())
            .collect()
    }

    /// Freeze the clicked row first so queued operations can verify its identity.
    pub fn paths_for(&self, index: usize) -> Vec<PathBuf> {
        let Some(item) = self.get(index) else {
            return vec![];
        };
        if !self.picked(index) || self.picked_count() < 2 {
            return vec![item.path.clone()];
        }
        let mut paths = self.picked_paths();
        if let Some(lead) = paths.iter().position(|p| p == &item.path) {
            paths.swap(0, lead);
        }
        paths
    }

    pub fn contains_paths(&self, paths: &[PathBuf]) -> bool {
        if paths.is_empty() {
            return false;
        }
        let mut wanted = paths.iter().collect::<HashSet<_>>();
        for item in self.entries() {
            wanted.remove(&item.path);
            if wanted.is_empty() {
                return true;
            }
        }
        false
    }

    pub fn picked_count(&self) -> usize {
        self.picked.borrow().len()
    }

    pub fn picked(&self, index: usize) -> bool {
        self.picked.borrow().contains(&index)
    }

    /// Follow identities across sorts and watcher refreshes, never across filters.
    pub fn restore_picks(&self, old: &Self, focus: i32) -> i32 {
        if old.category != self.category {
            return -1;
        }
        let focused = old.get(focus as usize).map(|item| &item.path);
        let old_picks = old.picked.borrow();
        if focused.is_none() && old_picks.is_empty() {
            return -1;
        }
        let paths = old_picks
            .iter()
            .filter_map(|&i| old.get(i).map(|item| &item.path))
            .collect::<HashSet<_>>();
        let mut selected = None;
        let mut picked = self.picked.borrow_mut();
        for (index, item) in self.entries().enumerate() {
            if Some(&item.path) == focused {
                selected = Some(index);
                picked.insert(index);
            } else if paths.contains(&item.path) {
                picked.insert(index);
            }
        }
        let focus = selected.or_else(|| picked.first().copied());
        self.anchor.set(focus);
        focus.map_or(-1, |i| i as i32)
    }

    pub fn pick(&self, key: &str, index: usize) -> i32 {
        let mut picked = self.picked.borrow_mut();
        let mut focus = Some(index);
        match key {
            "clear-files" => {
                if picked.is_empty() {
                    return -1;
                }
                picked.clear();
                focus = None;
            }
            "toggle-file" => {
                if !picked.insert(index) {
                    picked.remove(&index);
                    focus = picked.first().copied();
                }
            }
            "extend-file" => {
                let anchor = self.anchor.get().unwrap_or(index);
                picked.extend(anchor.min(index)..=anchor.max(index));
            }
            "drag-file" | "shell-file-menu" if picked.contains(&index) => {
                self.anchor.set(Some(index));
                return index as i32;
            }
            _ => {
                if picked.len() == 1 && picked.contains(&index) {
                    return index as i32;
                }
                picked.clear();
                picked.insert(index);
            }
        }
        if key != "extend-file" || self.anchor.get().is_none() {
            self.anchor.set(focus);
        }
        drop(picked);
        self.notify.reset();
        focus.map_or(-1, |i| i as i32)
    }

    pub fn pick_range(&self, area: crate::BoxRange, extend: bool) -> i32 {
        let mut picked = self.picked.borrow_mut();
        if !extend {
            picked.clear();
        }
        let columns = area.columns.max(0) as usize;
        if columns > 0 {
            let count = self.row_count();
            let first_col = (area.first_column.max(0) as usize).min(columns);
            let end_col = (area.end_column.max(0) as usize).min(columns);
            let end_row = (area.end_row.max(0) as usize).min(count.div_ceil(columns));
            for row in area.first_row.max(0) as usize..end_row {
                let start = row * columns;
                picked.extend(start + first_col..(start + end_col).min(count));
            }
        }
        let focus = picked.first().copied();
        self.anchor.set(focus);
        drop(picked);
        self.notify.reset();
        focus.map_or(-1, |i| i as i32)
    }

    pub(super) fn release_outside(&self, viewport: std::ops::Range<usize>) {
        let mut dirty = vec![];
        self.tiles.borrow_mut().retain(|i, tile| {
            if viewport.contains(i) {
                return true;
            }
            if tile.has_icon {
                dirty.push(*i);
            }
            false
        });
        for i in dirty {
            self.notify.row_changed(i);
        }
    }

    pub(super) fn refresh(&self, index: usize, item: &Item, images: &mut Images, size: i32) {
        let icon = images.get(&item.path, super::Asset::Icon(size));
        {
            let mut tiles = self.tiles.borrow_mut();
            let tile = tiles
                .entry(index)
                .or_insert_with(|| Images::file_tile(item, None));
            if tile.has_icon == icon.is_some()
                && icon.as_ref().is_none_or(|image| *image == tile.icon)
            {
                return;
            }
            tile.has_icon = icon.is_some();
            tile.icon = icon.unwrap_or_default();
        }
        self.notify.row_changed(index);
    }

    #[cfg(test)]
    pub fn retained(&self) -> usize {
        self.tiles.borrow().len()
    }
}

impl Model for FileRows {
    type Data = FileTile;

    fn row_count(&self) -> usize {
        if self.category.is_some() {
            self.indices.len()
        } else {
            self.items.len()
        }
    }

    fn row_data(&self, row: usize) -> Option<FileTile> {
        // Slint can ask for an uncached row before the viewport event arrives.
        // Keep labels available immediately without scheduling any I/O here.
        let mut tile = self
            .tiles
            .borrow()
            .get(&row)
            .cloned()
            .or_else(|| self.get(row).map(|item| Images::file_tile(item, None)))?;
        tile.picked = self.picked(row);
        Some(tile)
    }

    fn model_tracker(&self) -> &dyn ModelTracker {
        &self.notify
    }

    fn as_any(&self) -> &dyn std::any::Any {
        self
    }
}
