//! Each generation owns its completion port, subscriptions and pending changes.
//! Drain while a burst is in progress. No filesystem or COM work on the UI thread.
use crate::{
    model::{Id, Layout},
    organizer::{self, mapped_path, safe_dir, Item, Listing, Snapshot, ARCHIVE},
    worker::{Event, Scan},
};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    path::{Path, PathBuf},
    sync::mpsc::{Receiver, Sender, TryRecvError},
    time::{Duration, Instant},
};

#[cfg(windows)]
mod iocp;
#[cfg(not(windows))]
mod iocp {
    use super::*;
    pub(super) struct Port;
    impl Port {
        pub fn new() -> Option<Self> {
            None
        }
        pub fn add(&mut self, _: &Path, _: bool, _: usize) -> bool {
            false
        }
        pub fn wait(&mut self, _: Duration) -> Result<Option<(usize, Vec<u8>)>, ()> {
            Err(())
        }
    }
}

const QUIET: Duration = Duration::from_millis(200);
const MAX_DELAY: Duration = Duration::from_millis(900);

#[derive(Clone, Debug)]
enum Target {
    Desktop(bool),
    Folder(Id, PathBuf),
    Archive,
}

struct Root {
    path: PathBuf,
    targets: Vec<Target>,
}

#[derive(Default)]
struct Burst {
    first: Option<Instant>,
    last: Option<Instant>,
    paths: BTreeSet<(usize, String)>,
    renames: Vec<(usize, String, String)>,
    old: BTreeMap<usize, String>,
}

impl Burst {
    fn remaining(&self, now: Instant) -> Duration {
        match (self.first, self.last) {
            (Some(first), Some(last)) => QUIET
                .saturating_sub(now.saturating_duration_since(last))
                .min(MAX_DELAY.saturating_sub(now.saturating_duration_since(first))),
            _ => Duration::MAX,
        }
    }

    fn record(&mut self, root: usize, mut buf: &[u8], now: Instant) -> Option<()> {
        self.first.get_or_insert(now);
        self.last = Some(now);
        loop {
            let field = |offset| {
                Some(u32::from_le_bytes(buf.get(offset..offset + 4)?.try_into().ok()?) as usize)
            };
            let next = field(0)?;
            let action = field(4)?;
            let bytes = field(8)?;
            if !(1..=5).contains(&action) || bytes == 0 || bytes % 2 != 0 {
                return None;
            }
            let name = String::from_utf16(
                &buf.get(12..12 + bytes)?
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|ch| u16::from_le_bytes([ch[0], ch[1]]))
                    .collect::<Vec<_>>(),
            )
            .ok()?;
            if !organizer::leaf(&name) || self.paths.len() >= 2048 || self.renames.len() >= 1024 {
                return None;
            }
            let old = self.old.remove(&root);
            if action == 4 {
                self.old.insert(root, name.clone());
            } else if action == 5 {
                if let Some(before) = old {
                    self.renames.push((root, before, name.clone()));
                }
            }
            self.paths.insert((root, name));
            if next == 0 {
                return Some(());
            }
            if next < 12 + bytes || next % 4 != 0 {
                return None;
            }
            buf = buf.get(next..)?;
        }
    }

    fn finish(self, roots: &[Root]) -> Option<Patch> {
        let mut patch = Patch::default();
        for (k, before, after) in self.renames {
            let root = &roots[k];
            for target in &root.targets {
                if let Target::Desktop(shared) = target {
                    let key = |name: &str| {
                        if *shared {
                            format!("public:{name}")
                        } else {
                            name.to_owned()
                        }
                    };
                    patch.renames.push((
                        key(&before),
                        key(&after),
                        root.path.join(&before),
                        root.path.join(&after),
                    ));
                }
            }
        }
        let mut validated = BTreeSet::new();
        for (k, name) in self.paths {
            let root = &roots[k];
            if validated.insert(k) {
                safe_dir(&root.path).ok()?;
                for target in &root.targets {
                    if let Target::Folder(_, base) = target {
                        mapped_path(base, &root.path).ok()?;
                    }
                }
            }
            let path = root.path.join(&name);
            // A case-only Windows rename resolves both names to the same object.
            // Keep the spelling reported by the directory for the final path.
            let current = organizer::changed_item(&root.path, &name, false).ok()?;
            for target in &root.targets {
                let (id, value) = match target {
                    Target::Archive => return None,
                    Target::Desktop(shared) => {
                        if name == ARCHIVE {
                            return None;
                        }
                        let entry = current.clone().filter(|_| !organizer::reserved(&name)).map(
                            |mut item| {
                                item.shared = *shared;
                                item
                            },
                        );
                        (0, entry)
                    }
                    Target::Folder(id, _) => (*id, current.clone()),
                };
                patch
                    .changes
                    .entry(id)
                    .or_default()
                    .insert(path.clone(), value);
            }
        }
        for (_, _, from, to) in &patch.renames {
            if from != to
                && from.to_string_lossy().to_lowercase() == to.to_string_lossy().to_lowercase()
            {
                for rows in patch.changes.values_mut() {
                    if let Some(old) = rows.get_mut(from) {
                        *old = None;
                    }
                }
            }
        }
        Some(patch)
    }
}

