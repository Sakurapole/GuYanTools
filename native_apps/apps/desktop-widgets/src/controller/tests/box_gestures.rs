use super::interactions::{advance, preview};
use super::*;
use crate::placement::{Rect, ResizeEdge};

#[test]
fn right_click_targets_the_selection_and_a_new_click_resets_it() {
    let (mut c, time) = preview();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    advance(&time, 320);
    pointer(&ui, 10., 81., Some(true));
    pointer(&ui, 157., 192., Some(false));
    let rows = &c.widgets[&1].nav.visible;
    let position = LogicalPosition::new(132., 110.);
    let button = PointerEventButton::Right;
    ui.window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    ui.window()
        .dispatch_event(WindowEvent::PointerPressed { position, button });
    ui.window()
        .dispatch_event(WindowEvent::PointerReleased { position, button });
    #[cfg(windows)]
    {
        let menu =
            c.io.rx
                .try_iter()
                .find_map(|event| match event {
                    Event::FileMenu(1, 1, paths, _) => Some(paths),
                    _ => None,
                })
                .expect("group menu");
        assert_eq!(menu.len(), 4);
        assert_eq!(menu[0], rows.get(1).unwrap().path);
    }
    assert_eq!(picked(&c, 1), [0, 1, 4, 5]);
    let all = rows.picked_paths();
    c.drop_files(2, all.clone()).unwrap();
    assert!(all
        .iter()
        .all(|p| c.groups[&2].items.iter().any(|(item, _)| item.path == *p)));
    assert_eq!(c.groups[&1].items.len(), 4);
    assert_eq!(ui.get_selected_count(), 0);
    advance(&time, 300);
    click(ui.window(), 50., 106.);
    assert_eq!(picked(&c, 1), [0]);
}

#[test]
#[ignore = "release benchmark for real Slint marquee redraw in a 10,000-row virtualized grid"]
fn large_box_band_cost() {
    let (mut c, time) = preview();
    let seed = c.snapshot.desktop.entries[1].clone();
    c.snapshot.desktop.entries = (0..10_000)
        .map(|i| {
            let name = format!("row-{i:05}.txt");
            Item {
                path: name.clone().into(),
                name,
                directory: false,
                ..seed.clone()
            }
        })
        .collect();
    c.rebuild().unwrap();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    advance(&time, 320);
    let rows = c.widgets[&1].nav.visible.clone();
    let capacity = c.widgets[&1].nav.capacity;
    let start = if ui.get_data().tabs.row_count() > 1 {
        81.
    } else {
        50.
    };
    assert_eq!(rows.row_count(), 10_000);
    let _ = ui.window().take_snapshot().unwrap();
    let mut samples = Vec::new();
    pointer(&ui, 10., start, Some(true));
    for n in 0..240 {
        let start_time = Instant::now();
        pointer(
            &ui,
            50. + (n * 7 % 260) as f32,
            105. + (n * 3 % 138) as f32,
            None,
        );
        let pixels = ui.window().take_snapshot().unwrap();
        assert_eq!(pixels.width(), 352);
        samples.push(start_time.elapsed().as_micros());
    }
    assert_eq!(ui.get_selected_count(), 0);
    pointer(&ui, 260., 195., Some(false));
    assert!(ui.get_selected_count() > 1);
    assert!(Rc::ptr_eq(&rows, &c.widgets[&1].nav.visible));
    assert!(rows.retained() <= capacity);
    samples.sort_unstable();
    println!(
        "BOX_BAND_10000 frames={} p50_us={} p95_us={} max_us={} retained={} capacity={} picks={}",
        samples.len(),
        samples[120],
        samples[228],
        samples[239],
        rows.retained(),
        capacity,
        ui.get_selected_count()
    );
}

fn pointer(ui: &crate::CardWindow, x: f32, y: f32, pressed: Option<bool>) {
    let position = LogicalPosition::new(x, y);
    let button = PointerEventButton::Left;
    ui.window()
        .dispatch_event(WindowEvent::PointerMoved { position });
    if let Some(down) = pressed {
        ui.window().dispatch_event(if down {
            WindowEvent::PointerPressed { position, button }
        } else {
            WindowEvent::PointerReleased { position, button }
        });
    }
}

fn picked(c: &Controller, id: Id) -> Vec<usize> {
    let rows = &c.widgets[&id].nav.visible;
    (0..rows.row_count()).filter(|&i| rows.picked(i)).collect()
}

