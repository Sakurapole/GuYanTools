//! Best-effort, per-user cache of rendered file icons only. No paths, text,
//! wallpaper pixels, virtual items, or document previews are persisted.
use image::RgbaImage;
use std::{
    collections::{hash_map::DefaultHasher, HashMap, VecDeque},
    fs::{self, File},
    hash::{Hash, Hasher},
    io::{self, BufReader, BufWriter, Read, Write},
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    time::{Duration, SystemTime},
};

const MAGIC: &[u8; 8] = b"GTICON02";
const LIMIT: usize = 24 * 1024 * 1024;
const TTL: u64 = 24 * 60 * 60;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Resolve at most once per request. Never retain a shortcut target across
/// requests: replacing a .lnk or its local image must invalidate the next read.
pub(crate) struct IconFile<'a> {
    pub path: &'a Path,
    #[cfg(windows)]
    location: std::cell::OnceCell<Option<(PathBuf, i32)>>,
}
impl<'a> IconFile<'a> {
    pub(crate) fn new(path: &'a Path) -> Self {
        Self {
            path,
            #[cfg(windows)]
            location: std::cell::OnceCell::new(),
        }
    }

    #[cfg(windows)]
    pub(crate) fn location(&self) -> Option<&(PathBuf, i32)> {
        self.location
            .get_or_init(|| crate::platform::resource_location(self.path))
            .as_ref()
    }
}

fn key(file: &IconFile<'_>, size: i32) -> Option<u64> {
    let path = file.path;
    if !path.is_absolute() || !(16..=256).contains(&size) {
        return None;
    }
    let meta = fs::symlink_metadata(path).ok()?;
    if crate::organizer::attributes(&meta).2 {
        return None;
    }
    let mut hash = DefaultHasher::new();
    (
        path,
        size,
        meta.len(),
        meta.modified().ok()?,
        meta.created().ok(),
    )
        .hash(&mut hash);
    #[cfg(windows)]
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("lnk"))
    {
        // A shortcut commonly outlives the executable or ICO it points to.
        // Include local resource changes without serializing the target path.
        if let Some((target, index)) = file.location() {
            let resource = fs::symlink_metadata(target).ok()?;
            if crate::organizer::attributes(&resource).2 {
                return None;
            }
            (
                target,
                index,
                resource.len(),
                resource.modified().ok()?,
                resource.created().ok(),
            )
                .hash(&mut hash);
        }
    }
    Some(hash.finish())
}

#[derive(Clone)]
struct Entry {
    time: u64,
    pixels: Arc<RgbaImage>,
}

#[derive(Default)]
struct Store {
    rows: HashMap<u64, Entry>,
    order: VecDeque<u64>,
    bytes: usize,
}

impl Store {
    fn remove(&mut self, id: u64) {
        if let Some(old) = self.rows.remove(&id) {
            self.bytes -= old.pixels.len();
            self.order.retain(|&k| k != id);
        }
    }

    fn insert(&mut self, id: u64, entry: Entry) {
        self.remove(id);
        self.bytes += entry.pixels.len();
        self.order.push_back(id);
        self.rows.insert(id, entry);
        while self.bytes > LIMIT || self.order.len() > 2048 {
            if let Some(old) = self.order.pop_front().and_then(|k| self.rows.remove(&k)) {
                self.bytes -= old.pixels.len();
            }
        }
    }

