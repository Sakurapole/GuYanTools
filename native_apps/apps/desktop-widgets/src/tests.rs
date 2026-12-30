use crate::{model::*, organizer::*, transfer::*};
use std::{
    fs,
    path::{Path, PathBuf},
};

fn item(name: &str, directory: bool) -> Item {
    Item {
        name: name.into(),
        directory,
        path: PathBuf::from(name),
        archived: None,
        shared: false,
        modified: None,
        bytes: None,
        hidden: false,
        linked: false,
    }
}

#[test]
fn enabled_first_match_handles_unicode_case_wildcards_and_folder_marker() {
    let mut l = Layout::default();
    l.validate().unwrap();
    let mut first = Rule::new("项目", "tar.gz；PDF, md", 2);
    first.pattern = "项?*202?.*".into();
    l.rules.insert(0, first);
    let f = item("项目清单2026.PDF", false);
    assert_eq!(route(&l, &f).target, 2);
    assert_eq!(route(&l, &item("项目2026.TAR.GZ", false)).tab, "项目");
    assert_eq!(route(&l, &item("项目2026.TAR.GZ", true)).tab, "目录");
    l.rules[0].enabled = false;
    assert_eq!(route(&l, &f).tab, "文档");
    assert_eq!(route(&l, &item("no-extension", false)).tab, OTHER);
    l.pins.insert(f.name.clone(), 2);
    assert_eq!(route(&l, &f).tab, MANUAL);
    l.remove(2).unwrap();
    assert!(l.pins.is_empty());
    assert!(l.rules.iter().all(|r| r.target == 1));
    l.remove(1).unwrap();
    assert!(l.cards.iter().all(|card| card.kind != Kind::Desktop) && l.rules.is_empty());
}

#[test]
fn portable_layout_removes_local_paths_hotkeys_and_pin_names() {
    let mut l = Layout::default();
    let folder = l.add(Kind::Folder).unwrap();
    l.card_mut(folder).unwrap().folder = Some("D:/private".into());
    l.options.refresh_key = "Ctrl+Alt+R".into();
    l.look.picture = Some("secret.png".into());
    l.pins.insert("salary.txt".into(), 2);
    let p = l.portable();
    p.validate().unwrap();
    assert!(p.pins.is_empty() && p.look.picture.is_none());
    assert!(p.options.refresh_key.is_empty() && p.card(folder).unwrap().folder.is_none());
    l.cards[1].id = l.cards[0].id;
    assert!(l.validate().is_err());
}

#[test]
fn desktop_mode_starts_with_no_virtual_cards() {
    let layout = Layout::desktop_mode_default();
    assert!(layout.cards.is_empty());
    assert!(layout.rules.is_empty());
    layout.validate().unwrap();
}

#[test]
fn file_box_keeps_all_items_in_one_scrollable_page() {
    use slint::Model;
    let layout = Layout::default();
    let entries = (0..40)
        .map(|index| item(&format!("file-{index}.txt"), false))
        .collect();
    let snapshot = Snapshot {
        desktop: Listing {
            entries,
            ..Default::default()
        },
        ..Default::default()
    };
    let groups = snapshot.groups(&layout);
    let (tx, _rx) = std::sync::mpsc::channel();
    let mut images = crate::view::Images::new(tx, true);
    let mut navigation = crate::view::Navigation::default();
    let face = navigation.face(&layout.cards[0], &layout, &groups, &mut images, true);
    assert_eq!(face.files.row_count(), 40);
    assert!(face.files.row_count() > face.columns as usize);
    assert!(navigation.visible.retained() <= navigation.capacity);
}

