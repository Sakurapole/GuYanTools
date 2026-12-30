use crate::{
    model::{SegmentProgress, Settings, Task},
    names,
    partial::{Entity, PartialDownload, Resume, Segments, Validator},
    rate::RateLimit,
};
use futures_util::{stream::FuturesUnordered, StreamExt};
use guyantools_runtime_sdk::{NativeRuntimeClient, RuntimeSdkError};
use reqwest::{dns, header, redirect, Client, Response, StatusCode};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    collections::VecDeque,
    error::Error,
    fmt,
    fs::File,
    io::{self, Read, Seek, SeekFrom, Write},
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use url::Url;

const MAX_BYTES: u64 = 512 * 1024 * 1024 * 1024;
const PIECE_MIN: u64 = 1024 * 1024;
const PIECE_MAX: u64 = 16 * PIECE_MIN;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);

#[derive(Debug)]
pub struct Progress {
    pub received: u64,
    pub total: Option<u64>,
    pub speed: u64,
    pub connections: usize,
    pub resumable: bool,
    pub segments: Vec<SegmentProgress>,
}

#[derive(Debug)]
pub enum Update {
    Progress(Progress),
    Verifying,
    Retrying { attempt: usize, message: String },
}

#[derive(Debug)]
pub struct Completed {
    pub name: String,
    pub bytes: u64,
}

#[derive(Debug)]
enum DownloadError {
    Network(String),
    Local(String),
    RangeRejected,
}

impl DownloadError {
    fn message(self) -> String {
        match self {
            Self::Network(message) | Self::Local(message) => message,
            Self::RangeRejected => "服务器返回了不匹配的分段数据".into(),
        }
    }
}

impl From<io::Error> for DownloadError {
    fn from(error: io::Error) -> Self {
        Self::Local(format!("无法写入或校验下载文件（{error}）"))
    }
}

impl From<reqwest::Error> for DownloadError {
    fn from(error: reqwest::Error) -> Self {
        let mut source = error.source();
        while let Some(cause) = source {
            if let Some(policy) = cause.downcast_ref::<NetworkPolicyError>() {
                return Self::Local(policy.to_string());
            }
            source = cause.source();
        }
        if error.is_redirect() {
            return Self::Local("服务器重定向无效或目标不受支持".into());
        }
        let message = if error.is_timeout() {
            "等待服务器响应超时"
        } else {
            "网络连接中断"
        };
        Self::Network(message.into())
    }
}

pub fn parse_link(input: &str) -> Result<Url, String> {
    let mut url = Url::parse(input.trim()).map_err(|_| "链接格式无效".to_string())?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.host().is_none()
    {
        return Err("只支持不含用户名或密码的 HTTP(S) 链接".into());
    }
    url.set_fragment(None);
    Ok(url)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum NetworkAccess {
    Restricted,
    Unrestricted,
}

impl NetworkAccess {
    pub async fn from_host(host: &NativeRuntimeClient) -> Self {
        let reply = host
            .request_with_timeout(
                "runtime.host.network.is-unrestricted",
                serde_json::Value::Null,
                Duration::from_secs(5),
            )
            .await;
        match reply {
            Ok(reply) if reply.payload == Some(serde_json::Value::Bool(true)) => Self::Unrestricted,
            _ => Self::Restricted,
        }
    }

    pub fn parse_download_link(self, input: &str) -> Result<Url, String> {
        let url = parse_link(input)?;
        if self == Self::Unrestricted {
            return Ok(url);
        }
        let allowed = match url.host() {
            Some(url::Host::Ipv4(ip)) => public_address(ip.into()),
            Some(url::Host::Ipv6(ip)) => public_address(ip.into()),
            Some(url::Host::Domain(domain)) => {
                let domain = domain.trim_end_matches('.');
                domain.contains('.')
                    && !domain.ends_with(".localhost")
                    && !domain.ends_with(".local")
            }
            None => false,
        };
        if !allowed {
            return Err("此地址需要在主应用的插件权限中勾选「允许所有网络连接」".into());
        }
        Ok(url)
    }
}

fn public_address(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(ip) => {
            let [first, second, third, _] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_documentation()
                || matches!(
                    (first, second, third),
                    (0 | 224..=255, ..) | (100, 64..=127, _) | (192, 0, 0) | (198, 18 | 19, _)
                ))
        }
        IpAddr::V6(ip) => {
            if let Some(mapped) = ip.to_ipv4_mapped() {
                return public_address(mapped.into());
            }
            let [first, second, ..] = ip.segments();
            (0x2000..=0x3fff).contains(&first)
                && !matches!((first, second), (0x2001, 0xdb8) | (0x2002, _))
        }
    }
}

