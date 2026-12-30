use super::{AudioErrorCode, AudioResult, AudioTrackMeta};
use serde::Serialize;
use std::collections::VecDeque;
use std::io::{self, Read, Seek, SeekFrom};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::thread::{self, JoinHandle};
use symphonia::core::io::MediaSource;

pub const CHUNK_SIZE: u64 = 512 * 1024;
const CAPACITY: usize = 6;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChunkRequest {
    pub request_id: String,
    pub track_id: String,
    pub start: u64,
    pub end: u64,
}

pub type ChunkReader = Arc<dyn Fn(ChunkRequest) -> AudioResult<()> + Send + Sync>;

#[derive(Default)]
struct Cache {
    blocks: VecDeque<(u64, Vec<u8>)>,
    requested: Option<u64>,
    pending: Option<ChunkRequest>,
    error: Option<AudioErrorCode>,
}

pub(super) struct SourceHandle {
    meta: AudioTrackMeta,
    cache: Mutex<Cache>,
    changed: Condvar,
}

impl SourceHandle {
    pub fn error(&self) -> Option<AudioErrorCode> {
        self.cache.lock().unwrap().error
    }

    pub fn cancel(&self, code: AudioErrorCode) {
        let mut cache = self.cache.lock().unwrap();
        cache.error.get_or_insert(code);
        cache.blocks.clear();
        cache.pending = None;
        self.changed.notify_all();
    }

    pub fn complete(&self, id: &str, result: Result<&[u8], AudioErrorCode>) -> bool {
        let mut cache = self.cache.lock().unwrap();
        let Some(request) = cache.pending.as_ref().filter(|r| r.request_id == id) else {
            return false;
        };
        let start = request.start;
        let len = (request.end - start + 1) as usize;
        cache.pending = None;
        match result {
            Ok(bytes) if bytes.len() == len => {
                if cache.blocks.len() == CAPACITY {
                    cache.blocks.pop_front();
                }
                cache.blocks.push_back((start, bytes.to_vec()));
            }
            failed => {
                cache.error = Some(failed.err().unwrap_or(AudioErrorCode::PlaybackOutputLost));
                cache.blocks.clear();
            }
        }
        self.changed.notify_all();
        true
    }

    fn prefetch(&self, reader: ChunkReader) {
        let mut cache = self.cache.lock().unwrap();
        while cache.error.is_none() {
            let next = cache.requested.and_then(|start| {
                [start, start + CHUNK_SIZE].into_iter().find(|offset| {
                    *offset < self.meta.size && !cache.blocks.iter().any(|(pos, _)| pos == offset)
                })
            });
            if let Some(start) = next.filter(|_| cache.pending.is_none()) {
                let request = ChunkRequest {
                    request_id: uuid::Uuid::new_v4().to_string(),
                    track_id: self.meta.track_id.clone(),
                    start,
                    end: (start + CHUNK_SIZE).min(self.meta.size) - 1,
                };
                cache.pending = Some(request.clone());
                drop(cache);
                if let Err(code) = reader(request) {
                    self.cancel(code);
                }
                cache = self.cache.lock().unwrap();
            } else {
                cache = self.changed.wait(cache).unwrap();
            }
        }
    }
}

#[derive(Default)]
pub(super) struct ChunkRouter(Mutex<Vec<Weak<SourceHandle>>>);

impl ChunkRouter {
    pub fn add(&self, source: &Arc<SourceHandle>) {
        let mut sources = self.0.lock().unwrap();
        sources.retain(|s| s.strong_count() != 0);
        sources.push(Arc::downgrade(source));
    }

    pub fn complete(&self, id: &str, result: Result<&[u8], AudioErrorCode>) {
        for source in self.0.lock().unwrap().iter().filter_map(Weak::upgrade) {
            if source.complete(id, result) {
                break;
            }
        }
    }

    pub fn cancel_all(&self, code: AudioErrorCode) {
        for source in self.0.lock().unwrap().iter().filter_map(Weak::upgrade) {
            source.cancel(code);
        }
    }
}

pub struct BufferedChunkMediaSource {
    handle: Arc<SourceHandle>,
    position: u64,
    worker: Option<JoinHandle<()>>,
}

impl BufferedChunkMediaSource {
    pub fn new(meta: AudioTrackMeta, reader: ChunkReader) -> AudioResult<Self> {
        meta.validate()?;
        let handle = Arc::new(SourceHandle {
            meta,
            cache: Mutex::new(Cache::default()),
            changed: Condvar::new(),
        });
        let shared = handle.clone();
        let worker = thread::Builder::new()
            .name("audio-prefetch".into())
            .spawn(move || shared.prefetch(reader))
            .map_err(|_| AudioErrorCode::PlaybackOutputLost)?;
        Ok(Self {
            handle,
            position: 0,
            worker: Some(worker),
        })
    }

