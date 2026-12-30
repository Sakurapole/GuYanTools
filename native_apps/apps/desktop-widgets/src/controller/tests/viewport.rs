use super::*;

#[test]
fn list_menu_selects_and_drags_the_displayed_path_and_keeps_other_boxes_intact() {
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout.options.animations = false;
    c.layout.options.native_menu = false;
    c.selected = 1;
    for (i, file) in c.snapshot.desktop.entries.iter_mut().enumerate() {
        if !file.directory {
            file.bytes = Some((i as u64 + 1) * 1024);
        }
    }
    c.rebuild().unwrap();
    let untouched = c.widgets[&2].nav.visible.clone();
    let card = c.widgets[&1].ui.clone_strong();
    card.show().unwrap();
    card.set_hovered(true);
    card.window().set_size(PhysicalSize::new(352, 296));
    c.panel.window().set_size(PhysicalSize::new(1024, 728));
    let grid = frame(card.window(), "box-grid");
    assert!(card.get_data().columns > 1);
    click(card.window(), 330., 22.);
    time.set(250);
    slint::platform::update_timers_and_animations();
    frame(card.window(), "box-menu");
    click(card.window(), 270., 163.);
    let toggle =
        c.io.rx
            .try_iter()
            .find(|e| matches!(e, Event::Card(1, key, ..) if key == "toggle-list"))
            .unwrap();
    c.event(toggle, Instant::now()).unwrap();
    time.set(510);
    slint::platform::update_timers_and_animations();
    let list = frame(card.window(), "box-list");
    assert_ne!(grid, list);
    assert_eq!(card.get_data().columns, 1);
    assert!(card.get_data().list_view);
    let nav = &c.widgets[&1].nav;
    assert_eq!(nav.icon_px, (24. * nav.scale.max(1.)).round() as i32);
    let first = c.widgets[&1].nav.visible.get(0).unwrap().path.clone();
    click(card.window(), 302., 94.);
    let drag =
        c.io.rx.try_iter().find(
            |e| matches!(e, Event::FileDrag(1, 0, paths, _) if paths.first() == Some(&first)),
        );
    assert!(
        drag.is_some(),
        "the full row must address the first visible item"
    );
    assert_eq!(card.get_selected(), 0);
    click(card.window(), 295., 278.);
    time.set(770);
    slint::platform::update_timers_and_animations();
    frame(card.window(), "box-order-menu");
    click(card.window(), 270., 243.);
    let choose =
        c.io.rx
            .try_iter()
            .find(|e| matches!(e, Event::Card(1, key, 5, _) if key == "box-order"))
            .unwrap();
    c.event(choose, Instant::now()).unwrap();
    time.set(1040);
    slint::platform::update_timers_and_animations();
    frame(card.window(), "box-by-size");
    assert!(card.get_data().show_sizes);
    assert_eq!(card.get_data().order_index, 5);
    assert!(card
        .get_data()
        .files
        .row_data(0)
        .unwrap()
        .size_label
        .ends_with("KiB"));
    assert!(Rc::ptr_eq(&untouched, &c.widgets[&2].nav.visible));
    let selected = card.get_selected() as usize;
    assert_eq!(c.widgets[&1].nav.visible.get(selected).unwrap().path, first);
    let sorted = c.widgets[&1].nav.visible.clone();
    action(&mut c, "sort", 2);
    assert!(Rc::ptr_eq(&sorted, &c.widgets[&1].nav.visible));
    action(&mut c, "box-order", 0);
    assert_eq!(c.layout.cards[0].file_order, None);
    assert!(c.groups[&1]
        .items
        .windows(2)
        .all(|rows| rows[0].1 <= rows[1].1));
    frame(c.panel.window(), "box-list-settings");
}

#[test]
fn settings_resize_keeps_selected_card_draft_and_reachable_controls() {
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout.options.animations = false;
    c.sync_faces();
    let w = c.panel.clone_strong();
    let d = w.global::<Desk>();
    d.set_name("待保存的名称".into());
    let id = c.selected;
    for (width, height, compact) in [
        (1024, 728, false),
        (760, 500, true),
        (540, 360, true),
        (1180, 490, true),
        (1024, 728, false),
    ] {
        w.window().set_size(PhysicalSize::new(width, height));
        time.set(time.get() + 300);
        slint::platform::update_timers_and_animations();
        frame(w.window(), &format!("settings-{width}-{height}"));
        assert_eq!(w.get_compact(), compact);
        assert_eq!(d.get_name().as_str(), "待保存的名称");
        assert_eq!(c.selected, id);
    }
    w.window().set_size(PhysicalSize::new(540, 360));
    click(w.window(), 461., 222.);
    assert!(c.io.rx.try_iter().any(
        |event| matches!(event,Event::Panel(key,_,name) if key=="rename" && name=="待保存的名称")
    ));
    for i in 1..8 {
        d.set_page(i);
        time.set(time.get() + 300);
        slint::platform::update_timers_and_animations();
        frame(w.window(), &format!("settings-compact-tab-{i}"));
    }
}

