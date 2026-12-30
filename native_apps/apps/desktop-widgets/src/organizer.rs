//! Enumeration never performs a disk move. The UI works with immutable directory snapshots.
use crate::model::{FileOrder, Id, Kind, Layout, Rule};
use std::{
    borrow::Cow,
    cmp::Reverse,
    collections::BTreeMap,
    fs, io,
    path::{Component, Path, PathBuf},
    rc::Rc,
    time::SystemTime,
};

pub const ARCHIVE: &str = "桌面收纳";
pub const MANUAL: &str = "手动";
pub const OTHER: &str = "其他";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Item {
    pub path: PathBuf,
    pub name: String,
    pub directory: bool,
    pub hidden: bool,
    pub linked: bool,
    pub archived: Option<Id>,
    pub shared: bool,
    pub modified: Option<SystemTime>,
    /// A single directory entry's length. Never traverse folders for sorting.
    pub bytes: Option<u64>,
}

impl Item {
    pub fn assignment_key(&self) -> Cow<'_, str> {
        if self.archived.is_some() {
            let group = self
                .path
                .parent()
                .and_then(Path::file_name)
                .unwrap_or_default();
            Cow::Owned(format!("archive:{}:{}", group.to_string_lossy(), self.name))
        } else if self.shared {
            Cow::Owned(format!("public:{}", self.name))
        } else {
            Cow::Borrowed(&self.name)
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Listing {
    pub entries: Vec<Item>,
    pub error: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Snapshot {
    pub desktop: Listing,
    pub folders: BTreeMap<Id, Listing>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Route {
    pub target: Id,
    pub tab: String,
}

pub fn attributes(meta: &fs::Metadata) -> (bool, bool, bool) {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_SYSTEM,
        };
        let flags = meta.file_attributes();
        (
            flags & FILE_ATTRIBUTE_HIDDEN != 0,
            flags & FILE_ATTRIBUTE_SYSTEM != 0,
            flags & FILE_ATTRIBUTE_REPARSE_POINT != 0,
        )
    }
    #[cfg(not(windows))]
    {
        (false, false, meta.is_symlink())
    }
}

pub fn safe_dir(path: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() || attributes(&meta).2 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "目录不可用或已重定向",
        ));
    }
    Ok(())
}

pub fn leaf(name: &str) -> bool {
    !name.is_empty()
        && !name.ends_with(['.', ' '])
        && !name.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|'])
        && !name.chars().any(char::is_control)
        && matches!(
            Path::new(name).components().next(),
            Some(Component::Normal(_))
        )
}

pub fn mapped_path(base: &Path, path: &Path) -> io::Result<PathBuf> {
    safe_dir(base)?;
    let mut directory = base.to_owned();
    for part in path
        .strip_prefix(base)
        .map_err(|_| io::ErrorKind::PermissionDenied)?
        .components()
    {
        let Component::Normal(name) = part else {
            return Err(io::ErrorKind::PermissionDenied.into());
        };
        directory.push(name);
        safe_dir(&directory)?;
    }
    Ok(directory)
}

pub fn reserved(name: &str) -> bool {
    [
        ARCHIVE,
        "desktop.ini",
        "thumbs.db",
        "$RECYCLE.BIN",
        "System Volume Information",
    ]
    .iter()
    .any(|n| name.eq_ignore_ascii_case(n))
}

fn file_item(
    path: PathBuf,
    name: String,
    meta: fs::Metadata,
    archived: Option<Id>,
) -> Option<Item> {
    let (hidden, system, linked) = attributes(&meta);
    if system {
        return None;
    }
    Some(Item {
        path,
        directory: meta.is_dir(),
        archived,
        shared: false,
        linked,
        hidden: hidden || name.starts_with('.'),
        name,
        modified: meta.modified().ok(),
        bytes: meta.is_file().then_some(meta.len()),
    })
}