    pub(super) fn handle(&self) -> Arc<SourceHandle> {
        self.handle.clone()
    }
}

impl Drop for BufferedChunkMediaSource {
    fn drop(&mut self) {
        self.handle.cancel(AudioErrorCode::Cancelled);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Read for BufferedChunkMediaSource {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if out.is_empty() || self.position >= self.handle.meta.size {
            return Ok(0);
        }
        let start = self.position / CHUNK_SIZE * CHUNK_SIZE;
        let offset = (self.position - start) as usize;
        let mut cache = self.handle.cache.lock().unwrap();
        cache.requested = Some(start);
        self.handle.changed.notify_all();
        loop {
            if let Some(code) = cache.error {
                return Err(io::Error::new(io::ErrorKind::ConnectionAborted, code));
            }
            if let Some(index) = cache.blocks.iter().position(|(pos, _)| *pos == start) {
                let block = cache.blocks.remove(index).unwrap();
                let count = out.len().min(block.1.len() - offset);
                out[..count].copy_from_slice(&block.1[offset..offset + count]);
                cache.blocks.push_back(block);
                self.position += count as u64;
                return Ok(count);
            }
            cache = self.handle.changed.wait(cache).unwrap();
        }
    }
}

impl Seek for BufferedChunkMediaSource {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        if !self.is_seekable() {
            return Err(io::ErrorKind::Unsupported.into());
        }
        let position = match from {
            SeekFrom::Start(value) => Some(value),
            SeekFrom::Current(delta) => self.position.checked_add_signed(delta),
            SeekFrom::End(delta) => self.handle.meta.size.checked_add_signed(delta),
        };
        self.position = position
            .filter(|p| *p <= self.handle.meta.size)
            .ok_or(io::ErrorKind::InvalidInput)?;
        Ok(self.position)
    }
}

impl MediaSource for BufferedChunkMediaSource {
    fn is_seekable(&self) -> bool {
        self.handle.meta.seekable
    }
    fn byte_len(&self) -> Option<u64> {
        Some(self.handle.meta.size)
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    pub fn meta(size: u64) -> AudioTrackMeta {
        AudioTrackMeta {
            track_id: "test".into(),
            mime: "audio/wav".into(),
            size,
            seekable: true,
            initial_position: 0.,
            replay_gain: Default::default(),
        }
    }

    #[test]
    fn aligned_prefetch_and_cross_block_seek_hit_cache() {
        let router = Arc::new(ChunkRouter::default());
        let calls = Arc::new(Mutex::new(Vec::new()));
        let log = calls.clone();
        let target = router.clone();
        let mut source = BufferedChunkMediaSource::new(
            meta(CHUNK_SIZE + 2),
            Arc::new(move |req| {
                log.lock().unwrap().push((req.start, req.end));
                let bytes =
                    vec![(req.start / CHUNK_SIZE) as u8; (req.end - req.start + 1) as usize];
                target.complete(&req.request_id, Ok(&bytes));
                Ok(())
            }),
        )
        .unwrap();
        router.add(&source.handle());
        for _ in 0..2 {
            source.seek(SeekFrom::Start(CHUNK_SIZE - 1)).unwrap();
            let mut bytes = [0; 3];
            source.read_exact(&mut bytes).unwrap();
            assert_eq!(bytes, [0, 1, 1]);
        }
        assert_eq!(
            *calls.lock().unwrap(),
            [(0, CHUNK_SIZE - 1), (CHUNK_SIZE, CHUNK_SIZE + 1)]
        );
    }

    #[test]
    fn cancel_and_reject_wake_blocked_reads_and_ignore_late_replies() {
        for code in [AudioErrorCode::Cancelled, AudioErrorCode::PermissionDenied] {
            let (tx, rx) = mpsc::channel();
            let mut source = BufferedChunkMediaSource::new(
                meta(16),
                Arc::new(move |req| {
                    tx.send(req).unwrap();
                    Ok(())
                }),
            )
            .unwrap();
            let handle = source.handle();
            let worker = thread::spawn(move || source.read(&mut [0; 1]));
            let req = rx.recv_timeout(Duration::from_secs(1)).unwrap();
            if code == AudioErrorCode::Cancelled {
                handle.cancel(code);
            } else {
                assert!(handle.complete(&req.request_id, Err(code)));
            }
            assert!(!handle.complete(&req.request_id, Ok(&[0; 16])));
            assert_eq!(
                worker.join().unwrap().unwrap_err().to_string(),
                code.to_string()
            );
        }
    }
}