#[test]
fn display_changes_resize_the_viewport_and_cancel_old_drag_geometry() {
    use crate::placement::Rect;
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let full = Screen {
        id: "aux".into(),
        work: Rect {
            x: -1920,
            y: -900,
            w: 1920,
            h: 1080,
        },
        primary: true,
        scale: 1.0,
    };
    let compact = Screen {
        id: "aux".into(),
        work: Rect {
            x: -740,
            y: -300,
            w: 680,
            h: 450,
        },
        primary: true,
        scale: 1.5,
    };
    let primary = Screen {
        id: "primary".into(),
        ..Screen::default()
    };
    c.screens = vec![full.clone()];
    let original = Rect {
        x: -920,
        y: -480,
        w: 920,
        h: 660,
    };
    c.layout.card_mut(1).unwrap().pos = full.capture(original, false);
    c.layout.options.animations = false;
    c.rebuild().unwrap();
    let card = c.layout.card(1).unwrap().clone();
    let rows = c.widgets[&1].nav.visible.clone();
    let columns = c.widgets[&1].ui.get_data().columns;
    let capacity = c.widgets[&1].nav.capacity;
    let now = Instant::now();
    c.next_screens = now + Duration::from_secs(100);
    c.card_action(1, "move", 0, Some(Point { x: -910, y: -470 }))
        .unwrap();
    c.drag_to(Some(Point { x: -1420, y: -780 }), true).unwrap();
    assert_ne!(c.layout.card(1).unwrap().pos, card.pos);
    c.update_screens(vec![compact.clone()], false).unwrap();
    assert!(c.drag.is_none());
    assert_eq!(c.layout.card(1), Some(&card));
    c.tick(now).unwrap();
    assert_eq!(c.widgets[&1].placed, Some(compact.work));
    assert!(c.widgets[&1].ui.get_data().columns < columns);
    assert!(c.widgets[&1].nav.capacity < capacity);
    assert_eq!(
        c.widgets[&1].nav.icon_px,
        compact.physical(c.layout.look.icon_size)
    );
    assert!(Rc::ptr_eq(&c.widgets[&1].nav.visible, &rows));
    c.update_screens(vec![primary.clone()], false).unwrap();
    c.tick(now + Duration::from_millis(100)).unwrap();
    assert_eq!(c.widgets[&1].placed, Some(primary.fit(&card.pos, true)));
    c.update_screens(vec![primary, full], false).unwrap();
    c.tick(now + Duration::from_millis(200)).unwrap();
    assert_eq!(c.widgets[&1].placed, Some(original));
    assert_eq!(c.widgets[&1].ui.get_data().columns, columns);
    assert_eq!(c.layout.card(1), Some(&card));
}

#[test]
fn reduced_work_area_separates_overlapping_cards_without_editing_the_saved_layout() {
    use crate::placement::Rect;
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout = Layout::desktop_mode_default();
    let full = Screen {
        id: "main".into(),
        ..Screen::default()
    };
    c.screens = vec![full.clone()];
    let a = c.layout.add(Kind::Wallpaper).unwrap();
    let b = c.layout.add(Kind::Clock).unwrap();
    for (id, y) in [(a, 152), (b, 332)] {
        c.layout.card_mut(id).unwrap().pos = full.capture(
            Rect {
                x: 960,
                y,
                w: 300,
                h: 164,
            },
            false,
        );
    }
    c.rebuild().unwrap();
    let original = c.layout.clone();
    let small = Screen {
        work: Rect {
            x: -560,
            y: 10,
            w: 560,
            h: 410,
        },
        ..full.clone()
    };
    c.update_screens(vec![small.clone()], false).unwrap();
    let x = c.widgets[&a].fitted.unwrap();
    let y = c.widgets[&b].fitted.unwrap();
    assert!(x.overlap(y).1 <= 0);
    assert!(small.work.contains(Point {
        x: y.x,
        y: y.y + y.h - 1
    }));
    c.update_screens(vec![full], false).unwrap();
    assert!(c.widgets[&a].fitted.is_none() && c.widgets[&b].fitted.is_none());
    assert_eq!(c.layout, original);
}

