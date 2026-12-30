use crate::{
    model::{saved_directory, Task},
    names,
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use tempfile::{NamedTempFile, TempPath};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Validator {
    Etag(String),
    LastModified(String),
}

impl Validator {
    pub fn value(&self) -> &str {
        match self {
            Self::Etag(value) | Self::LastModified(value) => value,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entity {
    pub size: Option<u64>,
    pub validator: Option<Validator>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Segments {
    pub size: u64,
    pub completed: Vec<bool>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Resume {
    pub entity: Entity,
    pub segments: Option<Segments>,
}

pub struct PartialDownload {
    pub path: PathBuf,
    pub metadata: PathBuf,
}

impl PartialDownload {
    pub fn new(task: &Task) -> Result<Self, String> {
        let actual = saved_directory(&task.directory)?;
        let destination = actual.join(&task.name);
        let ext = destination
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or("");
        let part_ext = if ext.is_empty() {
            format!("{}.part", task.id)
        } else {
            format!("{ext}.{}.part", task.id)
        };
        let path = destination.with_extension(part_ext);
        let metadata = path.with_extension("part.json");
        Ok(Self { path, metadata })
    }

    fn regular_file(path: &Path) -> io::Result<Option<u64>> {
        match fs::symlink_metadata(path) {
            Ok(meta) if meta.is_file() => Ok(Some(meta.len())),
            Ok(_) => Err(io::Error::other("下载临时文件的位置已被占用")),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    pub fn len(&self) -> io::Result<Option<u64>> {
        Self::regular_file(&self.path)
    }

    pub fn open(&self, reset: bool) -> io::Result<File> {
        let exists = self.len()?.is_some();
        if reset && exists {
            // Replacing a stale partial avoids truncating another file through a hard link.
            fs::remove_file(&self.path)?;
        }
        let mut options = OpenOptions::new();
        options.write(true).create_new(!exists || reset);
        options.open(&self.path)
    }

    pub fn read_resume(&self) -> Option<Resume> {
        Self::regular_file(&self.metadata).ok()??;
        serde_json::from_reader(File::open(&self.metadata).ok()?.take(512 * 1024)).ok()
    }

    pub fn save_resume(&self, resume: &Resume) -> io::Result<()> {
        let mut temp = NamedTempFile::new_in(self.path.parent().unwrap())?;
        serde_json::to_writer(&mut temp, resume)?;
        temp.flush()?;
        temp.persist(&self.metadata)?;
        Ok(())
    }

    pub fn clear_resume(&self) -> io::Result<()> {
        remove_if_present(&self.metadata)
    }

    pub fn discard(&self) -> io::Result<()> {
        self.clear_resume()?;
        remove_if_present(&self.path)?;
        remove_if_present(&self.path.with_extension("part.map"))
    }

    pub fn discard_completed(task: &Task) -> io::Result<()> {
        let directory = saved_directory(&task.directory).map_err(io::Error::other)?;
        remove_if_present(&directory.join(&task.name))
    }

    pub fn publish(&self, name: &str) -> io::Result<String> {
        let mut source = TempPath::try_from_path(&self.path)?;
        source.disable_cleanup(true);
        let directory = self.path.parent().unwrap();
        for suffix in 1..=10_000 {
            let candidate = if suffix == 1 {
                name.to_owned()
            } else {
                names::numbered(name, suffix)
            };
            match source.persist_noclobber(directory.join(&candidate)) {
                Ok(()) => {
                    let _ = self.clear_resume();
                    let _ = remove_if_present(&self.path.with_extension("part.map"));
                    return Ok(candidate);
                }
                Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => {
                    source = error.path;
                }
                Err(error) => return Err(error.error),
            }
        }
        Err(io::Error::other("同名文件过多，请为下载指定文件名"))
    }
}

fn remove_if_present(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Live, Status, Task};
    use tempfile::tempdir;
    use uuid::Uuid;

    #[test]
    fn discard_completed_removes_the_published_file() {
        let directory = tempdir().unwrap();
        let name = "finished.zip";
        let path = directory.path().join(name);
        std::fs::write(&path, b"finished").unwrap();
        let task = Task {
            id: Uuid::new_v4(),
            url: "https://example.com/finished.zip".into(),
            directory: directory.path().to_path_buf(),
            name: name.into(),
            custom_name: false,
            sha256: None,
            status: Status::Done,
            total: Some(8),
            received: 8,
            segments: Vec::new(),
            resumable: false,
            error: String::new(),
            live: Live::default(),
        };
        PartialDownload::discard_completed(&task).unwrap();
        assert!(!path.exists());
    }
}