    fn read(path: &Path) -> io::Result<Self> {
        let file = File::open(path)?;
        if file.metadata()?.len() > LIMIT as u64 + 65536 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut input = BufReader::new(file);
        let mut magic = [0; 8];
        input.read_exact(&mut magic)?;
        if &magic != MAGIC {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut store = Store::default();
        let current = now();
        loop {
            let mut id = [0; 8];
            if input.read(&mut id[..1])? == 0 {
                break;
            }
            input.read_exact(&mut id[1..])?;
            let mut time = [0; 8];
            input.read_exact(&mut time)?;
            let time = u64::from_le_bytes(time);
            let mut size = [0; 4];
            input.read_exact(&mut size)?;
            let size = u32::from_le_bytes(size);
            if !(16..=256).contains(&size) {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let mut image = RgbaImage::new(size, size);
            input.read_exact(&mut image)?;
            if time <= current && current - time < TTL {
                store.insert(
                    u64::from_le_bytes(id),
                    Entry {
                        time,
                        pixels: Arc::new(image),
                    },
                );
            }
        }
        Ok(store)
    }

    fn snapshot(&self) -> Vec<(u64, Entry)> {
        self.order
            .iter()
            .map(|&id| (id, self.rows[&id].clone()))
            .collect()
    }
}

fn save(path: &Path, rows: Vec<(u64, Entry)>) -> io::Result<()> {
    let directory = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(directory)?;
    crate::organizer::safe_dir(directory)?;
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    let file = File::options().write(true).create_new(true).open(&tmp)?;
    let result = (|| {
        let mut out = BufWriter::new(file);
        out.write_all(MAGIC)?;
        for (id, entry) in rows {
            out.write_all(&id.to_le_bytes())?;
            out.write_all(&entry.time.to_le_bytes())?;
            out.write_all(&entry.pixels.width().to_le_bytes())?;
            out.write_all(&entry.pixels)?;
        }
        out.flush()?;
        drop(out);
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

#[derive(Clone, Default)]
pub struct Cache {
    store: Arc<Mutex<Store>>,
    dirty: Option<mpsc::SyncSender<()>>,
}

impl Cache {
    pub fn start(path: Option<PathBuf>) -> Self {
        let Some(path) = path else {
            return Self::default();
        };
        let (tx, rx) = mpsc::sync_channel(1);
        let cache = Self {
            store: Arc::default(),
            dirty: Some(tx),
        };
        let shared = cache.store.clone();
        std::thread::spawn(move || {
            if let Ok(initial) = Store::read(&path) {
                let mut store = shared.lock().unwrap();
                for (id, row) in initial.snapshot() {
                    if !store.rows.contains_key(&id) {
                        store.insert(id, row);
                    }
                }
            }
            while rx.recv().is_ok() {
                while rx.recv_timeout(Duration::from_millis(450)).is_ok() {}
                let snapshot = shared.lock().unwrap().snapshot();
                let _ = save(&path, snapshot);
            }
        });
        cache
    }

    pub fn load(
        &self,
        path: &Path,
        size: i32,
        fresh: bool,
        extract: impl FnOnce(&IconFile<'_>) -> Option<RgbaImage>,
    ) -> Option<RgbaImage> {
        let file = IconFile::new(path);
        let Some(id) = key(&file, size) else {
            return extract(&file);
        };
        if !fresh {
            let old = self.store.lock().unwrap().rows.get(&id).cloned();
            if let Some(row) = old
                .filter(|e| e.pixels.width() == size as u32 && now().saturating_sub(e.time) < TTL)
            {
                return Some((*row.pixels).clone());
            }
        }
        let Some(pixels) = extract(&file) else {
            if fresh {
                self.store.lock().unwrap().remove(id);
                if let Some(dirty) = &self.dirty {
                    let _ = dirty.try_send(());
                }
            }
            return None;
        };
        if pixels.dimensions() == (size as u32, size as u32) && key(&file, size) == Some(id) {
            self.store.lock().unwrap().insert(
                id,
                Entry {
                    time: now(),
                    pixels: Arc::new(pixels.clone()),
                },
            );
            if let Some(dirty) = &self.dirty {
                let _ = dirty.try_send(());
            }
        }
        Some(pixels)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_change_during_extraction_prevents_a_stale_cache_insert() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("test.txt");
        fs::write(&file, "v1").unwrap();
        let cache = Cache::default();
        cache
            .load(&file, 60, false, |request| {
                assert_eq!(request.path, file);
                fs::write(&file, "replacement").unwrap();
                Some(RgbaImage::new(60, 60))
            })
            .unwrap();
        assert!(cache.store.lock().unwrap().rows.is_empty());
    }

    #[test]
    fn warm_cache_uses_file_revision_and_physical_size_and_rejects_truncation() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("private-name.txt");
        let path = root.path().join("icons");
        fs::write(&file, b"one").unwrap();
        let cold = Cache::default();
        cold.load(&file, 60, false, |_| Some(RgbaImage::new(60, 60)))
            .unwrap();
        save(&path, cold.store.lock().unwrap().snapshot()).unwrap();
        assert!(!String::from_utf8_lossy(&fs::read(&path).unwrap()).contains("private-name"));
        let warm = Cache::default();
        *warm.store.lock().unwrap() = Store::read(&path).unwrap();
        assert!(warm
            .load(&file, 60, false, |_| panic!("cached icon"))
            .is_some());
        assert!(warm.load(&file, 60, true, |_| None).is_none());
        assert!(warm.load(&file, 60, false, |_| None).is_none());
        assert!(warm.load(&file, 64, false, |_| None).is_none());
        fs::write(&file, b"updated").unwrap();
        assert!(warm.load(&file, 60, false, |_| None).is_none());
        fs::write(&path, b"GTICON02bad").unwrap();
        assert!(Store::read(&path).is_err());
    }
}