#[test]
fn box_order_uses_directory_metadata_and_survives_layout_round_trips() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir(root.join("directory")).unwrap();
    fs::write(root.join("z.md"), [1; 5]).unwrap();
    fs::write(root.join("a.TXT"), [2; 2]).unwrap();
    fs::write(root.join("c.MD"), [3; 2]).unwrap();
    let mut layout = Layout::default();
    let id = layout.add(Kind::Folder).unwrap();
    let card = layout.card_mut(id).unwrap();
    card.folder = Some(root.to_owned());
    card.list_view = true;
    card.file_order = Some(FileOrder::Size);
    let snapshot = scan(None, None, &[(id, root.to_owned(), root.to_owned())]);
    let names = |layout: &Layout| {
        snapshot.groups(layout)[&id]
            .items
            .iter()
            .map(|(f, _)| f.name.clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(names(&layout), ["z.md", "a.TXT", "c.MD", "directory"]);
    layout.card_mut(id).unwrap().file_order = Some(FileOrder::Extension);
    assert_eq!(names(&layout), ["directory", "c.MD", "z.md", "a.TXT"]);
    let file = root.join("portable.json");
    fs::write(&file, crate::backup::export(&layout, false).unwrap()).unwrap();
    let loaded = crate::backup::import(&file, &Layout::default(), false).unwrap();
    let folder = loaded.card(id).unwrap();
    assert!(folder.list_view);
    assert_eq!(folder.file_order, Some(FileOrder::Extension));
    assert!(folder.folder.is_none());
    assert_eq!(fs::read(root.join("z.md")).unwrap(), [1; 5]);

    let mut legacy = serde_json::to_value(&layout).unwrap();
    for card in legacy["cards"].as_array_mut().unwrap() {
        card.as_object_mut().unwrap().remove("listView");
        card.as_object_mut().unwrap().remove("fileOrder");
    }
    let restored: Layout = serde_json::from_value(legacy.clone()).unwrap();
    restored.validate().unwrap();
    assert!(restored
        .cards
        .iter()
        .all(|c| !c.list_view && c.file_order.is_none()));
    legacy["cards"][0]["fileOrder"] = serde_json::json!("unknown");
    assert!(serde_json::from_value::<Layout>(legacy).is_err());
    layout.cards[2].list_view = true;
    assert!(layout.validate().is_err());
}

#[test]
fn creating_a_box_does_not_collect_unmatched_desktop_items() {
    let mut layout = Layout::desktop_mode_default();
    let id = layout.add(Kind::Desktop).unwrap();
    let file = item("unmatched.txt", false);
    assert_eq!(route(&layout, &file).target, 0);
    let snapshot = Snapshot {
        desktop: Listing {
            entries: vec![file],
            ..Default::default()
        },
        ..Default::default()
    };
    let groups = snapshot.groups(&layout);
    assert!(groups.get(&id).is_some_and(|group| group.items.is_empty()));
}

#[test]
fn manual_and_automatic_views_never_modify_sources_and_mapping_is_confined() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    for name in [".hidden", "项目.txt", "desktop.ini", "App.lnk"] {
        fs::write(root.join(name), "data").unwrap();
    }
    let map = root.join("项目");
    fs::create_dir(&map).unwrap();
    fs::write(map.join("截图.png"), "image").unwrap();
    let mut l = Layout::default();
    let id = l.add(Kind::Folder).unwrap();
    let s = scan(Some(root), None, &[(id, map.clone(), map.clone())]);
    assert_eq!(s.groups(&l)[&1].items.len(), 2);
    assert_eq!(s.groups(&l)[&2].items.len(), 1);
    assert_eq!(s.groups(&l)[&id].items.len(), 1);
    l.options.hidden = true;
    assert_eq!(s.groups(&l)[&1].items.len(), 3);
    assert!(mapped_path(&map, root).is_err());
    assert!(mapped_path(&map, &map.join("..")).is_err());
    fs::rename(root.join("项目.txt"), root.join("项目.lnk")).unwrap();
    let result = scan(Some(root), None, &[]);
    assert_eq!(result.groups(&l)[&2].items.len(), 2);
    assert_eq!(fs::read_to_string(root.join("项目.lnk")).unwrap(), "data");
    assert!(!root.join(ARCHIVE).exists());
}

#[test]
fn invalid_rules_and_path_components_are_rejected() {
    for name in [
        ".",
        "..",
        "x/y",
        "abc.",
        "C:abc",
        "alpha:stream",
        "\\\\server",
        "file ",
    ] {
        assert!(!leaf(name), "{name}");
    }
    let l = Layout::default();
    for r in [
        Rule::new("目录", "\\", 3),
        Rule::new("", "*", 1),
        Rule::new("图片", "png;;", 1),
    ] {
        assert!(r.check(&l.cards).is_err());
    }
    let groups = Snapshot::default().groups(&l);
    assert_eq!(groups.len(), 2);
}