type Rename = (String, String, PathBuf, PathBuf);
#[derive(Debug, Default)]
pub struct Patch {
    changes: BTreeMap<Id, BTreeMap<PathBuf, Option<Item>>>,
    renames: Vec<Rename>,
}

impl Patch {
    pub fn desktop_changed(&self) -> bool {
        self.changes.contains_key(&0)
    }
    pub fn affects(&self, card: &crate::model::Card) -> bool {
        match card.kind {
            crate::model::Kind::Desktop => self.desktop_changed(),
            crate::model::Kind::Folder => self.changes.contains_key(&card.id),
            _ => false,
        }
    }

    pub fn paths(&self) -> HashSet<PathBuf> {
        self.changes
            .values()
            .flat_map(|v| v.keys().cloned())
            .collect()
    }

    pub fn apply(self, snapshot: &mut Snapshot, layout: &mut Layout) -> bool {
        let mut saved = false;
        if !self.renames.is_empty() {
            let mut next = layout.clone();
            for (from, to, old, new) in self.renames {
                if let Some(pin) = next.pins.remove(&from) {
                    next.pins.insert(to, pin);
                }
                let old = old.to_string_lossy().to_lowercase();
                let new = new.to_string_lossy().to_lowercase();
                if let Some(position) = next.desktop_positions.remove(&old) {
                    if let Some(slot) = next.icon_slots.remove(&old) {
                        next.icon_slots.insert(new.clone(), slot);
                    }
                    next.desktop_positions.insert(new, position);
                }
            }
            if next != *layout && next.validate().is_ok() {
                *layout = next;
                saved = true;
            }
        }
        for (id, rows) in self.changes {
            let listing = if id == 0 {
                &mut snapshot.desktop
            } else {
                snapshot.folders.entry(id).or_default()
            };
            merge(listing, rows);
        }
        saved
    }
}

fn merge(listing: &mut Listing, rows: BTreeMap<PathBuf, Option<Item>>) {
    listing.entries.retain(|i| !rows.contains_key(&i.path));
    listing.entries.extend(rows.into_values().flatten());
    listing.entries.sort_by_cached_key(|i| {
        (
            i.name.to_lowercase(),
            i.path.to_string_lossy().to_lowercase(),
        )
    });
}

struct Monitor {
    port: iocp::Port,
    roots: Vec<Root>,
    burst: Burst,
    generation: u64,
    complete: bool,
}

impl Monitor {
    fn arm(request: &Scan) -> Option<Self> {
        if !request.watch {
            return None;
        }
        let mut complete = true;
        let mut roots = Vec::<Root>::new();
        let mut add = |path: &Path, target: Target| {
            if let Some(found) = roots.iter_mut().find(|r| r.path == path) {
                found.targets.push(target);
            } else {
                roots.push(Root {
                    path: path.to_owned(),
                    targets: vec![target],
                });
            }
        };
        if let Some(dir) = &request.root {
            if safe_dir(dir).is_ok() {
                add(dir, Target::Desktop(false));
            } else {
                complete = false;
            }
            let archive = dir.join(ARCHIVE);
            if safe_dir(&archive).is_ok() {
                add(&archive, Target::Archive);
            }
        }
        if let Some(dir) = &request.shared_root {
            if safe_dir(dir).is_ok() {
                add(dir, Target::Desktop(true));
            } else {
                complete = false;
            }
        }
        for (id, base, current) in &request.folders {
            if let Ok(path) = mapped_path(base, current) {
                add(&path, Target::Folder(*id, base.clone()));
            } else {
                complete = false;
            }
        }
        if roots.is_empty() {
            return None;
        }
        let mut port = iocp::Port::new()?;
        for (key, root) in roots.iter().enumerate() {
            let recursive = root.targets.iter().any(|t| matches!(t, Target::Archive));
            if !port.add(&root.path, recursive, key) {
                complete = false;
            }
        }
        Some(Self {
            port,
            roots,
            burst: Burst::default(),
            generation: request.generation,
            complete,
        })
    }