#[test]
fn box_band_selects_visible_grid_in_both_directions_and_tracks_paths() {
    let (mut c, time) = preview();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    advance(&time, 300);
    let before = c.layout.clone();
    let model = c.widgets[&1].nav.visible.clone();
    frame(ui.window(), "box-band-start");
    pointer(&ui, 10., 81., Some(true));
    assert!(ui.get_selecting(), "grid gap must start an area gesture");
    pointer(&ui, 157., 192., None);
    frame(ui.window(), "box-band-moving");
    assert_eq!(
        ui.get_selected_count(),
        0,
        "selection is committed only on release"
    );
    pointer(&ui, 157., 192., Some(false));
    frame(ui.window(), "box-band-selected");
    assert_eq!(picked(&c, 1), [0, 1, 4, 5]);
    assert_eq!(ui.get_selected_count(), 4);
    assert!(Rc::ptr_eq(&model, &c.widgets[&1].nav.visible));
    assert!(c.drag.is_none());
    assert_eq!(c.layout, before);

    pointer(&ui, 331., 245., Some(true));
    pointer(&ui, 181., 95., Some(false));
    assert_eq!(picked(&c, 1), [2, 3, 6, 7]);
    ui.set_control_key(true);
    pointer(&ui, 11., 80., Some(true));
    pointer(&ui, 52., 109., Some(false));
    assert_eq!(picked(&c, 1), [0, 2, 3, 6, 7]);
    click(ui.window(), 38., 107.);
    assert_eq!(picked(&c, 1), [2, 3, 6, 7]);
    ui.set_control_key(false);
    let paths = model
        .picked_paths()
        .into_iter()
        .collect::<std::collections::HashSet<_>>();
    c.box_presentation(1, "box-order", 5).unwrap();
    let sorted = &c.widgets[&1].nav.visible;
    assert_eq!(
        sorted
            .picked_paths()
            .into_iter()
            .collect::<std::collections::HashSet<_>>(),
        paths
    );
    click(ui.window(), 10., 241.);
    assert!(picked(&c, 1).is_empty());
    assert_eq!(ui.get_selected(), -1);
    assert_eq!(ui.get_selected_count(), 0);
}

#[test]
fn repeated_marquees_do_not_fold_but_double_clicking_empty_space_still_does() {
    let (c, time) = preview();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    advance(&time, 320);
    for _ in 0..2 {
        pointer(&ui, 10., 81., Some(true));
        pointer(&ui, 157., 192., None);
        pointer(&ui, 10., 81., Some(false));
        advance(&time, 65);
    }
    let folded = || {
        c.io.rx
            .try_iter()
            .any(|e| matches!(e, Event::Card(1, key, ..) if key == "fold"))
    };
    assert!(!folded(), "returning to the origin is not a double click");
    advance(&time, 650);
    for _ in 0..2 {
        click(ui.window(), 10., 245.);
        advance(&time, 65);
    }
    assert!(folded(), "stationary double click still folds the box");
}

#[test]
fn list_band_uses_the_scrolled_model_and_preserves_virtual_rows() {
    let (mut c, time) = preview();
    let seed = c.snapshot.desktop.entries[1].clone();
    c.snapshot.desktop.entries = (0..10_000)
        .map(|i| {
            let name = format!("item-{i:05}.txt");
            Item {
                path: name.clone().into(),
                name,
                directory: false,
                ..seed.clone()
            }
        })
        .collect();
    c.layout.card_mut(1).unwrap().list_view = true;
    c.rebuild().unwrap();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    advance(&time, 300);
    let face = ui.get_data();
    let start = if face.tabs.row_count() > 1 { 78. } else { 46. };
    let row = face.row_height as f32;
    let model = c.widgets[&1].nav.visible.clone();
    assert_eq!(model.row_count(), 10_000);
    ui.set_scroll_offset(-400. * row);
    advance(&time, 24);
    frame(ui.window(), "list-band-scrolled");
    pointer(&ui, 11., start + 5., Some(true));
    assert!(ui.get_selecting());
    pointer(&ui, 152., start + 2.5 * row, None);
    frame(ui.window(), "list-band-moving");
    pointer(&ui, 152., start + 2.5 * row, Some(false));
    assert_eq!(picked(&c, 1), [400, 401, 402]);
    assert!(model.retained() <= c.widgets[&1].nav.capacity);
    pointer(&ui, 11., start + 5., Some(true));
    pointer(&ui, 50., start + 3.5 * row, None);
    ui.set_selecting(false);
    pointer(&ui, 50., start + 3.5 * row, Some(false));
    assert_eq!(picked(&c, 1), [400, 401, 402]);
    assert_eq!(ui.get_selected_count(), 3);
    ui.set_scroll_offset(0.);
    advance(&time, 24);
    click(ui.window(), 80., start + row / 2.);
    assert_eq!(picked(&c, 1), [0]);
}