fn is_synthetic(address: IpAddr) -> bool {
    matches!(address, IpAddr::V4(ip) if matches!(ip.octets(), [198, 18 | 19, ..]))
}

#[derive(Debug)]
struct NetworkPolicyError(String);

impl fmt::Display for NetworkPolicyError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl Error for NetworkPolicyError {}

struct PublicDns {
    host: NativeRuntimeClient,
}

impl dns::Resolve for PublicDns {
    fn resolve(&self, name: dns::Name) -> dns::Resolving {
        let host = self.host.clone();
        Box::pin(async move {
            let hostname = name.as_str();
            let resolved: Vec<_> = tokio::net::lookup_host((hostname, 0)).await?.collect();
            let public: Vec<_> = resolved
                .iter()
                .copied()
                .filter(|address| public_address(address.ip()))
                .collect();
            if !public.is_empty() {
                return Ok(Box::new(public.into_iter()) as dns::Addrs);
            }
            if cfg!(target_os = "windows")
                && !resolved.is_empty()
                && resolved.iter().all(|address| is_synthetic(address.ip()))
            {
                let approved = host
                    .request_with_timeout(
                        "runtime.host.network.resolve-synthetic",
                        json!({ "hostname": hostname }),
                        Duration::from_secs(5),
                    )
                    .await;
                let address = match approved {
                    Ok(reply) => reply
                        .payload
                        .as_ref()
                        .and_then(|value| value.as_str())
                        .and_then(|value| value.parse::<IpAddr>().ok())
                        .filter(|address| is_synthetic(*address)),
                    Err(RuntimeSdkError::RequestRejected { message, .. })
                        if message == "NATIVE_CORE_CHANNEL_UNSUPPORTED" =>
                    {
                        return Err(NetworkPolicyError(
                            "请更新 GuYanTools 以使用插件网络白名单，或让代理为此域名返回真实 IP"
                                .into(),
                        )
                        .into())
                    }
                    Err(error) => return Err(error.into()),
                };
                if let Some(address) = address {
                    // Pin the verified address, including for a redirect's new host.
                    return Ok(Box::new(std::iter::once(SocketAddr::new(address, 0))) as dns::Addrs);
                }
                return Err(NetworkPolicyError(format!(
                    "{hostname} 的代理合成地址未获授权。请勾选插件权限「允许所有网络连接」，或在主应用中配置插件网络白名单"
                )).into());
            }
            Err(NetworkPolicyError(format!(
                "{hostname} 未解析到可用的公开 IP 地址。访问内网域名需勾选插件权限「允许所有网络连接」"
            ))
            .into())
        })
    }
}

#[derive(Default)]
struct Resource {
    entity: Entity,
    ranges: bool,
    name: Option<String>,
}

impl Resource {
    fn read(response: &Response) -> Result<Self, DownloadError> {
        let headers = response.headers();
        let get = |key| headers.get(key).and_then(|value| value.to_str().ok());
        let size = get(header::CONTENT_LENGTH).and_then(|value| value.parse::<u64>().ok());
        if size.is_some_and(|size| size > MAX_BYTES) {
            return Err(DownloadError::Local("文件超过 512 GiB 限制".into()));
        }
        let validator = get(header::ETAG)
            .filter(|value| value.starts_with('"') && value.ends_with('"'))
            .map(|value| Validator::Etag(value.into()))
            .or_else(|| {
                get(header::LAST_MODIFIED).map(|value| Validator::LastModified(value.into()))
            });
        Ok(Self {
            entity: Entity { size, validator },
            ranges: get(header::ACCEPT_RANGES)
                .is_some_and(|value| value.eq_ignore_ascii_case("bytes")),
            name: get(header::CONTENT_DISPOSITION).and_then(names::from_disposition),
        })
    }
}

#[derive(Clone)]
pub struct DownloadEngine {
    client: Client,
    network_access: NetworkAccess,
}

type Report<'a> = &'a (dyn Fn(Update) + Send + Sync);

struct Transfer<'a> {
    url: Url,
    task: &'a Task,
    partial: PartialDownload,
    limiter: &'a RateLimit,
    report: Report<'a>,
}

