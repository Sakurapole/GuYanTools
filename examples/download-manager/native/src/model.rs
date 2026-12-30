use crate::{
    http::{parse_link, NetworkAccess},
    names,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub const MAX_TASKS: usize = 200;
pub const MAX_BATCH: usize = 100;
pub const MAX_PARALLEL: usize = 6;
pub const MAX_CONNECTIONS: usize = 16;
pub const MAX_LIMIT: u32 = 1_048_576;
pub const STORAGE_KEY: &str = "download.queue.v1";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub directory: PathBuf,
    pub parallel: usize,
    pub connections: usize,
    pub limit_kib: u32,
    pub retries: usize,
    pub timeout_seconds: u64,
    pub start_on_add: bool,
    pub schedule: Schedule,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            directory: PathBuf::new(),
            parallel: 3,
            connections: 4,
            limit_kib: 0,
            retries: 2,
            timeout_seconds: 30,
            start_on_add: false,
            schedule: Schedule::default(),
        }
    }
}

impl Settings {
    pub fn validate(&self) -> Result<(), String> {
        if !(1..=MAX_PARALLEL).contains(&self.parallel)
            || !(1..=MAX_CONNECTIONS).contains(&self.connections)
            || self.limit_kib > MAX_LIMIT
        {
            return Err("请检查同时下载数、单文件连接数和限速范围".into());
        }
        if !self.directory.as_os_str().is_empty() && !self.directory.is_absolute() {
            return Err("请重新选择保存目录".into());
        }
        if self.retries > 10 || !(5..=180).contains(&self.timeout_seconds) {
            return Err("重试次数应在 0–10 次，连接与读取超时应在 5–180 秒".into());
        }
        if self.schedule.start_minute >= 1440
            || self.schedule.end_minute >= 1440
            || (self.schedule.enabled && self.schedule.start_minute == self.schedule.end_minute)
        {
            return Err("定时队列的开始与停止时间必须有效，启用时须填写不同时间".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Schedule {
    pub enabled: bool,
    pub start_minute: u16,
    pub end_minute: u16,
}

impl Default for Schedule {
    fn default() -> Self {
        Self {
            enabled: false,
            start_minute: 22 * 60,
            end_minute: 7 * 60,
        }
    }
}

impl Schedule {
    pub fn allows(&self, minute: u16) -> bool {
        if !self.enabled {
            return true;
        }
        if self.start_minute < self.end_minute {
            (self.start_minute..self.end_minute).contains(&minute)
        } else {
            minute >= self.start_minute || minute < self.end_minute
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Status {
    Waiting,
    Connecting,
    Downloading,
    Verifying,
    Retrying,
    Pausing,
    Paused,
    Done,
    Failed,
    Canceled,
}

impl Status {
    pub fn running(self) -> bool {
        matches!(
            self,
            Self::Connecting | Self::Downloading | Self::Verifying | Self::Retrying | Self::Pausing
        )
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Task {
    pub id: Uuid,
    pub url: String,
    pub directory: PathBuf,
    pub name: String,
    pub custom_name: bool,
    pub sha256: Option<String>,
    pub status: Status,
    pub total: Option<u64>,
    pub received: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub segments: Vec<SegmentProgress>,
    pub resumable: bool,
    pub error: String,
    #[serde(skip)]
    pub live: Live,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SegmentProgress {
    pub received: u64,
    pub total: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Live {
    pub speed: u64,
    pub connections: usize,
    pub attempt: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Queue {
    pub settings: Settings,
    pub tasks: Vec<Task>,
    #[serde(default)]
    pub held: bool,
}

pub fn directory(path: &Path) -> Result<PathBuf, String> {
    if path.is_absolute() {
        if let Ok(actual) = fs::canonicalize(path) {
            if actual.is_dir() {
                return Ok(actual);
            }
        }
    }
    Err("保存目录不可用，请重新选择目录".into())
}

pub fn display_directory(path: &Path) -> String {
    let display = path.to_string_lossy();
    if let Some(unc) = display.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{unc}");
    }
    display.strip_prefix(r"\\?\").unwrap_or(&display).to_owned()
}

pub fn saved_directory(path: &Path) -> Result<PathBuf, String> {
    let actual = directory(path)?;
    if actual != path
        && Path::new(&display_directory(&actual)) != Path::new(&display_directory(path))
    {
        return Err("保存目录位置已变更，请重新选择目录".into());
    }
    Ok(actual)
}

pub fn digest(input: &str) -> Result<Option<String>, String> {
    let value = input.trim();
    if value.is_empty() {
        return Ok(None);
    }
    if value.len() != 64 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("SHA-256 应为 64 位十六进制字符，也可以留空".into());
    }
    Ok(Some(value.to_ascii_lowercase()))
}

impl Queue {
    pub fn restore(&mut self) -> Result<(), String> {
        self.settings.validate()?;
        let mut ids = HashSet::new();
        if self.tasks.len() > MAX_TASKS {
            return Err("任务记录过多，无法载入".into());
        }
        for task in &mut self.tasks {
            if !ids.insert(task.id)
                || !task.directory.is_absolute()
                || parse_link(&task.url).is_err()
                || names::safe_name(&task.name) != task.name
                || digest(task.sha256.as_deref().unwrap_or_default())? != task.sha256
            {
                return Err("任务记录异常，已停止载入以保护本地文件".into());
            }
            if task.status.running() || task.status == Status::Waiting {
                task.status = Status::Paused;
            }
            if task.segments.len() > MAX_CONNECTIONS
                || task
                    .segments
                    .iter()
                    .any(|segment| segment.total == 0 || segment.received > segment.total)
            {
                task.segments.clear();
            }
        }
        Ok(())
    }

    // Validate the whole batch before starting anything. Signed query strings remain intact.
    pub fn add(
        &mut self,
        input: &str,
        directory: PathBuf,
        name: &str,
        hash: &str,
        paused: bool,
        network_access: NetworkAccess,
    ) -> Result<(usize, usize), String> {
        if !directory.is_absolute() {
            return Err("请选择保存目录".into());
        }
        let mut known: HashSet<String> = self
            .tasks
            .iter()
            .filter(|t| t.status != Status::Done && t.directory == directory)
            .map(|t| t.url.clone())
            .collect();
        let mut names_in_directory: HashSet<String> = self
            .tasks
            .iter()
            .filter(|t| t.directory == directory)
            .map(|t| t.name.to_lowercase())
            .collect();
        let mut tasks = Vec::new();
        let mut count = 0;
        let name = name.trim();
        let sha256 = digest(hash)?;
        if !name.is_empty() && (names::safe_name(name) != name || name.len() > 200) {
            return Err("请使用有效文件名，去掉路径、保留名称和特殊字符".into());
        }
        for (i, line) in input.lines().enumerate() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            count += 1;
            if count > MAX_BATCH {
                return Err(format!("一次最多添加 {MAX_BATCH} 个链接"));
            }
            let url = network_access
                .parse_download_link(line)
                .map_err(|e| format!("第 {} 行，{e}", i + 1))?;
            if !known.insert(url.to_string()) {
                continue;
            }
            let custom_name = !name.is_empty();
            let base_name = if custom_name {
                name.to_string()
            } else {
                names::from_url(&url)
            };
            let mut output_name = base_name.clone();
            let mut suffix = 1;
            while !names_in_directory.insert(output_name.to_lowercase()) {
                suffix += 1;
                output_name = names::numbered(&base_name, suffix);
            }
            tasks.push(Task {
                id: Uuid::new_v4(),
                url: url.to_string(),
                name: output_name,
                custom_name,
                directory: directory.clone(),
                sha256: sha256.clone(),
                status: if paused {
                    Status::Paused
                } else {
                    Status::Waiting
                },
                received: 0,
                total: None,
                segments: Vec::new(),
                resumable: false,
                error: String::new(),
                live: Live::default(),
            });
        }
        if count == 0 {
            return Err("请粘贴 HTTP 或 HTTPS 下载链接，每行一个".into());
        }
        if count > 1 && (!name.is_empty() || sha256.is_some()) {
            return Err("批量添加时请留空文件名和 SHA-256".into());
        }
        if tasks.is_empty() {
            return Err("相同目录中已有这些下载任务".into());
        }
        let added = tasks.len();
        // Leave room in the native host's 1 MiB message for suggested names and errors.
        if self.tasks.len() + added > MAX_TASKS
            || serde_json::to_vec(&(&self.tasks, &tasks)).map_or(true, |v| v.len() > 700_000)
        {
            return Err("队列已满，请先清理完成记录或减少本次添加的链接".into());
        }
        self.tasks.extend(tasks);
        Ok((added, count - added))
    }

    pub fn task_mut(&mut self, id: Uuid) -> Option<&mut Task> {
        self.tasks.iter_mut().find(|task| task.id == id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn duplicate_file_names_get_numbered() {
        let mut queue = Queue::default();
        let directory = std::env::temp_dir();
        let (added, _) = queue
            .add(
                "https://example.com/archive.zip\nhttps://mirror.example.com/archive.zip",
                directory,
                "",
                "",
                true,
                NetworkAccess::Restricted,
            )
            .unwrap();
        assert_eq!(added, 2);
        assert_eq!(queue.tasks[0].name, "archive.zip");
        assert_eq!(queue.tasks[1].name, "archive (2).zip");
    }

    #[test]
    fn schedule_is_inclusive_only_at_the_start_and_supports_midnight() {
        let mut schedule = Schedule {
            enabled: true,
            ..Schedule::default()
        };
        assert!(schedule.allows(22 * 60));
        assert!(schedule.allows(0));
        assert!(!schedule.allows(7 * 60));
        schedule.start_minute = 6 * 60;
        assert!(!schedule.allows(0));
        assert!(schedule.allows(6 * 60));
        assert!(!schedule.allows(7 * 60));
    }

    #[test]
    fn restores_existing_settings_and_tasks_after_permission_changes() {
        let mut queue = Queue::default();
        queue
            .add(
                "https://example.com/file\nhttp://127.0.0.1/file",
                std::env::temp_dir(),
                "",
                "",
                false,
                NetworkAccess::Unrestricted,
            )
            .unwrap();
        let mut stored = serde_json::to_value(queue).unwrap();
        stored["settings"] = serde_json::json!({
            "directory": "", "parallel": 2, "connections": 8, "limit_kib": 1024
        });
        stored.as_object_mut().unwrap().remove("held");
        let mut restored: Queue = serde_json::from_value(stored).unwrap();
        restored.restore().unwrap();
        assert_eq!(restored.settings.retries, 2);
        assert_eq!(restored.settings.parallel, 2);
        assert_eq!(restored.tasks[0].status, Status::Paused);
        assert_eq!(restored.tasks[1].status, Status::Paused);
        assert!(NetworkAccess::Restricted
            .parse_download_link(&restored.tasks[1].url)
            .is_err());
    }
}
