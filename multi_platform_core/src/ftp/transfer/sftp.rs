//! SFTP bulk data stays on the authenticated session. russh-sftp 4 pipelines
//! reads and writes per file, subject to the limits negotiated with the server.
use super::{
    join_remote_relative_path, FtpManager, SftpSession, TransferControl, TransferRunResult,
};
use crate::ftp::{u64_to_i64, AsyncStream};
use anyhow::{ensure, Context, Result};
use futures_util::future::join_all;
use russh_sftp::{
    client::{error::Error as SftpError, Config},
    protocol::{OpenFlags, StatusCode},
};
use std::collections::VecDeque;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::fs;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

const WRITE_WINDOW: usize = 16;
const PACKET: u32 = 128 * 1024;
const SMALL_FILE: u64 = 128 * 1024;
const FILE_BATCH: usize = 8;
// Reserve room for the SFTP header and file handle so a buffer normally fits one write.
const CHUNK: usize = PACKET as usize - 512;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

// SFTP v3 has no dedicated "too many open files" status. A server can reject
// the OPEN with generic FAILURE while a local negotiated limit returns Limited.
// Data and CLOSE errors go through AsyncWrite as io::Error and must not be retried here.
fn may_be_handle_limit(error: &anyhow::Error) -> bool {
    match error.downcast_ref::<SftpError>() {
        Some(SftpError::Limited(_)) => true,
        Some(SftpError::Status(status)) => status.status_code == StatusCode::Failure,
        _ => false,
    }
}

pub(in crate::ftp) fn sftp_config() -> Config {
    Config {
        max_concurrent_reads: 16,
        max_concurrent_writes: WRITE_WINDOW,
        max_write_packet_len: PACKET,
        ..Config::default()
    }
}

pub(super) enum SftpPath {
    Local(PathBuf),
    Remote(Arc<SftpSession>, String),
}

impl SftpPath {
    fn child(&self, relative: &Path) -> Self {
        match self {
            Self::Local(root) => Self::Local(root.join(relative)),
            Self::Remote(session, root) => {
                Self::Remote(session.clone(), join_remote_relative_path(root, relative))
            }
        }
    }

    async fn open(&self, offset: u64, write: bool) -> Result<Box<dyn AsyncStream>> {
        let flags = match (write, offset) {
            (false, _) => OpenFlags::READ,
            (true, 0) => OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
            (true, _) => OpenFlags::WRITE,
        };
        match self {
            Self::Local(path) => {
                if write {
                    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
                        fs::create_dir_all(parent).await?;
                    }
                }
                let mut file = fs::OpenOptions::new()
                    .read(!write)
                    .write(write)
                    .create(write && offset == 0)
                    .truncate(write && offset == 0)
                    .open(path)
                    .await
                    .with_context(|| format!("failed to open local file {}", path.display()))?;
                if offset > 0 {
                    ensure!(
                        file.metadata().await?.len() >= offset,
                        "local file shorter than resume offset"
                    );
                    file.seek(SeekFrom::Start(offset)).await?;
                }
                Ok(Box::new(file))
            }
            Self::Remote(sftp, path) => {
                if offset > 0 && write {
                    ensure!(
                        sftp.metadata(path.as_str()).await?.len() >= offset,
                        "remote file shorter than resume offset"
                    );
                }
                let mut file = sftp
                    .open_with_flags(path.as_str(), flags)
                    .await
                    .with_context(|| format!("failed to open remote file {path}"))?;
                if offset > 0 {
                    file.seek(SeekFrom::Start(offset)).await?;
                }
                Ok(Box::new(file))
            }
        }
    }
}

// One clock and one contiguous checkpoint for the whole task, including directory jobs.
pub(super) struct SftpProgress<'a> {
    manager: &'a FtpManager,
    task_id: &'a str,
    control: Arc<TransferControl>,
    total: u64,
    initial: u64,
    transferred: u64,
    started: Instant,
    last_event: Instant,
}

impl<'a> SftpProgress<'a> {
    pub(super) fn new(
        manager: &'a FtpManager,
        task_id: &'a str,
        total: u64,
        initial: u64,
    ) -> Result<Self> {
        ensure!(initial <= total, "resume offset exceeds transfer size");
        let started = Instant::now();
        Ok(Self {
            manager,
            task_id,
            control: manager.get_task_control(task_id)?,
            total,
            initial,
            transferred: initial,
            started,
            last_event: started,
        })
    }

