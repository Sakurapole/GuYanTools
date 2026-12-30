mod http;
mod model;
mod names;
mod partial;
mod rate;

use chrono::{Local, Timelike};
use guyantools_runtime_sdk::{ErrorPayload, MessageType, NativeRuntimeClient};
use http::{Completed, DownloadEngine, NetworkAccess, Update};
use model::{
    directory, display_directory, saved_directory, Live, Queue, Schedule, SegmentProgress, Status,
    Task, MAX_TASKS, STORAGE_KEY,
};
use partial::PartialDownload;
use rate::RateLimit;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::Arc,
    time::Duration,
};
use tokio::{
    sync::{mpsc, oneshot},
    task::JoinHandle,
};
use uuid::Uuid;

struct Running {
    stop: Option<oneshot::Sender<()>>,
    next: Status,
    worker: JoinHandle<()>,
}

enum Event {
    Updated(Uuid, Update),
    Finished(Uuid, Option<Result<Completed, String>>),
}

struct Core {
    queue: Queue,
    running: HashMap<Uuid, Running>,
    engine: DownloadEngine,
    limiter: Arc<RateLimit>,
    events: mpsc::UnboundedSender<Event>,
}

#[derive(Deserialize)]
struct AddTaskInput {
    url: String,
    directory_path: Option<PathBuf>,
    custom_name: Option<String>,
    sha256: Option<String>,
    paused: Option<bool>,
}

#[derive(Deserialize)]
struct TaskSelection {
    task_id: Option<Uuid>,
    #[serde(default)]
    task_ids: Vec<Uuid>,
    #[serde(default)]
    delete_files: bool,
}

impl TaskSelection {
    fn ids(mut self) -> Result<HashSet<Uuid>, ErrorPayload> {
        self.task_ids.extend(self.task_id);
        if self.task_ids.is_empty() || self.task_ids.len() > MAX_TASKS {
            return Err(invalid("请选择要操作的任务"));
        }
        Ok(self.task_ids.into_iter().collect())
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct SettingsPatch {
    directory_path: Option<PathBuf>,
    clear_directory: bool,
    parallel: Option<usize>,
    connections: Option<usize>,
    limit_kib: Option<u32>,
    retries: Option<usize>,
    timeout_seconds: Option<u64>,
    start_on_add: Option<bool>,
    schedule: Option<Schedule>,
}

#[derive(Deserialize)]
struct HoldInput {
    held: bool,
}

#[derive(Deserialize)]
struct RevealInput {
    task_id: Uuid,
}

#[derive(Serialize)]
struct TaskProgress<'a> {
    id: Uuid,
    status: Status,
    received: u64,
    total: Option<u64>,
    segments: &'a [SegmentProgress],
    resumable: bool,
    error: &'a str,
    #[serde(flatten)]
    live: &'a Live,
}

impl<'a> From<&'a Task> for TaskProgress<'a> {
    fn from(task: &'a Task) -> Self {
        Self {
            id: task.id,
            status: task.status,
            received: task.received,
            total: task.total,
            segments: &task.segments,
            resumable: task.resumable,
            error: &task.error,
            live: &task.live,
        }
    }
}

fn task_view(task: &Task) -> Value {
    let mut value = json!(TaskProgress::from(task));
    value["url"] = json!(task.url);
    value["directory"] = json!(display_directory(&task.directory));
    value["name"] = json!(task.name);
    value["sha256"] = json!(task.sha256);
    value["custom_name"] = json!(task.custom_name);
    value
}

fn settings_view(queue: &Queue) -> Value {
    let mut settings = json!(queue.settings);
    settings["directory"] = json!(display_directory(&queue.settings.directory));
    settings
}

fn invalid(message: impl Into<String>) -> ErrorPayload {
    ErrorPayload {
        code: "INVALID_INPUT".into(),
        message: message.into(),
        retryable: false,
    }
}

fn invalid_method() -> ErrorPayload {
    ErrorPayload {
        code: "METHOD_NOT_FOUND".into(),
        message: "下载核心不支持此操作".into(),
        retryable: false,
    }
}