#[test]
fn band_scrolls_in_a_mapped_folder_without_changing_pins_or_other_boxes() {
    let (mut c, time) = preview();
    let id = c.layout.add(Kind::Folder).unwrap();
    c.layout.card_mut(id).unwrap().folder = Some(PathBuf::from(r"C:\fixture"));
    c.layout.card_mut(id).unwrap().list_view = true;
    c.layout.options.group_folders = false;
    let seed = c.snapshot.desktop.entries[1].clone();
    let entries = (0..200)
        .map(|i| {
            let name = format!("row-{i:03}.txt");
            Item {
                path: PathBuf::from(r"C:\fixture").join(&name),
                name,
                directory: false,
                ..seed.clone()
            }
        })
        .collect();
    c.snapshot.folders.insert(
        id,
        Listing {
            entries,
            ..Default::default()
        },
    );
    c.rebuild().unwrap();
    let ui = c.widgets[&id].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    ui.show().unwrap();
    advance(&time, 300);
    let before = c.layout.clone();
    let y = if ui.get_data().tabs.row_count() > 1 {
        83.
    } else {
        51.
    };
    pointer(&ui, 11., y, Some(true));
    pointer(&ui, 145., 307., None);
    for _ in 0..9 {
        advance(&time, 40);
    }
    assert!(
        ui.get_scroll_offset() < -80.,
        "scroll={}",
        ui.get_scroll_offset()
    );
    frame(ui.window(), "folder-band-autoscroll");
    pointer(&ui, 145., 307., Some(false));
    let count = ui.get_selected_count();
    assert!((8..=11).contains(&count), "selected={count}");
    assert_eq!(picked(&c, id), (0..count as usize).collect::<Vec<_>>());
    let stopped = ui.get_scroll_offset();
    advance(&time, 160);
    assert_eq!(ui.get_scroll_offset(), stopped);
    assert!(picked(&c, 1).is_empty());
    assert_eq!(c.layout, before);
    c.begin_file_drag(
        id,
        4,
        c.widgets[&id].nav.visible.paths_for(4),
        Point { x: 50, y: 100 },
    );
    assert!(c.drag.is_none());
}

#[test]
fn edges_drive_distinct_axes_and_keep_opposite_edges_on_hidpi_screens() {
    use ResizeEdge::*;
    let (mut c, _time) = preview();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    for (x, y, expected) in [
        (2., 124., "size-left"),
        (350., 140., "size-right"),
        (180., 294., "size-bottom"),
        (11., 284., "size-bottom-left"),
        (339., 284., "size"),
        (161., 2., "move"),
    ] {
        click(ui.window(), x, y);
        let keys = c
            .io
            .rx
            .try_iter()
            .filter_map(|event| match event {
                Event::Card(1, key, ..) if key.starts_with("size") || key == "move" => Some(key),
                _ => None,
            })
            .collect::<Vec<_>>();
        assert_eq!(keys, [expected], "hit at {x} {y}");
    }
    c.card_action(1, "lock", 0, None).unwrap();
    for (x, y) in [(2., 155.), (180., 294.), (351., 120.)] {
        click(ui.window(), x, y);
    }
    assert!(!c
        .io
        .rx
        .try_iter()
        .any(|event| matches!(event,Event::Card(_,k,..) if k.starts_with("size"))));

    let screen = Screen {
        id: "negative".into(),
        scale: 1.5,
        work: Rect {
            x: -1500,
            y: -1200,
            w: 1500,
            h: 1200,
        },
        primary: true,
    };
    let bounds = Rect {
        x: -1200,
        y: -1050,
        w: 600,
        h: 450,
    };
    let limits = (264, 216, 1600, 1200);
    for (edge, expected) in [
        (Left, (260, 100, 340, 300)),
        (Right, (200, 100, 460, 300)),
        (Bottom, (200, 100, 400, 350)),
        (BottomLeft, (260, 100, 340, 350)),
        (BottomRight, (200, 100, 460, 350)),
    ] {
        let p = screen.resize(bounds, edge, (90, 75), limits);
        assert_eq!((p.x, p.y, p.width, p.height), expected);
    }
    for (delta, expected) in [(-5000, (0, 600)), (5000, (336, 264))] {
        let p = screen.resize(bounds, Left, (delta, -300), limits);
        assert_eq!((p.x, p.width), expected);
        assert_eq!(p.x + p.width, 600);
        assert_eq!(p.height, 300);
    }
    let p = screen.resize(bounds, BottomRight, (5000, 5000), limits);
    assert_eq!((p.x, p.y, p.width, p.height), (200, 100, 800, 700));
}