impl DownloadEngine {
    pub fn new(
        timeout_seconds: u64,
        host: &NativeRuntimeClient,
        network_access: NetworkAccess,
    ) -> Result<Self, String> {
        let timeout = Duration::from_secs(timeout_seconds);
        let mut builder = Client::builder()
            .no_proxy()
            .connect_timeout(timeout)
            .read_timeout(timeout)
            .redirect(redirect::Policy::custom(move |attempt| {
                if attempt.previous().len() >= 8 {
                    attempt.error("不允许访问此重定向目标")
                } else if let Err(error) =
                    network_access.parse_download_link(attempt.url().as_str())
                {
                    attempt.error(NetworkPolicyError(error))
                } else {
                    attempt.follow()
                }
            }))
            .user_agent("GuYanTools Download Manager/0.2");
        if network_access == NetworkAccess::Restricted {
            builder = builder.dns_resolver(Arc::new(PublicDns { host: host.clone() }));
        }
        builder
            .build()
            .map(|client| Self {
                client,
                network_access,
            })
            .map_err(|error| error.to_string())
    }

    pub fn network_access(&self) -> NetworkAccess {
        self.network_access
    }

    pub async fn download(
        &self,
        task: &Task,
        settings: &Settings,
        limiter: &RateLimit,
        report: Report<'_>,
    ) -> Result<Completed, String> {
        let transfer = Transfer {
            url: self.network_access.parse_download_link(&task.url)?,
            task,
            partial: PartialDownload::new(task)?,
            limiter,
            report,
        };
        let mut retries = 0;
        loop {
            match self.transfer(&transfer, settings.connections).await {
                Ok((bytes, name)) => {
                    report(Update::Verifying);
                    return transfer
                        .finish(bytes, name)
                        .await
                        .map_err(DownloadError::message);
                }
                Err(DownloadError::Network(message)) if retries < settings.retries => {
                    retries += 1;
                    report(Update::Retrying {
                        attempt: retries,
                        message,
                    });
                    tokio::time::sleep(Duration::from_secs(1 << (retries - 1).min(4))).await;
                }
                Err(error) => return Err(error.message()),
            }
        }
    }

    async fn transfer(
        &self,
        transfer: &Transfer<'_>,
        connections: usize,
    ) -> Result<(u64, Option<String>), DownloadError> {
        let head = self
            .client
            .head(transfer.url.clone())
            .header(header::ACCEPT_ENCODING, "identity")
            .send()
            .await;
        let resource = match head {
            Ok(head) if head.status().is_success() => Resource::read(&head)?,
            Err(error) => match error.into() {
                error @ DownloadError::Local(_) => return Err(error),
                _ => Resource::default(),
            },
            _ => Resource::default(),
        };
        let saved = transfer.partial.read_resume();
        let existing = transfer.partial.len()?.unwrap_or(0);
        if let Some(total) = resource.entity.size.filter(|size| *size >= PIECE_MIN * 2) {
            let segments = saved.as_ref().and_then(|saved| {
                let layout = saved.segments.as_ref()?;
                (saved.entity == resource.entity
                    && resource.entity.validator.is_some()
                    && existing == total
                    && (PIECE_MIN..=PIECE_MAX).contains(&layout.size)
                    && layout.completed.len() as u64 == total.div_ceil(layout.size))
                .then_some(layout)
            });
            if resource.ranges && (connections > 1 || segments.is_some()) {
                match self
                    .segmented(transfer, &resource.entity, total, connections, segments)
                    .await
                {
                    Ok(()) => return Ok((total, resource.name)),
                    Err(DownloadError::RangeRejected) => {
                        return self.single(transfer, resource, None, 0).await;
                    }
                    Err(error) => return Err(error),
                }
            }
        }
        self.single(transfer, resource, saved.as_ref(), existing)
            .await
    }