#[cfg(windows)]
fn reveal_download(task: &Task) -> Result<(), String> {
    use std::{
        os::windows::process::CommandExt,
        process::{Command, Stdio},
    };

    let directory = saved_directory(&task.directory)?;
    let windows = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or("找不到 Windows 资源管理器")?;
    let mut explorer = Command::new(windows.join("explorer.exe"));
    let file = directory.join(&task.name);
    if file.is_file() {
        explorer.raw_arg(format!("/select,\"{}\"", display_directory(&file)));
    } else {
        explorer.arg(display_directory(&directory));
    }
    explorer
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("无法打开下载位置（{error}）"))
}

#[cfg(not(windows))]
fn reveal_download(_: &Task) -> Result<(), String> {
    Err("当前平台暂不支持打开下载位置".into())
}

fn input<T: for<'de> Deserialize<'de>>(payload: Option<Value>) -> Result<T, ErrorPayload> {
    serde_json::from_value(payload.unwrap_or(Value::Null)).map_err(|_| invalid("下载请求参数无效"))
}

async fn restore_queue(client: &NativeRuntimeClient) -> Result<Queue, Box<dyn std::error::Error>> {
    let response = client
        .request("runtime.host.storage.get", json!({ "key": STORAGE_KEY }))
        .await?;
    let mut queue = match response.payload {
        None | Some(Value::Null) => Queue::default(),
        Some(Value::String(raw)) => serde_json::from_str::<Queue>(&raw)?,
        Some(value) => serde_json::from_value::<Queue>(value)?,
    };
    queue.restore()?;
    Ok(queue)
}

async fn persist_queue(client: &NativeRuntimeClient, queue: &Queue) -> Result<(), ErrorPayload> {
    let error = || ErrorPayload {
        code: "STORAGE_FAILED".into(),
        message: "保存下载队列或设置失败，请重试".into(),
        retryable: true,
    };
    let value = serde_json::to_string(queue).map_err(|_| error())?;
    client
        .request_with_timeout(
            "runtime.host.storage.set",
            json!({ "key": STORAGE_KEY, "value": value }),
            Duration::from_secs(8),
        )
        .await
        .map_err(|_| error())?;
    Ok(())
}

fn schedule_open(queue: &Queue) -> bool {
    let local = Local::now();
    queue
        .settings
        .schedule
        .allows((local.hour() * 60 + local.minute()) as u16)
}

impl Core {
    fn new(
        queue: Queue,
        events: mpsc::UnboundedSender<Event>,
        client: &NativeRuntimeClient,
        network_access: NetworkAccess,
    ) -> Result<Self, String> {
        Ok(Self {
            running: HashMap::new(),
            engine: DownloadEngine::new(queue.settings.timeout_seconds, client, network_access)?,
            limiter: Arc::new(RateLimit::new(queue.settings.limit_kib)),
            queue,
            events,
        })
    }

    fn snapshot(&self, with_settings: bool, sequence: u64) -> Value {
        let tasks: Vec<_> = self.queue.tasks.iter().map(task_view).collect();
        if with_settings {
            json!({
                "tasks": tasks, "settings": settings_view(&self.queue),
                "held": self.queue.held, "schedule_open": schedule_open(&self.queue), "sequence": sequence,
            })
        } else {
            json!(tasks)
        }
    }