    pub(super) fn paused(&self) -> bool {
        self.control.pause_requested.load(Ordering::SeqCst)
    }

    pub(super) fn result(&self) -> TransferRunResult {
        if self.paused() {
            TransferRunResult::Paused(self.transferred)
        } else {
            TransferRunResult::Completed(self.transferred)
        }
    }

    fn checkpoint(&mut self, confirmed: u64) -> Result<()> {
        self.transferred = confirmed;
        let elapsed = self.started.elapsed().as_secs_f64();
        // Keep in-memory retry state exact, but avoid a full SQLite upsert and an IPC
        // event per packet. Pause, failure and completion always publish their state.
        self.manager.with_task_mut(self.task_id, |task| {
            task.transferred_size = u64_to_i64(confirmed);
            task.progress = if self.total > 0 {
                100.0 * confirmed as f64 / self.total as f64
            } else {
                0.0
            };
            task.speed_bytes_per_sec = if elapsed > 0.0 {
                (confirmed - self.initial) as f64 / elapsed
            } else {
                0.0
            };
        })?;
        if self.last_event.elapsed() >= PROGRESS_INTERVAL && confirmed < self.total {
            self.manager.emit_task(self.task_id, "taskProgress", None);
            self.last_event = Instant::now();
        }
        Ok(())
    }

    pub(super) async fn copy_file(
        &mut self,
        source: SftpPath,
        target: SftpPath,
        size: u64,
        offset: u64,
    ) -> Result<()> {
        if self.paused() {
            return Ok(());
        }
        let base = self.transferred - offset;
        let control = self.control.clone();
        let written = copy_data(
            &source,
            &target,
            size,
            offset,
            Some(&control),
            |confirmed| self.checkpoint(base + confirmed),
        )
        .await?;
        self.checkpoint(base + written)
    }

    pub(super) async fn copy_tree(
        mut self,
        target: SftpPath,
        files: impl Iterator<Item = (PathBuf, SftpPath, u64)>,
    ) -> Result<TransferRunResult> {
        let mut remaining = self.initial;
        let mut files = files.peekable();
        let mut parallel = true;
        while let Some((relative, source, size)) = files.next() {
            if self.paused() {
                break;
            }
            if remaining > 0 && remaining >= size {
                remaining -= size;
                continue;
            }
            self.manager
                .update_task_current_path(self.task_id, Some(&relative))?;
            let destination = target.child(&relative);
            if !parallel || remaining > 0 || size == 0 || size > SMALL_FILE {
                self.copy_file(source, destination, size, std::mem::take(&mut remaining))
                    .await?;
                continue;
            }

            // Small files spend most of their time waiting for OPEN, fsync and CLOSE.
            // Bound both open handles and pause latency. Always drain the batch, then
            // commit in plan order so a failure cannot advance past an incomplete file.
            let mut batch = vec![(source, destination, size)];
            while batch.len() < FILE_BATCH {
                let Some((path, source, size)) =
                    files.next_if(|(_, _, n)| (1..=SMALL_FILE).contains(n))
                else {
                    break;
                };
                batch.push((source, target.child(&path), size));
            }
            let results = join_all(batch.iter().map(|(source, target, size)| {
                copy_data(source, target, *size, 0, None, |_| Ok(()))
            }))
            .await;
            let multiple = batch.len() > 1;
            for ((source, destination, size), result) in batch.into_iter().zip(results) {
                match result {
                    Err(e) if multiple && may_be_handle_limit(&e) => {
                        parallel = false;
                        if self.paused() {
                            return Ok(self.result());
                        }
                        self.copy_file(source, destination, size, 0).await?;
                        if self.paused() {
                            return Ok(self.result());
                        }
                    }
                    other => self.checkpoint(self.transferred + other?)?,
                }
            }
        }
        Ok(self.result())
    }
}