    async fn single(
        &self,
        transfer: &Transfer<'_>,
        head: Resource,
        saved: Option<&Resume>,
        existing: u64,
    ) -> Result<(u64, Option<String>), DownloadError> {
        let get = || {
            self.client
                .get(transfer.url.clone())
                .header(header::ACCEPT_ENCODING, "identity")
        };
        let saved = saved.filter(|saved| {
            existing > 0
                && saved.segments.is_none()
                && saved.entity.validator.is_some()
                && head
                    .entity
                    .validator
                    .as_ref()
                    .is_none_or(|value| Some(value) == saved.entity.validator.as_ref())
                && saved.entity.size.is_none_or(|size| existing <= size)
        });
        if saved
            .is_some_and(|saved| head.entity == saved.entity && head.entity.size == Some(existing))
        {
            transfer.meter(existing, Some(existing), 0, true, SegmentMeter::default());
            return Ok((existing, head.name));
        }
        let mut start = 0;
        let mut received_range = None;
        let response = if let Some(saved) = saved {
            let response = get()
                .header(header::RANGE, format!("bytes={existing}-"))
                .header(
                    header::IF_RANGE,
                    saved.entity.validator.as_ref().unwrap().value(),
                )
                .send()
                .await?;
            if response.status() == StatusCode::PARTIAL_CONTENT {
                if let Some(range) = ContentRange::read(&response).filter(|range| {
                    range.start == existing
                        && range.end + 1 == range.total
                        && saved.entity.size.is_none_or(|size| size == range.total)
                        && matches_validator(&response, saved.entity.validator.as_ref())
                }) {
                    start = existing;
                    received_range = Some(range);
                    response
                } else {
                    get().send().await?
                }
            } else if response.status() == StatusCode::RANGE_NOT_SATISFIABLE {
                get().send().await?
            } else {
                response
            }
        } else {
            get().send().await?
        };
        check_status(&response)?;
        if start == 0 && response.status() == StatusCode::PARTIAL_CONTENT {
            return Err(DownloadError::RangeRejected);
        }
        let resource = Resource::read(&response)?;
        let entity = if let Some(range) = received_range {
            Entity {
                size: Some(range.total),
                validator: saved.unwrap().entity.validator.clone(),
            }
        } else {
            resource.entity
        };
        let resumable = entity.validator.is_some() && (resource.ranges || head.ranges || start > 0);
        if start == 0 {
            transfer.partial.clear_resume()?;
        }
        let mut file = transfer.partial.open(start == 0)?;
        file.seek(SeekFrom::Start(start))?;
        transfer.partial.save_resume(&Resume {
            entity: entity.clone(),
            segments: None,
        })?;
        let meter = transfer.meter(start, entity.size, 1, resumable, SegmentMeter::default());
        let received = copy_body(response, start, entity.size, transfer.limiter, |_, data| {
            file.write_all(data)?;
            meter.advance(0, data.len());
            Ok(())
        })
        .await?;
        file.sync_data()?;
        meter.send(0);
        Ok((received, resource.name.or(head.name)))
    }

    async fn segmented(
        &self,
        transfer: &Transfer<'_>,
        entity: &Entity,
        total: u64,
        connections: usize,
        saved: Option<&Segments>,
    ) -> Result<(), DownloadError> {
        let piece_size = saved.map_or_else(
            || (total / (connections as u64 * 4)).clamp(PIECE_MIN, PIECE_MAX),
            |segments| segments.size,
        );
        let count = total.div_ceil(piece_size) as usize;
        let completed =
            saved.map_or_else(|| vec![false; count], |segments| segments.completed.clone());
        let segments = SegmentMeter::new(&completed, total, piece_size, connections);
        let initial = segments
            .progress
            .iter()
            .map(|segment| segment.received)
            .sum();
        let mut waiting = segments.pending_pieces(&completed);
        let active = connections.min(completed.iter().filter(|done| !**done).count());
        if saved.is_none() {
            transfer.partial.clear_resume()?;
        }
        let file = transfer.partial.open(saved.is_none())?;
        file.set_len(total)?;
        let file = Mutex::new(file);
        let meter = transfer.meter(
            initial,
            Some(total),
            active,
            entity.validator.is_some(),
            segments,
        );
        let mut resume = Resume {
            entity: entity.clone(),
            segments: Some(Segments {
                size: piece_size,
                completed: completed.clone(),
            }),
        };
        let mut jobs = FuturesUnordered::new();
        let next_piece = |index: usize| {
            let start = index as u64 * piece_size;
            let end = (start + piece_size).min(total) - 1;
            self.fetch_piece(
                transfer,
                ContentRange { start, end, total },
                entity.validator.as_ref(),
                &file,
                &meter,
                index,
            )
        };
        for index in waiting.by_ref().take(active) {
            jobs.push(next_piece(index));
        }
        while let Some(result) = jobs.next().await {
            let index = result?;
            file.lock().unwrap().sync_data()?;
            resume.segments.as_mut().unwrap().completed[index] = true;
            transfer.partial.save_resume(&resume)?;
            if let Some(index) = waiting.next() {
                jobs.push(next_piece(index));
            }
            meter.set_connections(jobs.len());
        }
        meter.send(0);
        Ok(())
    }