    async fn invoke(
        &mut self,
        client: &NativeRuntimeClient,
        method: &str,
        payload: Option<Value>,
        sequence: u64,
    ) -> Result<Value, ErrorPayload> {
        if method == "download.queue.get" {
            return Ok(self.snapshot(
                payload
                    .as_ref()
                    .and_then(|value| value["with_settings"].as_bool())
                    .unwrap_or(false),
                sequence,
            ));
        }
        if method == "download.task.reveal" {
            let id = input::<RevealInput>(payload)?.task_id;
            let task = self
                .queue
                .tasks
                .iter()
                .find(|task| task.id == id && task.status == Status::Done)
                .ok_or_else(|| invalid("找不到已完成的下载任务"))?;
            reveal_download(task).map_err(invalid)?;
            return Ok(Value::Null);
        }
        if method == "download.task.remove" {
            let selection = input::<TaskSelection>(payload)?;
            let delete_files = selection.delete_files;
            let ids = selection.ids()?;
            let removed: Vec<_> = self
                .queue
                .tasks
                .iter()
                .filter(|task| ids.contains(&task.id))
                .cloned()
                .collect();
            for task in &removed {
                if self.running.contains_key(&task.id) {
                    self.stop(task.id, Status::Canceled);
                }
            }
            for task in &removed {
                if let Some(running) = self.running.remove(&task.id) {
                    let _ = running.worker.await;
                }
            }
            let mut next = self.queue.clone();
            next.tasks.retain(|task| !ids.contains(&task.id));
            persist_queue(client, &next).await?;
            self.queue = next;
            let mut cleanup_failed = 0;
            let mut files_deleted = 0;
            for task in &removed {
                let cleanup = if delete_files {
                    if task.status == Status::Done {
                        PartialDownload::discard_completed(task).map_err(|_| ())
                    } else {
                        PartialDownload::new(task)
                            .map_err(|_| ())
                            .and_then(|part| part.discard().map_err(|_| ()))
                    }
                } else if task.status != Status::Done {
                    PartialDownload::new(task)
                        .map_err(|_| ())
                        .and_then(|part| part.discard().map_err(|_| ()))
                } else {
                    Ok::<(), ()>(())
                };
                if cleanup.is_err() {
                    cleanup_failed += 1;
                } else if delete_files {
                    files_deleted += 1;
                }
            }
            return Ok(json!({
                "changed": removed.len(),
                "cleanup_failed": cleanup_failed,
                "files_deleted": files_deleted,
            }));
        }
        let mut next = self.queue.clone();
        let mut stops = Vec::new();
        let reply = match method {
            "download.settings.update" => {
                let patch: SettingsPatch = input(payload)?;
                let settings = &mut next.settings;
                if let Some(path) = patch.directory_path {
                    settings.directory = directory(&path).map_err(invalid)?;
                } else if patch.clear_directory {
                    settings.directory.clear();
                }
                settings.parallel = patch.parallel.unwrap_or(settings.parallel);
                settings.connections = patch.connections.unwrap_or(settings.connections);
                settings.limit_kib = patch.limit_kib.unwrap_or(settings.limit_kib);
                settings.retries = patch.retries.unwrap_or(settings.retries);
                settings.timeout_seconds =
                    patch.timeout_seconds.unwrap_or(settings.timeout_seconds);
                settings.start_on_add = patch.start_on_add.unwrap_or(settings.start_on_add);
                if let Some(schedule) = patch.schedule {
                    settings.schedule = schedule;
                }
                settings.validate().map_err(invalid)?;
                settings_view(&next)
            }
            "download.task.add" => {
                let add: AddTaskInput = input(payload)?;
                let dir = match add.directory_path {
                    Some(path) => directory(&path),
                    None => saved_directory(&next.settings.directory),
                }
                .map_err(invalid)?;
                let (added, skipped) = next
                    .add(
                        &add.url,
                        dir,
                        add.custom_name.as_deref().unwrap_or_default(),
                        add.sha256.as_deref().unwrap_or_default(),
                        add.paused.unwrap_or(!next.settings.start_on_add),
                        self.engine.network_access(),
                    )
                    .map_err(invalid)?;
                let mut reply = task_view(next.tasks.last().unwrap());
                reply["added"] = json!(added);
                reply["skipped"] = json!(skipped);
                reply
            }
            "download.queue.hold" => {
                next.held = input::<HoldInput>(payload)?.held;
                json!({ "held": next.held })
            }
            "download.task.start"
            | "download.task.resume"
            | "download.task.pause"
            | "download.task.cancel"
            | "download.task.prioritize" => {
                let ids = input::<TaskSelection>(payload)?.ids()?;
                let mut changed = 0;
                if method == "download.task.prioritize" {
                    let prioritized =
                        |task: &Task| ids.contains(&task.id) && task.status == Status::Waiting;
                    changed = next.tasks.iter().filter(|task| prioritized(task)).count();
                    next.tasks.sort_by_key(|task| !prioritized(task));
                } else {
                    for task in next.tasks.iter_mut().filter(|task| ids.contains(&task.id)) {
                        let requested = match method {
                            "download.task.start" | "download.task.resume"
                                if matches!(
                                    task.status,
                                    Status::Paused | Status::Failed | Status::Canceled
                                ) =>
                            {
                                Status::Waiting
                            }
                            "download.task.pause"
                                if task.status.running() || task.status == Status::Waiting =>
                            {
                                Status::Paused
                            }
                            "download.task.cancel"
                                if !matches!(task.status, Status::Done | Status::Canceled) =>
                            {
                                Status::Canceled
                            }
                            _ => continue,
                        };
                        if task.status.running() {
                            stops.push((task.id, requested));
                            task.status = Status::Pausing;
                        } else {
                            task.status = requested;
                            task.error.clear();
                        }
                        task.live = Live::default();
                        changed += 1;
                    }
                }
                json!({ "changed": changed })
            }
            _ => return Err(invalid_method()),
        };
        let engine = if next.settings.timeout_seconds != self.queue.settings.timeout_seconds {
            Some(
                DownloadEngine::new(
                    next.settings.timeout_seconds,
                    client,
                    self.engine.network_access(),
                )
                .map_err(invalid)?,
            )
        } else {
            None
        };
        persist_queue(client, &next).await?;
        self.queue = next;
        if let Some(engine) = engine {
            self.engine = engine;
        }
        self.limiter.set(self.queue.settings.limit_kib);
        for (id, status) in stops {
            self.stop(id, status);
        }
        Ok(reply)
    }