#[test]
fn switching_modes_at_depth_releases_pixels_and_restarts_at_the_top() {
    i_slint_backend_testing::init_no_event_loop();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    let seed = c.snapshot.desktop.entries[1].clone();
    c.snapshot.desktop.entries = (0..500)
        .map(|i| {
            let name = format!("report-{i:04}.txt");
            Item {
                path: name.clone().into(),
                name,
                ..seed.clone()
            }
        })
        .collect();
    c.rebuild().unwrap();
    c.card_action(1, "viewport", 400, None).unwrap();
    let model = c.widgets[&1].nav.visible.clone();
    assert_eq!(c.widgets[&1].nav.first, 400);
    c.card_action(1, "toggle-list", 0, None).unwrap();
    let widget = &c.widgets[&1];
    assert_eq!(widget.nav.first, 0);
    assert_eq!(widget.ui.get_scroll_offset(), 0.);
    assert!(Rc::ptr_eq(&model, &widget.nav.visible));
    assert!(model.retained() <= widget.nav.capacity);
    assert_eq!(model.row_data(499).unwrap().name, "report-0499.txt");
    assert_eq!(model.retained(), widget.nav.capacity);
    assert!(model.row_data(500).is_none());
}

#[test]
#[ignore = "release benchmark for an isolated 10,000-item directory model"]
fn large_box_viewport_probe() {
    i_slint_backend_testing::init_no_event_loop();
    let layout = Layout::default();
    let card = &layout.cards[0];
    let mut sample = examples();
    let mut file = sample.desktop.entries[1].clone();
    file.directory = false;
    sample.desktop.entries = (0..10_000)
        .map(|index| {
            let mut entry = file.clone();
            entry.name = format!("report-{index:05}.txt");
            entry.path = PathBuf::from("reports").join(&entry.name);
            entry
        })
        .collect();
    let now = Instant::now();
    let mut groups = sample.groups(&layout);
    let grouping = now.elapsed();
    let mut nav = Navigation::default();
    let (send, requests) = std::sync::mpsc::channel();
    let mut images = Images::new(send, false);
    let now = Instant::now();
    let mut face = nav.face(card, &layout, &groups, &mut images, false);
    let cold = now.elapsed();
    assert_eq!(face.files.row_count(), 10_000);
    let initial = requests.try_iter().count();
    assert_eq!(initial, nav.capacity);
    let mut changes = vec![];
    let mut scroll = vec![];
    for i in 1..=40 {
        let start = Instant::now();
        nav.scroll_to(i * 200);
        nav.refresh_icons(&mut images);
        scroll.push(start.elapsed());
        assert_eq!(
            face.files.row_data(nav.first).unwrap().name,
            format!("report-{:05}.txt", nav.first)
        );
        let start = Instant::now();
        face = nav.face(card, &layout, &groups, &mut images, false);
        changes.push(start.elapsed());
        assert_eq!(nav.visible.retained(), nav.capacity);
        assert_eq!(face.files.row_count(), 10_000);
    }
    changes.sort();
    scroll.sort();
    let mut sort_times = Vec::new();
    for order in [
        FileOrder::Extension,
        FileOrder::Size,
        FileOrder::Modified,
        FileOrder::Category,
        FileOrder::Name,
    ]
    .into_iter()
    .cycle()
    .take(25)
    {
        let start = Instant::now();
        groups.get_mut(&card.id).unwrap().sort(order);
        let next = nav.face(card, &layout, &groups, &mut images, false);
        sort_times.push(start.elapsed());
        assert_eq!(next.files.row_count(), 10_000);
        assert_eq!(nav.visible.retained(), nav.capacity);
    }
    sort_times.sort();
    println!(
        "BOX_SORT_10000 p50={:?} p95={:?}",
        sort_times[12], sort_times[23]
    );
    println!("BOX_10000 group={grouping:?} cold={cold:?} requests={initial} refresh_p50={:?} refresh_p95={:?} scroll_p95={:?}", changes[19], changes[37], scroll[37]);
}