    async fn fetch_piece(
        &self,
        transfer: &Transfer<'_>,
        range: ContentRange,
        validator: Option<&Validator>,
        file: &Mutex<File>,
        meter: &Meter<'_>,
        index: usize,
    ) -> Result<usize, DownloadError> {
        let mut request = self
            .client
            .get(transfer.url.clone())
            .header(header::ACCEPT_ENCODING, "identity")
            .header(
                header::RANGE,
                format!("bytes={}-{}", range.start, range.end),
            );
        if let Some(validator) = validator {
            request = request.header(header::IF_RANGE, validator.value());
        }
        let response = request.send().await?;
        if response.status() == StatusCode::RANGE_NOT_SATISFIABLE {
            return Err(DownloadError::RangeRejected);
        }
        check_status(&response)?;
        if response.status() != StatusCode::PARTIAL_CONTENT
            || ContentRange::read(&response) != Some(range)
            || !matches_validator(&response, validator)
        {
            return Err(DownloadError::RangeRejected);
        }
        copy_body(
            response,
            range.start,
            Some(range.end + 1),
            transfer.limiter,
            |offset, bytes| {
                let mut file = file.lock().unwrap();
                file.seek(SeekFrom::Start(offset))?;
                file.write_all(bytes)?;
                meter.advance(index, bytes.len());
                Ok(())
            },
        )
        .await?;
        Ok(index)
    }
}

fn matches_validator(response: &Response, validator: Option<&Validator>) -> bool {
    let Some(validator) = validator else {
        return true;
    };
    let name = match validator {
        Validator::Etag(_) => header::ETAG,
        Validator::LastModified(_) => header::LAST_MODIFIED,
    };
    response
        .headers()
        .get(name)
        .is_none_or(|header| header.as_bytes() == validator.value().as_bytes())
}

fn check_status(response: &Response) -> Result<(), DownloadError> {
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let message = format!("服务器返回 HTTP {}", status.as_u16());
    Err(
        if status.is_server_error()
            || matches!(
                status,
                StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS
            )
        {
            DownloadError::Network(message)
        } else {
            DownloadError::Local(message)
        },
    )
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct ContentRange {
    start: u64,
    end: u64,
    total: u64,
}

impl ContentRange {
    fn read(response: &Response) -> Option<Self> {
        let header = response
            .headers()
            .get(header::CONTENT_RANGE)?
            .to_str()
            .ok()?;
        let (range, total) = header.strip_prefix("bytes ")?.split_once('/')?;
        let (start, end) = range.split_once('-')?;
        let (start, end, total) = (start.parse().ok()?, end.parse().ok()?, total.parse().ok()?);
        (start <= end && end < total && total <= MAX_BYTES).then_some(Self { start, end, total })
    }
}

async fn copy_body(
    response: Response,
    mut offset: u64,
    end: Option<u64>,
    limiter: &RateLimit,
    mut write: impl FnMut(u64, &[u8]) -> io::Result<()>,
) -> Result<u64, DownloadError> {
    let mut stream = response.bytes_stream();
    while let Some(item) = stream.next().await {
        let bytes = item?;
        if offset + bytes.len() as u64 > end.unwrap_or(MAX_BYTES) {
            return Err(DownloadError::Local(
                "服务器发送的数据超过预期大小或 512 GiB 限制".into(),
            ));
        }
        let mut consumed = 0;
        while consumed < bytes.len() {
            let count = limiter.take(bytes.len() - consumed).await;
            write(offset, &bytes[consumed..consumed + count])?;
            consumed += count;
            offset += count as u64;
        }
    }
    if end.is_some_and(|end| offset != end) {
        return Err(DownloadError::Network("服务器提前结束了数据传输".into()));
    }
    Ok(offset)
}

impl Transfer<'_> {
    fn meter(
        &self,
        received: u64,
        total: Option<u64>,
        connections: usize,
        resumable: bool,
        segments: SegmentMeter,
    ) -> Meter<'_> {
        let meter = Meter {
            report: self.report,
            total,
            resumable,
            sample: Mutex::new(Sample {
                received,
                last: received,
                at: Instant::now(),
                connections,
                segments,
            }),
        };
        meter.send(0);
        meter
    }

    async fn finish(
        &self,
        bytes: u64,
        suggested: Option<String>,
    ) -> Result<Completed, DownloadError> {
        if self.partial.len()? != Some(bytes) {
            return Err(DownloadError::Local("文件大小校验失败".into()));
        }
        if let Some(expected) = &self.task.sha256 {
            let mut file = File::open(&self.partial.path)?;
            let mut hasher = Sha256::new();
            let mut buffer = vec![0_u8; 128 * 1024];
            loop {
                let count = file.read(&mut buffer)?;
                if count == 0 {
                    break;
                }
                hasher.update(&buffer[..count]);
                tokio::task::yield_now().await;
            }
            if format!("{:x}", hasher.finalize()) != *expected {
                drop(file);
                self.partial.clear_resume()?;
                return Err(DownloadError::Local("SHA-256 校验失败".into()));
            }
        }
        let name = match (self.task.custom_name, suggested) {
            (false, Some(name)) => name,
            _ => self.task.name.clone(),
        };
        Ok(Completed {
            name: self.partial.publish(&name)?,
            bytes,
        })
    }
}