    fn stop(&mut self, id: Uuid, next: Status) {
        if let Some(running) = self.running.get_mut(&id) {
            running.next = next;
            if let Some(stop) = running.stop.take() {
                let _ = stop.send(());
            }
        }
    }

    fn schedule_needed(&self) -> bool {
        !self.queue.held
            && self.queue.settings.schedule.enabled
            && (!self.running.is_empty()
                || self
                    .queue
                    .tasks
                    .iter()
                    .any(|task| task.status == Status::Waiting))
    }

    fn reconcile(&mut self) -> bool {
        if self.queue.held || !schedule_open(&self.queue) {
            let ids: Vec<_> = self
                .queue
                .tasks
                .iter_mut()
                .filter_map(|task| {
                    if self
                        .running
                        .get(&task.id)
                        .is_some_and(|run| run.stop.is_some())
                    {
                        task.status = Status::Pausing;
                        task.live = Live::default();
                        return Some(task.id);
                    }
                    None
                })
                .collect();
            let changed = !ids.is_empty();
            for id in ids {
                self.stop(id, Status::Waiting);
            }
            return changed;
        }
        let capacity = self
            .queue
            .settings
            .parallel
            .saturating_sub(self.running.len());
        let tasks: Vec<_> = self
            .queue
            .tasks
            .iter_mut()
            .filter(|task| task.status == Status::Waiting)
            .take(capacity)
            .map(|task| {
                task.status = Status::Connecting;
                task.error.clear();
                task.clone()
            })
            .collect();
        let changed = !tasks.is_empty();
        for task in tasks {
            self.start(task);
        }
        changed
    }

    fn start(&mut self, task: Task) {
        let id = task.id;
        let (stop, cancelled) = oneshot::channel();
        let (engine, settings, limiter, events) = (
            self.engine.clone(),
            self.queue.settings.clone(),
            self.limiter.clone(),
            self.events.clone(),
        );
        let worker = tokio::spawn(async move {
            let report = |update| {
                let _ = events.send(Event::Updated(id, update));
            };
            let result = tokio::select! {
                biased;
                _ = cancelled => None,
                result = engine.download(&task, &settings, &limiter, &report) => Some(result),
            };
            let _ = events.send(Event::Finished(id, result));
        });
        self.running.insert(
            id,
            Running {
                stop: Some(stop),
                next: Status::Paused,
                worker,
            },
        );
    }