#[test]
fn selection_follows_same_paths_on_refresh_and_does_not_leak_to_another_tab() {
    let (mut c, time) = preview();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    advance(&time, 300);
    pointer(&ui, 11., 80., Some(true));
    pointer(&ui, 151., 195., Some(false));
    let before = c.widgets[&1].nav.visible.picked_paths();
    assert_eq!(before.len(), 4);
    let source = c.widgets[&1].nav.visible.get(0).unwrap().path.clone();
    c.begin_file_drag(1, 0, before.clone(), Point { x: 25, y: 100 });
    let Some(Drag {
        handle: Handle::File(_, group),
        ..
    }) = c.drag.as_ref()
    else {
        panic!("missing drag")
    };
    assert_eq!(group, &before);
    c.cancel_drag();
    c.snapshot
        .desktop
        .entries
        .retain(|item| item.path != source);
    c.rebuild().unwrap();
    let remaining = c.widgets[&1].nav.visible.picked_paths();
    assert_eq!(remaining.len(), 3);
    assert!(remaining.iter().all(|p| before.contains(p) && p != &source));
    assert_eq!(ui.get_selected_count(), 3);
    c.card_action(1, "tab", 1, None).unwrap();
    assert!(picked(&c, 1).is_empty());
    assert_eq!(ui.get_selected_count(), 0);
}

#[test]
fn left_resize_keeps_merged_boxes_in_sync_and_cancel_restores_position() {
    let (mut c, _) = preview();
    c.arrange(true);
    assert!(c.layout.merge_boxes(2, 1));
    c.rebuild().unwrap();
    let initial = c.layout.card(1).unwrap().pos.clone();
    let start = Point {
        x: initial.x + 1,
        y: initial.y + 130,
    };
    let end = Point {
        x: start.x + 45,
        y: start.y - 90,
    };
    for cancel in [true, false] {
        c.card_action(1, "size-left", 0, Some(start)).unwrap();
        c.drag_to(Some(end), true).unwrap();
        let changed = &c.layout.card(1).unwrap().pos;
        assert_eq!(
            (changed.x, changed.width, changed.height),
            (initial.x + 45, initial.width - 45, initial.height)
        );
        assert_eq!(&c.layout.card(2).unwrap().pos, changed);
        if cancel {
            c.cancel_drag();
            assert_eq!(c.layout.card(2).unwrap().pos, initial);
        } else {
            c.drag_to(Some(end), false).unwrap();
            c.activate_box(1, 2).unwrap();
            assert_eq!(c.layout.card(2).unwrap().pos.width, initial.width - 45);
        }
    }
    c.layout.card_mut(2).unwrap().click_through = true;
    c.card_action(2, "size-right", 0, Some(start)).unwrap();
    assert!(c.drag.is_none());
}

#[test]
fn confirmation_cannot_dissolve_a_different_or_replaced_box() {
    let (mut c, _) = preview();
    c.panel.hide().unwrap();
    c.card_action(2, "ask-dissolve-box", 0, None).unwrap();
    let first = c.dissolve.as_ref().unwrap().ui.clone_strong();
    c.layout.card_mut(2).unwrap().title = "已改变".into();
    first.invoke_finish(true);
    c.poll_dissolve().unwrap();
    assert!(c.layout.card(2).is_some());
    assert!(!first.window().is_visible());
    c.card_action(2, "ask-dissolve-box", 0, None).unwrap();
    let old = c.dissolve.as_ref().unwrap().ui.clone_strong();
    c.replace(c.layout.clone()).unwrap();
    old.invoke_finish(true);
    c.poll_dissolve().unwrap();
    assert!(c.layout.card(2).is_some());
    assert!(c.dissolve.is_none());
    assert!(!c.panel.window().is_visible());
}
