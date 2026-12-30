use super::*;
use crate::model::{Live, Status};
use std::fs;
use std::sync::atomic::{AtomicUsize, Ordering};
use tempfile::tempdir;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::Barrier,
    task::JoinHandle,
};
use uuid::Uuid;

struct Server {
    task: JoinHandle<()>,
    url: Url,
    data: Arc<Vec<u8>>,
    ranges: Arc<AtomicUsize>,
    complete_gets: Arc<AtomicUsize>,
}

struct FirstWave {
    ready: Barrier,
    starts: Mutex<Vec<u64>>,
    count: usize,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Server {
    async fn start(accept_range: bool) -> Self {
        Self::with_file(accept_range, 3 * PIECE_MIN + 135, None).await
    }

    async fn with_file(accept_range: bool, size: u64, first_wave: Option<Arc<FirstWave>>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}/file", listener.local_addr().unwrap())).unwrap();
        let data = Arc::new((0..size).map(|i| (i % 251) as u8).collect::<Vec<_>>());
        let ranges = Arc::new(AtomicUsize::new(0));
        let complete_gets = Arc::new(AtomicUsize::new(0));
        let task = {
            let (data, ranges, complete_gets) =
                (data.clone(), ranges.clone(), complete_gets.clone());
            tokio::spawn(async move {
                while let Ok((socket, _)) = listener.accept().await {
                    let (data, ranges, complete_gets) =
                        (data.clone(), ranges.clone(), complete_gets.clone());
                    let first_wave = first_wave.clone();
                    tokio::spawn(async move {
                        let _ = respond(
                            socket,
                            &data,
                            accept_range,
                            &ranges,
                            &complete_gets,
                            first_wave.as_deref(),
                        )
                        .await;
                    });
                }
            })
        };
        Self {
            task,
            url,
            data,
            ranges,
            complete_gets,
        }
    }
}

async fn respond(
    socket: TcpStream,
    data: &[u8],
    accept_range: bool,
    ranges: &AtomicUsize,
    complete_gets: &AtomicUsize,
    first_wave: Option<&FirstWave>,
) -> io::Result<()> {
    let mut socket = BufReader::new(socket);
    let mut first = String::new();
    socket.read_line(&mut first).await?;
    let head = first.starts_with("HEAD ");
    let mut range = None;
    loop {
        let mut line = String::new();
        if socket.read_line(&mut line).await? == 0 || line == "\r\n" {
            break;
        }
        if let Some(value) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
            let (start, end) = value.trim().split_once('-').unwrap();
            range = Some((
                start.parse::<usize>().unwrap(),
                end.parse().unwrap_or(data.len() - 1),
            ));
        }
    }
    if let Some((start, _)) = range {
        let index = ranges.fetch_add(1, Ordering::Relaxed);
        if let Some(wave) = first_wave.filter(|wave| index < wave.count) {
            wave.starts.lock().unwrap().push(start as u64);
            // A serial transfer cannot pass: keep every initial response pending.
            wave.ready.wait().await;
        }
    } else if !head {
        complete_gets.fetch_add(1, Ordering::Relaxed);
    }
    let (status, range_header, body) = match range {
        Some((start, end)) if accept_range => (
            "206 Partial Content",
            format!("Content-Range: bytes {start}-{end}/{}\r\n", data.len()),
            &data[start..=end],
        ),
        _ => ("200 OK", String::new(), data),
    };
    let header = format!(
        "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {}\r\n{range_header}\
         Accept-Ranges: bytes\r\nETag: \"stable\"\r\nContent-Disposition: attachment; filename=\"result.bin\"\r\n\r\n",
        body.len()
    );
    socket.get_mut().write_all(header.as_bytes()).await?;
    if !head {
        socket.get_mut().write_all(body).await?;
    }
    Ok(())
}

fn task(server: &Server, folder: &tempfile::TempDir) -> Task {
    Task {
        id: Uuid::new_v4(),
        url: server.url.to_string(),
        directory: fs::canonicalize(folder.path()).unwrap(),
        name: "file.bin".into(),
        custom_name: false,
        sha256: Some(format!("{:x}", Sha256::digest(server.data.as_slice()))),
        status: Status::Connecting,
        total: None,
        received: 0,
        segments: Vec::new(),
        resumable: false,
        error: String::new(),
        live: Live::default(),
    }
}

#[test]
fn explicit_network_access_controls_http_destinations() {
    let restricted = NetworkAccess::Restricted;
    let unrestricted = NetworkAccess::Unrestricted;
    assert!(restricted
        .parse_download_link("https://example.com/file")
        .is_ok());
    for url in [
        "http://localhost/file",
        "http://127.0.0.1/file",
        "http://[::1]/file",
        "http://storage.local/file",
        "http://192.168.1.2/file",
        "http://198.18.0.3/file",
    ] {
        assert!(restricted.parse_download_link(url).is_err(), "{url}");
        assert!(unrestricted.parse_download_link(url).is_ok(), "{url}");
    }
    for url in [
        "ftp://example.com/file",
        "file:///c:/secret",
        "http://user:password@example.com/file",
    ] {
        assert!(unrestricted.parse_download_link(url).is_err(), "{url}");
    }
}