    fn progress(&mut self, id: Uuid, update: Update) -> Option<Value> {
        let task = self.queue.task_mut(id)?;
        if !self.running.contains_key(&id) || task.status == Status::Pausing {
            return None;
        }
        match update {
            Update::Progress(progress) => {
                task.status = Status::Downloading;
                task.received = progress.received;
                task.total = progress.total;
                task.segments = progress.segments;
                task.resumable = progress.resumable;
                task.live.speed = progress.speed;
                task.live.connections = progress.connections;
                task.error.clear();
            }
            Update::Verifying => {
                task.status = Status::Verifying;
                task.live.speed = 0;
                task.live.connections = 0;
            }
            Update::Retrying { attempt, message } => {
                task.status = Status::Retrying;
                task.live = Live {
                    attempt,
                    ..Live::default()
                };
                task.error = message;
            }
        }
        Some(json!(TaskProgress::from(&*task)))
    }

    fn finish(&mut self, id: Uuid, result: Option<Result<Completed, String>>) -> bool {
        let Some(running) = self.running.remove(&id) else {
            return false;
        };
        let Some(task) = self.queue.task_mut(id) else {
            return false;
        };
        task.live = Live::default();
        let stopped = running.stop.is_none();
        task.status = match result {
            Some(Ok(completed)) => {
                task.name = completed.name;
                task.received = completed.bytes;
                task.total = Some(completed.bytes);
                task.error.clear();
                Status::Done
            }
            Some(Err(message)) if !stopped => {
                task.error = message;
                Status::Failed
            }
            _ => {
                task.error.clear();
                running.next
            }
        };
        true
    }
}

async fn emit(client: &NativeRuntimeClient, sequence: &mut u64, channel: &str, payload: Value) {
    *sequence += 1;
    let _ = client.emit(channel, payload, Some(*sequence)).await;
}

async fn queue_changed(client: &NativeRuntimeClient, sequence: &mut u64) {
    emit(client, sequence, "download.queue.changed", Value::Null).await;
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let client = NativeRuntimeClient::connect_from_stdin().await?;
    let (events_tx, mut events_rx) = mpsc::unbounded_channel();
    // The host replaces the native core when the plugin's permissions change.
    let network_access = NetworkAccess::from_host(&client).await;
    let mut core = Core::new(
        restore_queue(&client).await?,
        events_tx,
        &client,
        network_access,
    )?;
    let mut sequence = 0;
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut previous_schedule = schedule_open(&core.queue);
    loop {
        tokio::select! {
            Some(event) = events_rx.recv() => match event {
                Event::Updated(id, update) => {
                    if let Some(progress) = core.progress(id, update) {
                        emit(&client, &mut sequence, "download.progress", progress).await;
                    }
                }
                Event::Finished(id, result) => {
                    if !core.finish(id, result) { continue; }
                    if let Some(task) = core.queue.tasks.iter().find(|task| task.id == id) {
                        emit(&client, &mut sequence, "download.task.completed", task_view(task)).await;
                    }
                    if let Err(error) = persist_queue(&client, &core.queue).await {
                        emit(&client, &mut sequence, "download.queue.error", json!({ "message": error.message })).await;
                    }
                    core.reconcile();
                    queue_changed(&client, &mut sequence).await;
                }
            },
            message = client.recv() => {
                let Some(message) = message else { break };
                if message.message_type != MessageType::Request { continue; }
                let Some(id) = message.id else { continue };
                let Some(method) = message.channel.as_deref().and_then(|channel| channel.strip_prefix("native-core:")) else {
                    client.respond(id, Err(invalid_method())).await?;
                    continue;
                };
                let result = core.invoke(&client, method, message.payload, sequence).await;
                let changed = result.is_ok()
                    && !matches!(method, "download.queue.get" | "download.task.reveal");
                if changed {
                    core.reconcile();
                    previous_schedule = schedule_open(&core.queue);
                }
                client.respond(id, result).await?;
                if changed {
                    queue_changed(&client, &mut sequence).await;
                }
            }
            _ = tick.tick(), if core.schedule_needed() => {
                let open = schedule_open(&core.queue);
                if core.reconcile() || open != previous_schedule {
                    previous_schedule = open;
                    queue_changed(&client, &mut sequence).await;
                }
            }
        }
    }
    Ok(())
}
