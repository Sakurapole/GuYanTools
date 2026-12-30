use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

pub(super) const LIMIT: usize = 8;
const LABEL_LIMIT: usize = 32;
const PATH_LIMIT: usize = 32_767;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct DirectoryTag {
    pub path: String,
    pub label: String,
}

impl DirectoryTag {
    pub(super) fn new(label: &str, path: &str) -> Result<Self, &'static str> {
        let label = label.trim();
        let path = path.trim();
        if label.is_empty() {
            return Err("请输入标签名称。");
        }
        if label.chars().count() > LABEL_LIMIT || label.chars().any(char::is_control) {
            return Err("标签名称最多 32 个字符，不能包含换行。");
        }
        if !Path::new(path).is_absolute() || path.contains('\0') || path.len() > PATH_LIMIT {
            return Err("请输入完整的保存目录路径。");
        }
        Ok(Self {
            label: label.to_owned(),
            path: path.to_owned(),
        })
    }

    pub(super) fn check_new(&self, tags: &[Self], desktop: &str) -> Result<(), &'static str> {
        if tags.len() >= LIMIT {
            return Err("最多添加 8 个固定位置，请先移除一个。");
        }
        if same_path(&self.path, desktop) || tags.iter().any(|tag| same_path(&tag.path, &self.path))
        {
            return Err("这个目录已在固定位置中。");
        }
        if self.label == "桌面"
            || tags
                .iter()
                .any(|tag| tag.label.eq_ignore_ascii_case(&self.label))
        {
            return Err("标签名称已存在，请换一个名称。");
        }
        Ok(())
    }
}

pub(super) fn suggested_label(path: &str) -> String {
    let leaf = Path::new(path)
        .file_name()
        .and_then(|part| part.to_str())
        .unwrap_or(path);
    leaf.chars()
        .filter(|c| !c.is_control())
        .take(LABEL_LIMIT)
        .collect()
}

pub(super) fn same_path(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        return a
            .replace('/', "\\")
            .trim_end_matches('\\')
            .eq_ignore_ascii_case(b.replace('/', "\\").trim_end_matches('\\'));
    }
    Path::new(a) == Path::new(b)
}

pub(super) fn decode(value: Value, desktop: &str) -> Vec<DirectoryTag> {
    let mut tags: Vec<DirectoryTag> = Vec::new();
    for entry in value.as_array().into_iter().flatten() {
        // Older versions wrote an array of paths under the same key. The
        // next successful write upgrades the representation without losing it.
        let is_legacy = entry.is_string();
        let Some(mut tag) = (match entry {
            Value::String(path) => DirectoryTag::new(&suggested_label(path), path).ok(),
            _ => entry
                .get("label")
                .and_then(Value::as_str)
                .zip(entry.get("path").and_then(Value::as_str))
                .and_then(|(name, path)| DirectoryTag::new(name, path).ok()),
        }) else {
            continue;
        };
        if same_path(&tag.path, desktop)
            || tags.iter().any(|other| same_path(&other.path, &tag.path))
        {
            continue;
        }
        if is_legacy {
            let base = tag.label.clone();
            let mut counter = 2;
            while tag.label == "桌面"
                || tags
                    .iter()
                    .any(|other| other.label.eq_ignore_ascii_case(&tag.label))
            {
                let suffix = format!(" {counter}");
                tag.label = format!(
                    "{}{}",
                    base.chars()
                        .take(LABEL_LIMIT - suffix.len())
                        .collect::<String>(),
                    suffix
                );
                counter += 1;
            }
        }
        tags.push(tag);
        if tags.len() == LIMIT {
            break;
        }
    }
    tags
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn decodes_legacy_and_custom_labels_without_duplicating_desktop_or_paths() {
        let tags = decode(
            json!([
                r"C:\Source\Images", "c:/source/images/", "relative", r"C:\Desktop", r"D:\Shots\Images",
                {"path":r"D:\Screen", "label":"   工作截图   "}
            ]),
            r"C:\Desktop",
        );
        assert_eq!(
            tags.iter()
                .map(|tag| tag.label.as_str())
                .collect::<Vec<_>>(),
            ["Images", "Images 2", "工作截图"]
        );
        assert_eq!(tags[2].path, r"D:\Screen");
        assert_eq!(
            decode(serde_json::to_value(&tags).unwrap(), r"C:\Desktop"),
            tags
        );
    }

    #[test]
    fn validates_both_draft_fields_and_checks_duplicates() {
        let desktop = r"C:\Desktop";
        assert!(DirectoryTag::new("", desktop).is_err());
        assert!(DirectoryTag::new("First\nSecond", desktop).is_err());
        assert!(DirectoryTag::new("screens", "relative/to/screens").is_err());
        let tags = vec![DirectoryTag::new("工作", r"D:\Other").unwrap()];
        assert!(DirectoryTag::new("工作", r"C:\Projects")
            .unwrap()
            .check_new(&tags, desktop)
            .is_err());
        assert!(DirectoryTag::new("测试", r"d:\other\")
            .unwrap()
            .check_new(&tags, desktop)
            .is_err());
        assert!(DirectoryTag::new("另一个桌面", desktop)
            .unwrap()
            .check_new(&tags, desktop)
            .is_err());
        assert!(DirectoryTag::new("测试", r"C:\Projects")
            .unwrap()
            .check_new(&tags, desktop)
            .is_ok());
    }
}