pub fn changed_item(dir: &Path, name: &str, desktop: bool) -> io::Result<Option<Item>> {
    if !leaf(name) || (desktop && reserved(name)) {
        return Ok(None);
    }
    let path = dir.join(name);
    match fs::symlink_metadata(&path) {
        Ok(meta) => Ok(file_item(path, name.to_owned(), meta, None)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn entries(dir: &Path, desktop: bool, archived: Option<Id>) -> io::Result<Listing> {
    safe_dir(dir)?;
    let mut list = Listing::default();
    for entry in fs::read_dir(dir)? {
        let Ok(entry) = entry else {
            list.error = "部分项目不可读".into();
            continue;
        };
        let Some(name) = entry.file_name().to_str().map(String::from) else {
            continue;
        };
        if !leaf(&name) || (desktop && reserved(&name)) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            list.error = "部分项目不可读".into();
            continue;
        };
        if let Some(item) = file_item(entry.path(), name, meta, archived) {
            list.entries.push(item);
        }
    }
    list.entries.sort_by_cached_key(|f| f.name.to_lowercase());
    Ok(list)
}

fn unavailable(message: &str) -> Listing {
    Listing {
        error: message.into(),
        ..Default::default()
    }
}

pub fn desktop(dir: &Path, shared: Option<&Path>) -> Listing {
    let Ok(mut list) = entries(dir, true, None) else {
        return unavailable("无法读取桌面，请检查目录权限");
    };
    if let Some(shared) =
        shared.filter(|path| !path.as_os_str().eq_ignore_ascii_case(dir.as_os_str()))
    {
        match entries(shared, true, None) {
            Ok(items) => {
                if list.error.is_empty() {
                    list.error = items.error;
                }
                list.entries
                    .extend(items.entries.into_iter().map(|mut item| {
                        item.shared = true;
                        item
                    }));
            }
            Err(_) => {
                list.error = "部分公共桌面项目不可读".into();
            }
        }
    }
    // Keep physically filed items accessible even after a batch is accepted.
    let archive = dir.join(ARCHIVE);
    if safe_dir(&archive).is_ok() {
        if let Ok(groups) = fs::read_dir(archive) {
            for group in groups.flatten() {
                let name = group.file_name();
                let Some(id) = name
                    .to_str()
                    .and_then(|s| s.strip_prefix("盒子 "))
                    .and_then(|s| s.split_once(" · "))
                    .and_then(|(id, _)| id.parse::<Id>().ok())
                else {
                    continue;
                };
                if let Ok(batch) = entries(&group.path(), false, Some(id)) {
                    list.entries.extend(batch.entries);
                }
            }
        }
    }
    list.entries.sort_by_cached_key(|item| {
        (
            item.name.to_lowercase(),
            item.path.to_string_lossy().to_lowercase(),
        )
    });
    list
}

pub fn scan(
    dir: Option<&Path>,
    shared: Option<&Path>,
    folders: &[(Id, PathBuf, PathBuf)],
) -> Snapshot {
    let mut unique = BTreeMap::new();
    Snapshot {
        desktop: dir
            .map(|dir| desktop(dir, shared))
            .unwrap_or_else(|| unavailable("无法定位当前用户的桌面")),
        folders: folders
            .iter()
            .map(|(id, base, current)| {
                let list = mapped_path(base, current)
                    .and_then(|p| {
                        if let Some(list) = unique.get(&p) {
                            return Ok(Listing::clone(list));
                        }
                        let list = entries(&p, false, None)?;
                        unique.insert(p, list.clone());
                        Ok(list)
                    })
                    .unwrap_or_else(|_| unavailable("文件夹不可用，请返回或重新选择"));
                (*id, list)
            })
            .collect(),
    }
}

// '*' matches any run, '?' one Unicode scalar. A single restart point bounds memory.
fn glob(pattern: &str, value: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    let pat: Vec<char> = pattern.chars().collect();
    let name: Vec<char> = value.chars().collect();
    let (mut i, mut j, mut star) = (0, 0, None);
    while j < name.len() {
        if pat.get(i) == Some(&'*') {
            i += 1;
            star = Some((i, j));
        } else if pat.get(i) == Some(&'?') || pat.get(i) == Some(&name[j]) {
            i += 1;
            j += 1;
        } else if let Some((after, start)) = star {
            i = after;
            j = start + 1;
            star = Some((i, j));
        } else {
            return false;
        }
    }
    pat[i..].iter().all(|c| *c == '*')
}

struct Matcher<'a> {
    rule: &'a Rule,
    pattern: String,
    suffixes: Vec<String>,
    directories: bool,
    any: bool,
}

/// Compile rules once per classification pass. Pins are namespaced by source.
/// Mapped directories use only the category label, never a desktop pin.
pub struct Classifier<'a> {
    layout: &'a Layout,
    rules: Vec<Matcher<'a>>,
    fallback: Id,
}
impl<'a> Classifier<'a> {
    pub fn new(layout: &'a Layout) -> Self {
        let rules: Vec<_> = layout
            .rules
            .iter()
            .filter(|r| r.enabled)
            .map(|rule| {
                let mut matcher = Matcher {
                    rule,
                    pattern: rule.pattern.trim().to_lowercase(),
                    suffixes: Vec::new(),
                    directories: false,
                    any: false,
                };
                for suffix in rule.suffix.split([';', '；', ',', '，']).map(str::trim) {
                    match suffix {
                        "*" => matcher.any = true,
                        "\\" => matcher.directories = true,
                        ext => matcher
                            .suffixes
                            .push(format!(".{}", ext.trim_start_matches('.').to_lowercase())),
                    }
                }
                matcher
            })
            .collect();
        let fallback = if rules.is_empty() || !layout.options.collect_unmatched {
            0
        } else {
            layout.fallback()
        };
        Self {
            layout,
            rules,
            fallback,
        }
    }
    fn matching(&self, item: &Item) -> Option<&'a Rule> {
        let name = item.name.to_lowercase();
        self.rules
            .iter()
            .find(|r| {
                (r.any
                    || (item.directory && r.directories)
                    || (!item.directory && r.suffixes.iter().any(|suffix| name.ends_with(suffix))))
                    && glob(&r.pattern, &name)
            })
            .map(|m| m.rule)
    }

    pub fn classify(&self, item: &Item) -> Route {
        if let Some(id) = self.layout.pins.get(item.assignment_key().as_ref()) {
            return Route {
                target: *id,
                tab: MANUAL.into(),
            };
        }
        let rule = self.matching(item);
        let target = item
            .archived
            .filter(|&id| {
                self.layout
                    .card(id)
                    .is_some_and(|c| c.kind == Kind::Desktop)
            })
            .or_else(|| rule.map(|r| r.target))
            .unwrap_or(self.fallback);
        Route {
            target,
            tab: rule.map_or(OTHER, |r| r.title.as_str()).into(),
        }
    }
}
#[cfg(test)]
pub fn route(layout: &Layout, item: &Item) -> Route {
    Classifier::new(layout).classify(item)
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Group {
    pub items: Rc<Vec<(Item, String)>>,
    pub tabs: Vec<String>,
    pub error: String,
    pub has_archived: bool,
}

impl Group {
    pub fn sort(&mut self, order: FileOrder) {
        // Scans and incremental merges already deliver name-ordered entries.
        // In that case keep the shared snapshot and avoid allocating a path
        // key per file, including when returning to the default sort.
        if order == FileOrder::Name
            && self
                .items
                .iter()
                .map(|(item, _)| (item.name.to_lowercase(), &item.path))
                .is_sorted()
        {
            return;
        }
        let items = Rc::make_mut(&mut self.items);
        // The last two keys keep ties deterministic even after a directory
        // batch or a switch from another order (including public shortcuts).
        let name = |item: &Item| (item.name.to_lowercase(), item.path.clone());
        match order {
            FileOrder::Name => items.sort_by_cached_key(|(f, _)| name(f)),
            FileOrder::Modified => {
                items.sort_by_cached_key(|(f, _)| (Reverse(f.modified), name(f)))
            }
            FileOrder::Category => items.sort_by_cached_key(|(f, tab)| (tab.clone(), name(f))),
            FileOrder::Size => items.sort_by_cached_key(|(f, _)| (Reverse(f.bytes), name(f))),
            FileOrder::Extension => items.sort_by_cached_key(|(f, _)| {
                let extension = if f.directory {
                    None
                } else {
                    Some(
                        f.path
                            .extension()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_lowercase(),
                    )
                };
                (extension, name(f))
            }),
        }
    }
}

impl Snapshot {
    pub fn dissolve_box(&self, layout: &mut Layout, id: Id) -> Result<(), &'static str> {
        if id == 0
            || !layout
                .card(id)
                .is_some_and(|card| card.kind == Kind::Desktop)
        {
            return Err("收纳盒已不存在");
        }
        let mut next = layout.clone();
        next.rules.retain(|rule| rule.target != id);
        let mut released = next
            .pins
            .iter()
            .filter(|(_, target)| **target == id)
            .map(|(key, _)| key.clone())
            .collect::<Vec<_>>();
        next.remove(id)?;
        if next.fallback() != 0 {
            // A fallback or another rule can match the same files after removal.
            // Keep the dissolved box's items on the desktop until moved again.
            let before = Classifier::new(layout);
            let after = Classifier::new(&next);
            released.extend(
                self.desktop
                    .entries
                    .iter()
                    .filter(|item| {
                        before.classify(item).target == id
                            && (item.archived.is_some() || after.classify(item).target != 0)
                    })
                    .map(|item| item.assignment_key().into_owned()),
            );
            next.pins.extend(released.into_iter().map(|key| (key, 0)));
        }
        next.validate()?;
        *layout = next;
        Ok(())
    }

    #[cfg(test)]
    pub fn unfiled(&self, layout: &Layout) -> Group {
        let items = self
            .desktop
            .entries
            .iter()
            .filter(|item| {
                (!item.hidden || layout.options.hidden)
                    && !layout
                        .card(route(layout, item).target)
                        .is_some_and(|card| card.visible)
            })
            .map(|item| (item.clone(), OTHER.to_owned()))
            .collect();
        Group {
            items: Rc::new(items),
            ..Default::default()
        }
    }

    pub fn groups(&self, layout: &Layout) -> BTreeMap<Id, Group> {
        self.changed_groups(layout, |_| true)
    }

    pub fn changed_groups(
        &self,
        layout: &Layout,
        include: impl Fn(Id) -> bool,
    ) -> BTreeMap<Id, Group> {
        let mut groups = BTreeMap::new();
        let classifier = Classifier::new(layout);
        let mut needs_desktop = false;
        for c in &layout.cards {
            if !c.kind.files() || !include(c.id) {
                continue;
            }
            needs_desktop |= c.kind == Kind::Desktop;
            let listing = if c.kind == Kind::Folder {
                self.folders.get(&c.id)
            } else {
                Some(&self.desktop)
            };
            let mut group = Group {
                error: listing.map(|l| l.error.clone()).unwrap_or_else(|| {
                    if c.folder.is_none() {
                        "请在设置中选择文件夹".into()
                    } else {
                        "正在读取文件夹…".into()
                    }
                }),
                ..Default::default()
            };
            if c.kind == Kind::Folder {
                if let Some(list) = listing {
                    Rc::make_mut(&mut group.items).extend(
                        list.entries
                            .iter()
                            .filter(|i| !i.hidden || layout.options.hidden)
                            .map(|item| {
                                // Desktop pins are keyed by file name and cannot classify an
                                // unrelated file of the same name in a mapped directory.
                                let tab = if layout.options.group_folders {
                                    classifier
                                        .matching(item)
                                        .map_or(OTHER, |r| r.title.as_str())
                                } else {
                                    OTHER
                                };
                                (item.clone(), tab.to_owned())
                            }),
                    );
                }
            }
            groups.insert(c.id, group);
        }
        for item in self
            .desktop
            .entries
            .iter()
            .take(if needs_desktop { usize::MAX } else { 0 })
        {
            if item.hidden && !layout.options.hidden {
                continue;
            }
            let r = classifier.classify(item);
            if let Some(g) = groups.get_mut(&r.target) {
                g.has_archived |= item.archived.is_some();
                Rc::make_mut(&mut g.items).push((item.clone(), r.tab));
            }
        }
        for (id, group) in &mut groups {
            if let Some(card) = layout.card(*id) {
                group.sort(card.effective_order(&layout.options));
            }
            let present: std::collections::HashSet<_> =
                group.items.iter().map(|(_, tab)| tab.as_str()).collect();
            for tab in layout
                .rules
                .iter()
                .map(|r| r.title.as_str())
                .chain([MANUAL, OTHER])
            {
                if !group.tabs.iter().any(|s| s == tab) && present.contains(tab) {
                    group.tabs.push(tab.into());
                }
            }
        }
        groups
    }
}