#[derive(Default)]
struct SegmentMeter {
    piece_count: usize,
    progress: Vec<SegmentProgress>,
}

impl SegmentMeter {
    fn new(completed: &[bool], total: u64, piece_size: u64, connections: usize) -> Self {
        let mut meter = Self {
            piece_count: completed.len(),
            progress: vec![SegmentProgress::default(); connections.min(completed.len())],
        };
        // Group adjacent Range pieces into at most one visible bar per configured connection.
        for (index, done) in completed.iter().enumerate() {
            let size = piece_size.min(total - index as u64 * piece_size);
            let segment = meter.segment_mut(index).unwrap();
            segment.total += size;
            if *done {
                segment.received += size;
            }
        }
        meter
    }

    fn segment_mut(&mut self, piece: usize) -> Option<&mut SegmentProgress> {
        let count = self.progress.len();
        if count == 0 {
            return None;
        }
        self.progress.get_mut(piece * count / self.piece_count)
    }

    fn pending_pieces<'a>(&self, completed: &'a [bool]) -> impl Iterator<Item = usize> + 'a {
        let count = self.progress.len();
        let mut groups: VecDeque<_> = (0..count)
            .map(|group| {
                let start = (group * self.piece_count).div_ceil(count);
                let end = ((group + 1) * self.piece_count).div_ceil(count);
                start..end
            })
            .collect();
        // Start one missing piece from each visible range before cycling back.
        std::iter::from_fn(move || {
            while let Some(mut group) = groups.pop_front() {
                if let Some(piece) = group.find(|&piece| !completed[piece]) {
                    groups.push_back(group);
                    return Some(piece);
                }
            }
            None
        })
    }
}

struct Sample {
    received: u64,
    last: u64,
    at: Instant,
    connections: usize,
    segments: SegmentMeter,
}

struct Meter<'a> {
    report: Report<'a>,
    total: Option<u64>,
    resumable: bool,
    sample: Mutex<Sample>,
}

impl Meter<'_> {
    fn advance(&self, piece: usize, count: usize) {
        let mut sample = self.sample.lock().unwrap();
        sample.received += count as u64;
        if let Some(segment) = sample.segments.segment_mut(piece) {
            segment.received += count as u64;
        }
        let elapsed = sample.at.elapsed();
        if elapsed >= PROGRESS_INTERVAL {
            let speed = ((sample.received - sample.last) as f64 / elapsed.as_secs_f64()) as u64;
            self.emit(&sample, speed);
            sample.last = sample.received;
            sample.at = Instant::now();
        }
    }

    fn set_connections(&self, connections: usize) {
        self.sample.lock().unwrap().connections = connections;
    }

    fn send(&self, speed: u64) {
        self.emit(&self.sample.lock().unwrap(), speed);
    }

    fn emit(&self, sample: &Sample, speed: u64) {
        (self.report)(Update::Progress(Progress {
            received: sample.received,
            speed,
            total: self.total,
            connections: sample.connections,
            resumable: self.resumable,
            segments: sample.segments.progress.clone(),
        }));
    }
}

#[cfg(test)]
mod tests;
