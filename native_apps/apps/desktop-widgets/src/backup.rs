use crate::{
    model::{Layout, Rule, MAX_RULES},
    platform::LocalTime,
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{fs::File, io::Read, path::Path};

const MAX_IMPORT: u64 = 256 * 1024;
const HISTORY_LIMIT: usize = 768 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Backup {
    pub id: i32,
    pub daily: bool,
    pub label: String,
    pub day: i32,
    pub layout: Layout,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct History(pub Vec<Backup>);

impl History {
    /// Decode individually so one damaged entry cannot lock all future saves.
    pub fn recover(raw: Option<serde_json::Value>) -> (Self, bool) {
        let Some(raw) = raw else {
            return (Self::default(), false);
        };
        let serde_json::Value::Array(records) = raw else {
            return (Self::default(), true);
        };
        let mut seen = std::collections::HashSet::new();
        let expected = records.len();
        let recovered = records
            .into_iter()
            .filter_map(|row| serde_json::from_value::<Backup>(row).ok())
            .filter(|row| {
                row.id > 0
                    && row.id < i32::MAX
                    && crate::model::label(&row.label, 96)
                    && row.layout.validate().is_ok()
                    && seen.insert(row.id)
            })
            .take(60)
            .collect::<Vec<_>>();
        let damaged = recovered.len() != expected;
        (Self(recovered), damaged)
    }

    pub fn add(
        &mut self,
        layout: &Layout,
        time: &LocalTime,
        daily: bool,
    ) -> Result<bool, &'static str> {
        layout.validate()?;
        if daily && (!layout.options.daily || self.0.iter().any(|b| b.daily && b.day == time.day)) {
            return Ok(false);
        }
        let mut next = self.clone();
        let id = self
            .0
            .iter()
            .map(|b| b.id)
            .max()
            .unwrap_or(0)
            .checked_add(1)
            .ok_or("快照编号不可用")?;
        next.0.insert(
            0,
            Backup {
                id,
                day: time.day,
                label: time.label.clone(),
                layout: layout.clone(),
                daily,
            },
        );
        next.prune(time, layout.options.keep_days);
        while next.0.len() > 60
            || serde_json::to_vec(&next).map_or(true, |data| data.len() > HISTORY_LIMIT)
        {
            // Only retire old daily snapshots, never a manual restore point.
            let Some(old) = next.0.iter().rposition(|b| b.daily && b.id != id) else {
                return Err("备份空间已满，请先导出或删除旧快照");
            };
            next.0.remove(old);
        }
        *self = next;
        Ok(true)
    }

    pub fn prune(&mut self, time: &LocalTime, days: i32) {
        self.0
            .retain(|b| !b.daily || time.day.saturating_sub(b.day) < days);
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RuleFile {
    version: u32,
    rules: Vec<Rule>,
}

pub fn export(layout: &Layout, rules_only: bool) -> Result<String, String> {
    if rules_only {
        serde_json::to_string_pretty(&RuleFile {
            version: 1,
            rules: layout.rules.clone(),
        })
    } else {
        serde_json::to_string_pretty(&layout.portable())
    }
    .map_err(|e| e.to_string())
}

fn read<T: DeserializeOwned>(path: &Path) -> Result<T, String> {
    let file = File::open(path).map_err(|_| "无法读取选择的文件")?;
    let mut data = vec![];
    file.take(MAX_IMPORT + 1)
        .read_to_end(&mut data)
        .map_err(|_| "读取配置失败")?;
    if data.len() as u64 > MAX_IMPORT {
        return Err("导入文件不能超过 256 KB".into());
    }
    serde_json::from_slice(data.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&data))
        .map_err(|_| "文件格式错误，请选择本插件导出的 JSON".into())
}

pub fn import(path: &Path, current: &Layout, rules_only: bool) -> Result<Layout, String> {
    let next = if rules_only {
        let file: RuleFile = read(path)?;
        if file.version != 1 || file.rules.len() > MAX_RULES {
            return Err("规则版本或数量不支持".into());
        }
        Layout {
            rules: file.rules,
            ..current.clone()
        }
    } else {
        let mut next = read::<Layout>(path)?.portable();
        next.options.double_click = current.options.double_click;
        next.options.desktop_menu = current.options.desktop_menu;
        next.options
            .toggle_key
            .clone_from(&current.options.toggle_key);
        next.options
            .refresh_key
            .clone_from(&current.options.refresh_key);
        next
    };
    next.validate()?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn daily_backups_are_unique_pruned_and_independent_from_manual_ones() {
        let mut layout = Layout::default();
        let mut history = History::default();
        let mut t = LocalTime {
            label: "first".into(),
            day: 100,
        };
        assert!(history.add(&layout, &t, true).unwrap());
        assert!(!history.add(&layout, &t, true).unwrap());
        history.add(&layout, &t, false).unwrap();
        layout.rules.clear();
        t.day += 7;
        history.add(&layout, &t, true).unwrap();
        assert_eq!(history.0.len(), 2);
        assert!(!history.0[1].daily);
        assert!(!history.0[1].layout.rules.is_empty());
        layout.options.daily = false;
        t.day += 1;
        assert!(!history.add(&layout, &t, true).unwrap());
    }

    #[test]
    fn recover_keeps_good_entries_when_one_is_corrupt_or_repeated() {
        let mut history = History::default();
        history
            .add(
                &Layout::default(),
                &LocalTime {
                    day: 1,
                    label: "one".into(),
                },
                false,
            )
            .unwrap();
        let row = serde_json::to_value(&history.0[0]).unwrap();
        let (valid, damaged) = History::recover(Some(serde_json::json!([{}, row, "broken", row])));
        assert!(damaged);
        assert_eq!(valid.0.len(), 1);
        assert_eq!(valid.0[0].layout, Layout::default());
    }

    #[test]
    fn invalid_and_oversized_imports_fail_and_local_paths_do_not_transfer() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("backup.json");
        let l = Layout::default();
        for rules in [true, false] {
            fs::write(&file, export(&l, rules).unwrap()).unwrap();
            assert_eq!(import(&file, &l, rules).unwrap(), l);
        }
        let mut other = l.clone();
        other.look.picture = Some(r"C:\private.jpg".into());
        other.options.toggle_key = "Ctrl+Alt+R".into();
        fs::write(&file, serde_json::to_vec(&other).unwrap()).unwrap();
        assert_eq!(import(&file, &l, false).unwrap(), l);
        other.rules[0].target = 9000;
        fs::write(&file, export(&other, true).unwrap()).unwrap();
        assert!(import(&file, &l, true).is_err());
        for data in [b"{".to_vec(), vec![0; MAX_IMPORT as usize + 1]] {
            fs::write(&file, data).unwrap();
            assert!(import(&file, &l, false).is_err());
        }
    }
}