async fn fetch_fixture(
    server: &Server,
    task: &Task,
    connections: usize,
) -> (Completed, Vec<Progress>) {
    let limiter = RateLimit::new(0);
    let samples = Mutex::new(Vec::new());
    let transfer = Transfer {
        url: server.url.clone(),
        task,
        partial: PartialDownload::new(task).unwrap(),
        limiter: &limiter,
        report: &|update| {
            if let Update::Progress(progress) = update {
                samples.lock().unwrap().push(progress);
            }
        },
    };
    let engine = DownloadEngine {
        client: Client::builder().no_proxy().build().unwrap(),
        network_access: NetworkAccess::Unrestricted,
    };
    let (size, name) = engine.transfer(&transfer, connections).await.unwrap();
    let result = transfer.finish(size, name).await.unwrap();
    (result, samples.into_inner().unwrap())
}

#[tokio::test]
async fn starts_overlapping_range_requests_in_distinct_progress_segments() {
    let connections = 4;
    let wave = Arc::new(FirstWave {
        ready: Barrier::new(connections),
        starts: Mutex::new(Vec::new()),
        count: connections,
    });
    let server = Server::with_file(true, 16 * PIECE_MIN, Some(wave.clone())).await;
    let temp = tempdir().unwrap();
    let task = task(&server, &temp);
    let (result, samples) = tokio::time::timeout(
        Duration::from_secs(8),
        fetch_fixture(&server, &task, connections),
    )
    .await
    .expect("the server needs four parallel range requests to release the first wave");
    let mut starts = wave.starts.lock().unwrap().clone();
    starts.sort_unstable();
    assert_eq!(starts, [0, 4 * PIECE_MIN, 8 * PIECE_MIN, 12 * PIECE_MIN]);
    assert_eq!(server.ranges.load(Ordering::Relaxed), 16);
    assert_eq!(server.complete_gets.load(Ordering::Relaxed), 0);
    assert_eq!(samples[0].connections, 4);
    assert_eq!(result.bytes, 16 * PIECE_MIN);
}

#[tokio::test]
async fn resumes_completed_segments_without_overwriting_existing_files() {
    let server = Server::start(true).await;
    let temp = tempdir().unwrap();
    let task = task(&server, &temp);
    let partial = PartialDownload::new(&task).unwrap();
    let mut file = partial.open(true).unwrap();
    file.set_len(server.data.len() as u64).unwrap();
    file.seek(SeekFrom::Start(PIECE_MIN)).unwrap();
    file.write_all(&server.data[PIECE_MIN as usize..(2 * PIECE_MIN) as usize])
        .unwrap();
    drop(file);
    partial
        .save_resume(&Resume {
            entity: Entity {
                size: Some(server.data.len() as u64),
                validator: Some(Validator::Etag("\"stable\"".into())),
            },
            segments: Some(Segments {
                size: PIECE_MIN,
                completed: vec![false, true, false, false],
            }),
        })
        .unwrap();
    fs::write(task.directory.join("result.bin"), b"keep this").unwrap();

    let (result, samples) = fetch_fixture(&server, &task, 4).await;
    assert_eq!(
        samples[0]
            .segments
            .iter()
            .map(|part| part.received)
            .collect::<Vec<_>>(),
        [0, PIECE_MIN, 0, 0]
    );
    let final_sample = samples.last().unwrap();
    assert_eq!(final_sample.received, result.bytes);
    assert_eq!(final_sample.connections, 0);
    assert!(final_sample
        .segments
        .iter()
        .all(|segment| segment.received == segment.total));
    assert_eq!(server.ranges.load(Ordering::Relaxed), 3);
    assert_eq!(server.complete_gets.load(Ordering::Relaxed), 0);
    assert_eq!(result.name, "result (2).bin");
    assert_eq!(
        fs::read(task.directory.join(result.name)).unwrap(),
        *server.data
    );
    assert_eq!(
        fs::read(task.directory.join("result.bin")).unwrap(),
        b"keep this"
    );
    assert!(!partial.metadata.exists());
}

#[tokio::test]
async fn falls_back_to_a_full_stream_when_the_server_ignores_range() {
    let server = Server::start(false).await;
    let temp = tempdir().unwrap();
    let task = task(&server, &temp);
    let (result, samples) = fetch_fixture(&server, &task, 4).await;
    assert!(!samples[0].segments.is_empty());
    assert!(samples.last().unwrap().segments.is_empty());
    assert!(server.ranges.load(Ordering::Relaxed) > 0);
    assert_eq!(server.complete_gets.load(Ordering::Relaxed), 1);
    assert_eq!(result.bytes, server.data.len() as u64);
    assert_eq!(
        fs::read(task.directory.join(result.name)).unwrap(),
        *server.data
    );
}

#[tokio::test]
async fn resumes_a_verified_single_stream_from_the_on_disk_length() {
    let server = Server::start(true).await;
    let temp = tempdir().unwrap();
    let task = task(&server, &temp);
    let part = PartialDownload::new(&task).unwrap();
    part.open(true)
        .unwrap()
        .write_all(&server.data[..1024])
        .unwrap();
    part.save_resume(&Resume {
        entity: Entity {
            size: Some(server.data.len() as u64),
            validator: Some(Validator::Etag("\"stable\"".into())),
        },
        segments: None,
    })
    .unwrap();
    let (result, _) = fetch_fixture(&server, &task, 1).await;
    assert_eq!(server.ranges.load(Ordering::Relaxed), 1);
    assert_eq!(server.complete_gets.load(Ordering::Relaxed), 0);
    assert_eq!(
        fs::read(task.directory.join(result.name)).unwrap(),
        *server.data
    );
}