async fn copy_data(
    source: &SftpPath,
    target: &SftpPath,
    size: u64,
    offset: u64,
    control: Option<&TransferControl>,
    mut checkpoint: impl FnMut(u64) -> Result<()>,
) -> Result<u64> {
    ensure!(offset <= size, "resume offset exceeds file size");
    let mut reader = source.open(offset, false).await?;
    // The target may be truncated. Only open it after opening the source.
    let mut writer = target.open(offset, true).await?;
    // Tokio may still have its last local write running on the blocking pool.
    let pending_limit = if matches!(target, SftpPath::Remote(..)) {
        WRITE_WINDOW
    } else {
        1
    };
    let mut pos = offset;
    let mut pending = VecDeque::with_capacity(pending_limit + 1);
    let remaining = |pos: u64| {
        if size == 0 {
            CHUNK
        } else {
            (size - pos).min(CHUNK as u64) as usize
        }
    };
    let mut buffer = vec![0; remaining(offset)];
    let result = async {
        while size == 0 || pos < size {
            if control.is_some_and(|ctrl| ctrl.pause_requested.load(Ordering::SeqCst)) {
                break;
            }
            let count = reader.read(&mut buffer[..remaining(pos)]).await?;
            if count == 0 {
                ensure!(size == 0, "unexpected EOF at byte {pos} of {size}");
                break;
            }
            writer.write_all(&buffer[..count]).await?;
            pos += count as u64;
            // A successful SFTP write can still be awaiting its STATUS. The client
            // drains the oldest ACK before enqueuing beyond the configured window.
            // Each write_all uses at least one packet, possibly several.
            pending.push_back(pos);
            if pending.len() > pending_limit {
                checkpoint(pending.pop_front().unwrap())?;
            }
        }
        Ok::<_, anyhow::Error>(())
    }
    .await;
    drop(reader);
    // Drain in-flight writes even on pause or a source failure. Only advance
    // through the tail once both remote errors and the CLOSE status are known.
    let flushed = writer.flush().await;
    let closed = writer.shutdown().await;
    result?;
    flushed?;
    closed?;
    Ok(pos)
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh_sftp::protocol::{
        Attrs, Data, FileAttributes, Handle, SftpHandle, Status, StatusCode,
    };
    use std::sync::Mutex;

    // Real v3 packets over a duplex stream, with deterministic short reads and
    // deferred WRITE/CLOSE failures. In particular handles may contain non-UTF8 bytes.
    #[derive(Default)]
    struct Peer {
        data: Arc<Mutex<Vec<u8>>>,
        fail_at: Option<usize>,
        fail_close: bool,
    }

    const HANDLE: &[u8] = &[0, 0x80, 0xff, 42];

    fn ok(id: u32) -> Status {
        Status {
            id,
            status_code: StatusCode::Ok,
            error_message: String::new(),
            language_tag: String::new(),
        }
    }

    impl russh_sftp::server::Handler for Peer {
        type Error = StatusCode;

        fn unimplemented(&self) -> StatusCode {
            StatusCode::OpUnsupported
        }

        async fn open(
            &mut self,
            id: u32,
            _: String,
            flags: OpenFlags,
            _: FileAttributes,
        ) -> Result<Handle, StatusCode> {
            if flags.contains(OpenFlags::TRUNCATE) {
                self.data.lock().unwrap().clear();
            }
            Ok(Handle {
                id,
                handle: HANDLE.into(),
            })
        }

        async fn stat(&mut self, id: u32, _: String) -> Result<Attrs, StatusCode> {
            let mut attrs = FileAttributes::empty();
            attrs.size = Some(self.data.lock().unwrap().len() as u64);
            Ok(Attrs { id, attrs })
        }

        async fn read(
            &mut self,
            id: u32,
            handle: SftpHandle,
            offset: u64,
            len: u32,
        ) -> Result<Data, StatusCode> {
            assert_eq!(handle.as_bytes(), HANDLE);
            let data = self.data.lock().unwrap();
            let start = offset as usize;
            if start >= data.len() {
                return Err(StatusCode::Eof);
            }
            let end = (start + len.min(8191) as usize).min(data.len());
            Ok(Data {
                id,
                data: data[start..end].to_vec(),
            })
        }

        async fn write(
            &mut self,
            id: u32,
            handle: SftpHandle,
            offset: u64,
            bytes: Vec<u8>,
        ) -> Result<Status, StatusCode> {
            assert_eq!(handle.as_bytes(), HANDLE);
            let start = offset as usize;
            if self.fail_at == Some(start) {
                self.fail_at = None;
                return Err(StatusCode::Failure);
            }
            let end = start + bytes.len();
            let mut data = self.data.lock().unwrap();
            if end > data.len() {
                data.resize(end, 0);
            }
            data[start..end].copy_from_slice(&bytes);
            Ok(ok(id))
        }

        async fn close(&mut self, id: u32, handle: SftpHandle) -> Result<Status, StatusCode> {
            assert_eq!(handle.as_bytes(), HANDLE);
            if self.fail_close {
                Err(StatusCode::Failure)
            } else {
                Ok(ok(id))
            }
        }
    }

    async fn remote(peer: Peer) -> SftpPath {
        let (server, client) = tokio::io::duplex(256 * 1024);
        tokio::spawn(russh_sftp::server::run(server, peer));
        let session = SftpSession::new_with_config(client, sftp_config())
            .await
            .unwrap();
        SftpPath::Remote(Arc::new(session), "/file".into())
    }

    fn payload(size: usize) -> Vec<u8> {
        (0..size).map(|i| (i % 251) as u8).collect()
    }

    #[tokio::test]
    async fn relay_handles_short_reads_binary_handles_and_early_eof() {
        let expected = payload(CHUNK * 3 + 777);
        let size = expected.len() as u64;
        let source = remote(Peer {
            data: Arc::new(Mutex::new(expected.clone())),
            ..Peer::default()
        })
        .await;
        let peer = Peer::default();
        let data = peer.data.clone();
        let target = remote(peer).await;
        let copied = copy_data(&source, &target, size, 0, None, |_| Ok(()))
            .await
            .unwrap();
        assert_eq!(copied, size);
        assert_eq!(*data.lock().unwrap(), expected);
        let err = copy_data(&source, &target, size + 7, 0, None, |_| Ok(()))
            .await
            .unwrap_err();
        assert!(err.to_string().contains("unexpected EOF"));
    }

    #[tokio::test]
    async fn upload_pause_drains_writes_and_resumes_at_exact_offset() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("source");
        let expected = payload(CHUNK * (WRITE_WINDOW + 9) + 71);
        let size = expected.len() as u64;
        fs::write(&path, &expected).await.unwrap();
        let source = SftpPath::Local(path);
        let peer = Peer::default();
        let data = peer.data.clone();
        let target = remote(peer).await;
        let control = TransferControl::new();
        let paused = copy_data(&source, &target, size, 0, Some(&control), |_| {
            control.pause_requested.store(true, Ordering::SeqCst);
            Ok(())
        })
        .await
        .unwrap();
        assert!(paused > 0 && paused < size);
        assert_eq!(
            data.lock().unwrap().as_slice(),
            &expected[..paused as usize]
        );
        let end = copy_data(&source, &target, size, paused, None, |_| Ok(()))
            .await
            .unwrap();
        assert_eq!(end, size);
        assert_eq!(*data.lock().unwrap(), expected);
    }

    #[tokio::test]
    async fn failed_write_cannot_be_skipped_by_a_later_ack_or_file_length() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("source");
        let expected = payload(CHUNK * (WRITE_WINDOW + 8));
        let size = expected.len() as u64;
        fs::write(&path, &expected).await.unwrap();
        let source = SftpPath::Local(path);
        let peer = Peer {
            fail_at: Some(CHUNK * 2),
            ..Peer::default()
        };
        let data = peer.data.clone();
        let target = remote(peer).await;
        let mut confirmed = 0;
        let result = copy_data(&source, &target, size, 0, None, |end| {
            confirmed = end;
            Ok(())
        })
        .await;
        assert!(result.is_err());
        assert!(confirmed <= (CHUNK * 2) as u64);
        assert!(data.lock().unwrap().len() > CHUNK * 3);
        copy_data(&source, &target, size, confirmed, None, |_| Ok(()))
            .await
            .unwrap();
        assert_eq!(*data.lock().unwrap(), expected);
    }

    #[tokio::test]
    async fn close_failure_is_not_a_successful_upload() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("empty");
        fs::write(&path, []).await.unwrap();
        let target = remote(Peer {
            fail_close: true,
            ..Peer::default()
        })
        .await;
        assert!(
            copy_data(&SftpPath::Local(path), &target, 0, 0, None, |_| Ok(()))
                .await
                .is_err()
        );
    }
}