#[cfg(windows)]
mod disk {
    use super::*;

    fn write(root: &Path, name: &str) {
        fs::write(root.join(name), name).unwrap();
    }

    #[test]
    fn mapped_directories_and_theme_sources_stay_accessible() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir_all(root.join("Work/映射")).unwrap();
        fs::create_dir(root.join("Workshop")).unwrap();
        write(root, "背景.png");
        let mut l = Layout::default();
        let before = preview(root, &l).unwrap();
        let id = l.add(Kind::Folder).unwrap();
        l.card_mut(id).unwrap().folder = Some(root.join("work/映射"));
        l.look.picture = Some(root.join("背景.png"));
        assert!(check_references(&before.batch, &l, false).is_err());
        let plan = preview(root, &l).unwrap();
        assert_eq!(plan.skipped.len(), 2);
        assert_eq!(plan.batch.entries.len(), 1);
        assert_eq!(plan.batch.entries[0].name, "Workshop");
        l.card_mut(id).unwrap().folder = Some(root.join(plan.batch.entries[0].relative()));
        assert!(check_references(&plan.batch, &l, true).is_err());
    }

    #[test]
    fn cancellation_or_failed_journal_writes_leave_the_desktop_untouched() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        write(dir, "文档.txt");
        let plan = preview(dir, &Layout::default()).unwrap();
        assert_eq!(plan.batch.entries.len(), 1);
        assert!(!dir.join(ARCHIVE).exists());
        assert!(execute(dir, &plan.batch, false, |_| Err("disk full".into())).is_err());
        assert!(dir.join("文档.txt").exists());
        assert!(!dir.join(ARCHIVE).exists());
    }

    #[test]
    fn move_and_restart_then_undo_only_the_confirmed_files() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        let layout = Layout::default();
        for name in ["桌面.md", "运行.lnk", ".secret", "desktop.ini"] {
            write(dir, name);
        }
        fs::create_dir(dir.join("目录")).unwrap();
        write(&dir.join("目录"), "nested");
        let plan = preview(dir, &layout).unwrap();
        assert_eq!(plan.batch.entries.len(), 3);
        write(dir, "late.pdf");
        let mut saved = String::new();
        let report = execute(dir, &plan.batch, false, |b| {
            saved = serde_json::to_string(&b).unwrap();
            Ok(())
        })
        .unwrap();
        assert_eq!(report.done, 3, "{:?}", report.errors);
        assert!(!dir.join("目录").exists());
        assert!(dir.join("late.pdf").exists() && dir.join(".secret").exists());
        let again = preview(dir, &layout).unwrap();
        assert_eq!(again.batch.entries.len(), 1);
        let view = scan(Some(dir), None, &[]);
        assert_eq!(view.groups(&layout)[&1].items.len(), 3);
        let batch: Batch = serde_json::from_str(&saved).unwrap();
        let back = execute(dir, &batch, true, |_| Ok(())).unwrap();
        assert_eq!(back.done, 3, "{:?}", back.errors);
        assert!(back.remaining.is_none());
        assert_eq!(
            fs::read_to_string(dir.join("目录/nested")).unwrap(),
            "nested"
        );
        // Replaying a stale intent after a crash during rollback is idempotent.
        let back = execute(dir, &batch, true, |_| Ok(())).unwrap();
        assert_eq!(back.done, 0);
        assert!(back.errors.is_empty() && back.remaining.is_none());
    }

    #[test]
    fn raced_target_changed_source_and_invalid_journal_are_never_overwritten() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        write(dir, "a.txt");
        write(dir, "b.txt");
        let mut plan = preview(dir, &Layout::default()).unwrap().batch;
        let dest = dir.join(plan.entries[0].relative());
        fs::create_dir_all(dest.parent().unwrap()).unwrap();
        fs::write(&dest, "existing").unwrap();
        fs::write(dir.join("b.txt"), "changed content").unwrap();
        let report = execute(dir, &plan, false, |_| Ok(())).unwrap();
        assert_eq!(report.errors.len(), 2);
        assert_eq!(report.done, 0);
        assert_eq!(fs::read_to_string(&dest).unwrap(), "existing");
        assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "a.txt");
        assert_eq!(
            preview(dir, &Layout::default())
                .unwrap()
                .batch
                .entries
                .len(),
            1
        );
        plan.entries[0].name = "../outside".into();
        assert!(execute(dir, &plan, true, |_| Ok(())).is_err());
    }

    #[test]
    fn undo_keeps_conflicts_for_retry_and_checks_file_identity() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        for name in ["one", "two", "three"] {
            write(dir, name);
        }
        let plan = preview(dir, &Layout::default()).unwrap().batch;
        let moved = execute(dir, &plan, false, |_| Ok(()))
            .unwrap()
            .remaining
            .unwrap();
        fs::write(dir.join("one"), "new").unwrap();
        let filed = dir.join(
            moved
                .entries
                .iter()
                .find(|i| i.name == "two")
                .unwrap()
                .relative(),
        );
        fs::rename(&filed, filed.with_extension("old")).unwrap();
        fs::write(&filed, "new").unwrap();
        let result = execute(dir, &moved, true, |_| Ok(())).unwrap();
        assert_eq!(result.done, 1);
        assert_eq!(result.errors.len(), 2);
        assert_eq!(fs::read_to_string(dir.join("one")).unwrap(), "new");
        assert_eq!(fs::read_to_string(filed).unwrap(), "new");
        fs::remove_file(dir.join("one")).unwrap();
        let result = execute(dir, &result.remaining.unwrap(), true, |_| Ok(())).unwrap();
        assert_eq!(result.done, 1);
        assert_eq!(result.remaining.unwrap().entries.len(), 1);
    }
}