    fn next(&mut self) -> Result<Option<Patch>, ()> {
        let remaining = self.burst.remaining(Instant::now());
        if remaining.is_zero() {
            return std::mem::take(&mut self.burst)
                .finish(&self.roots)
                .map(Some)
                .ok_or(());
        }
        // Keep Pause and disconnect responsive without polling directory handles.
        if let Some((key, buf)) = self.port.wait(remaining.min(Duration::from_millis(64)))? {
            self.burst.record(key, &buf, Instant::now()).ok_or(())?;
        }
        Ok(None)
    }
}

pub enum Command {
    Scan(Scan),
    Pause,
}

pub fn run(directories: Receiver<Command>, send: Sender<Event>) {
    let mut monitor: Option<Monitor> = None;
    loop {
        let command = if let Some(active) = &mut monitor {
            match directories.try_recv() {
                Ok(command) => command,
                Err(TryRecvError::Disconnected) => break,
                Err(TryRecvError::Empty) => {
                    let generation = active.generation;
                    let event = match active.next() {
                        Ok(Some(patch)) => Event::Delta(generation, patch),
                        Ok(None) => continue,
                        Err(()) => {
                            monitor = None;
                            Event::Changed(generation)
                        }
                    };
                    if send.send(event).is_err() {
                        break;
                    }
                    continue;
                }
            }
        } else {
            let Ok(command) = directories.recv() else {
                break;
            };
            command
        };
        match command {
            Command::Pause => monitor = None,
            Command::Scan(request) => {
                monitor = Monitor::arm(&request);
                let snap = organizer::scan(
                    request.root.as_deref(),
                    request.shared_root.as_deref(),
                    &request.folders,
                );
                let reliable = monitor.as_ref().is_some_and(|m| m.complete)
                    && (request.root.is_none() || snap.desktop.error.is_empty())
                    && snap.folders.values().all(|list| list.error.is_empty());
                if send
                    .send(Event::Scanned(request.generation, snap, reliable))
                    .is_err()
                {
                    break;
                }
            }
        }
    }
}