#[test]
fn preset_rules_preserve_manual_boxes_and_folder_tabs_are_independent() {
    let mut layout = Layout::desktop_mode_default();
    let note = layout.add(Kind::Note).unwrap();
    let files = layout.add(Kind::Desktop).unwrap();
    let folder = layout.add(Kind::Folder).unwrap();
    layout.card_mut(note).unwrap().note = "保留".into();
    layout.pins.insert("月报.pdf".into(), files);
    assert_eq!(layout.add_presets().unwrap(), files);
    assert_eq!(layout.rules.len(), 6);
    assert_ne!(route(&layout, &item("工具.lnk", false)).target, files);
    assert_eq!(route(&layout, &item("未知", false)).target, 0);
    layout.options.collect_unmatched = true;
    assert_eq!(route(&layout, &item("未知", false)).target, files);
    assert_eq!(layout.card(note).unwrap().note, "保留");
    let list = Listing {
        entries: vec![item("月报.pdf", false), item("图库", true)],
        ..Default::default()
    };
    let snapshot = Snapshot {
        desktop: list.clone(),
        folders: [(folder, list)].into(),
    };
    let groups = snapshot.groups(&layout);
    assert!(groups[&files].tabs.iter().any(|t| t == MANUAL));
    assert_eq!(groups[&folder].tabs, vec!["目录", "文档"]);
    layout.options.group_folders = false;
    assert_eq!(snapshot.groups(&layout)[&folder].tabs, vec![OTHER]);
    let saved = layout.clone();
    assert!(layout.add_presets().is_err());
    assert_eq!(layout, saved);
}

#[test]
fn importing_a_layout_does_not_opt_in_to_system_integration() {
    let mut layout = Layout::desktop_mode_default();
    layout.options.double_click = true;
    layout.options.desktop_menu = true;
    layout.options.toggle_key = "Ctrl+Alt+D".into();
    let clean = layout.portable();
    assert!(!clean.options.double_click && !clean.options.desktop_menu);
    assert!(clean.options.toggle_key.is_empty());
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("import.json");
    std::fs::write(&path, serde_json::to_vec(&layout).unwrap()).unwrap();
    let imported = crate::backup::import(&path, &clean, false).unwrap();
    assert_eq!(imported.options, clean.options);
}
#[test]
fn disabled_rules_do_not_collect_and_preset_executables_go_to_apps() {
    let mut layout = Layout::default();
    let app = item("Tool.EXE", false);
    assert_eq!(route(&layout, &app).target, 2);
    for rule in &mut layout.rules {
        rule.enabled = false;
    }
    assert_eq!(route(&layout, &app).target, 0);
    layout.pins.insert(app.name.clone(), 1);
    assert_eq!(route(&layout, &app).target, 1);
}