#[cfg(windows)]
#[test]
fn watches_rename_once_and_stop_on_pause_or_disconnect() {
    use std::{sync::mpsc, thread};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("first.txt");
    std::fs::write(&path, "fixture").unwrap();
    let (tx, rx) = mpsc::channel();
    let (send, result) = mpsc::channel();
    let worker = thread::spawn(|| run(rx, send));
    let start = |generation| {
        tx.send(Command::Scan(Scan {
            root: Some(dir.path().into()),
            shared_root: None,
            generation,
            folders: vec![],
            watch: true,
        }))
        .unwrap();
        assert!(
            matches!(result.recv_timeout(Duration::from_secs(4)), Ok(Event::Scanned(g, _, true)) if g == generation)
        );
    };
    start(1);
    std::fs::rename(&path, dir.path().join("second.txt")).unwrap();
    assert!(matches!(
        result.recv_timeout(Duration::from_secs(4)),
        Ok(Event::Delta(1, _))
    ));
    start(2);
    tx.send(Command::Pause).unwrap();
    std::fs::write(&path, "fixture").unwrap();
    assert!(result.recv_timeout(Duration::from_millis(420)).is_err());
    drop(tx);
    worker.join().unwrap();
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn malformed_and_overflow_records_request_reconciliation() {
        for data in [vec![], vec![0; 12], vec![1; 13], vec![255; 16]] {
            assert!(Burst::default().record(0, &data, Instant::now()).is_none());
        }
        let start = Instant::now();
        let mut batch = Burst::default();
        let mut file = vec![0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 65, 0];
        for n in 0..9 {
            batch
                .record(0, &file, start + Duration::from_millis(n * 100))
                .unwrap();
        }
        assert_eq!(batch.paths.len(), 1);
        assert_eq!(batch.remaining(start + MAX_DELAY), Duration::ZERO);
        file[0] = 4;
        assert!(batch.record(0, &file, start).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn sustained_writes_deliver_before_the_writer_goes_quiet() {
        use std::{fs, sync::mpsc, thread};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("progress.txt");
        let (tx, rx) = mpsc::channel();
        let (send, events) = mpsc::channel();
        let monitor = thread::spawn(move || run(rx, send));
        tx.send(Command::Scan(Scan {
            root: Some(dir.path().to_owned()),
            shared_root: None,
            folders: vec![],
            generation: 8,
            watch: true,
        }))
        .unwrap();
        assert!(matches!(
            events.recv_timeout(Duration::from_secs(5)),
            Ok(Event::Scanned(8, _, true))
        ));
        let start = Instant::now();
        let batch = loop {
            fs::write(&path, start.elapsed().as_millis().to_string()).unwrap();
            if let Ok(event) = events.recv_timeout(Duration::from_millis(55)) {
                break event;
            }
            assert!(
                start.elapsed() < Duration::from_secs(4),
                "notification starvation"
            );
        };
        let Event::Delta(8, patch) = batch else {
            panic!("expected incremental update")
        };
        assert_eq!(patch.paths(), [path].into());
        assert!(start.elapsed() >= Duration::from_millis(750));
        drop(tx);
        monitor.join().unwrap();
    }

    #[test]
    #[cfg(windows)]
    fn burst_updates_shared_mappings_and_retains_manual_ownership_across_rename() {
        use std::{fs, sync::mpsc, thread};
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_owned();
        let app = root.join("one.lnk");
        fs::write(&app, "old").unwrap();
        let mut layout = Layout::default();
        layout.pins.insert("one.lnk".into(), 1);
        layout.desktop_positions.insert(
            app.to_string_lossy().to_lowercase(),
            crate::placement::Point { x: -50, y: 40 },
        );
        let folders = vec![
            (4, root.clone(), root.clone()),
            (5, root.clone(), root.clone()),
        ];
        let (tx, rx) = mpsc::channel();
        let (send, events) = mpsc::channel();
        let worker = thread::spawn(move || run(rx, send));
        tx.send(Command::Scan(Scan {
            root: Some(root.clone()),
            shared_root: None,
            folders: folders.clone(),
            generation: 9,
            watch: true,
        }))
        .unwrap();
        let wait = || events.recv_timeout(Duration::from_secs(5)).unwrap();
        let Event::Scanned(9, mut snapshot, true) = wait() else {
            panic!("failed initial subscription")
        };
        fs::rename(&app, root.join("two.lnk")).unwrap();
        for i in 0..24 {
            fs::write(root.join(format!("临时{i}.txt")), [1]).unwrap();
        }
        let last = Instant::now();
        let Event::Delta(9, patch) = wait() else {
            panic!("full rescan instead of delta")
        };
        assert!(last.elapsed() >= Duration::from_millis(155));
        assert_eq!(patch.paths().len(), 26);
        assert!(patch.apply(&mut snapshot, &mut layout));
        assert_eq!(layout.pins.get("two.lnk"), Some(&1));
        assert!(!layout.pins.contains_key("one.lnk"));
        assert!(layout
            .desktop_positions
            .contains_key(&root.join("two.lnk").to_string_lossy().to_lowercase()));
        assert_eq!(snapshot, organizer::scan(Some(&root), None, &folders));
        assert!(events.recv_timeout(Duration::from_millis(230)).is_err());
        fs::rename(root.join("two.lnk"), root.join("TWO.lnk")).unwrap();
        let Event::Delta(9, patch) = wait() else {
            panic!("case-only rename unexpectedly triggered a full scan")
        };
        assert!(patch.apply(&mut snapshot, &mut layout));
        assert_eq!(layout.pins.get("TWO.lnk"), Some(&1));
        assert!(!layout.pins.contains_key("two.lnk"));
        assert_eq!(snapshot, organizer::scan(Some(&root), None, &folders));
        fs::remove_file(root.join("临时2.txt")).unwrap();
        let Event::Delta(9, patch) = wait() else {
            panic!("port did not rearm")
        };
        assert_eq!(patch.paths().len(), 1);
        patch.apply(&mut snapshot, &mut layout);
        assert_eq!(snapshot, organizer::scan(Some(&root), None, &folders));
        drop(tx);
        worker.join().unwrap();
    }
}
