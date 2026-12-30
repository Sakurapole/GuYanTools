use super::*;
use crate::placement::Rect;

pub(super) fn preview() -> (Controller, Rc<Cell<u64>>) {
    let time = Rc::new(Cell::new(1));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout.options.animations = false;
    c.screens = vec![Screen::default()];
    c.next_screens = Instant::now() + Duration::from_secs(60);
    c.panel.window().set_size(PhysicalSize::new(1024, 728));
    c.sync_faces();
    c.tick(Instant::now()).unwrap();
    (c, time)
}

pub(super) fn advance(time: &Cell<u64>, by: u64) {
    time.set(time.get() + by);
    slint::platform::update_timers_and_animations();
}

#[test]
fn equal_tabs_fill_the_box_and_preserve_categories_and_feedback() {
    let (mut c, time) = preview();
    let third = c.layout.add(Kind::Desktop).unwrap();
    c.layout.card_mut(third).unwrap().title = "很长的标题不会盖住相邻的标签与菜单按钮".into();
    assert!(c.layout.merge_boxes(2, 1));
    assert!(c.layout.merge_boxes(third, 1));
    c.rebuild().unwrap();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(353, 296));
    ui.set_hovered(true);
    advance(&time, 300);
    assert_eq!(ui.get_data().box_tabs.row_count(), 3);
    assert!(ui.get_data().tabs.row_count() >= 2);
    frame(ui.window(), "box-tabs");
    let point = LogicalPosition::new(45., 107.);
    ui.window()
        .dispatch_event(WindowEvent::PointerMoved { position: point });
    frame(ui.window(), "box-tabs-hover");
    click(ui.window(), point.x, point.y);
    ui.window().dispatch_event(WindowEvent::PointerExited);
    frame(ui.window(), "box-tabs-selected");
    assert_eq!(ui.get_selected(), 0);
    c.card_action(1, "rename-box", 0, None).unwrap();
    let editor = ui.global::<crate::TitleEdit>();
    advance(&time, 20);
    frame(ui.window(), "box-tabs-inline");
    assert!(editor.get_active());
    assert!(editor.get_left() < 8. && editor.get_width() < 96.);
    editor.set_draft("资料".into());
    editor.invoke_finish(crate::TitleEnd::Save);
    c.poll_rename();
    assert_eq!(ui.get_selected(), 0);
    for id in [1, 2, third] {
        let tabs = c.widgets[&id].ui.get_data().box_tabs;
        assert_eq!(tabs.row_data(0).unwrap().label, "资料");
    }
    ui.set_selected(-1);
    for (x, id) in [
        (1., 1),
        (94., 1),
        (96., 2),
        (189., 2),
        (191., third),
        (284., third),
    ] {
        click(ui.window(), x, 22.);
        let tab = c.io.rx.try_iter().find_map(|event| match event {
            Event::Card(1, key, tab, _) if key == "box-tab" => Some(tab as Id),
            _ => None,
        });
        assert_eq!(tab, Some(id), "x={x}");
    }
    click(ui.window(), 120., 62.);
    assert!(c
        .io
        .rx
        .try_iter()
        .any(|e| matches!(e, Event::Card(1, key, 1, _) if key == "tab")));
    c.layout.look.title_bottom = true;
    c.layout.look.tabs_bottom = true;
    c.sync_faces();
    ui.window().set_size(PhysicalSize::new(264, 216));
    advance(&time, 300);
    frame(ui.window(), "box-tabs-bottom-compact");
    click(ui.window(), 96., 194.);
    assert!(c
        .io
        .rx
        .try_iter()
        .any(|e| matches!(e, Event::Card(1, key, 2, _) if key == "box-tab")));
    c.layout.card_mut(2).unwrap().visible = false;
    c.sync_faces();
    assert_eq!(ui.get_data().box_tabs.row_count(), 2);
    c.layout.card_mut(third).unwrap().visible = false;
    c.sync_faces();
    assert_eq!(ui.get_data().box_tabs.row_count(), 0);
    frame(ui.window(), "box-tabs-restored-single");
}

#[test]
fn two_tabs_replace_the_title_without_displacing_categories_or_actions() {
    let (mut c, time) = preview();
    c.layout.card_mut(1).unwrap().title = "收纳盒".into();
    c.layout.card_mut(2).unwrap().title = "收纳盒 2".into();
    c.layout.options.native_menu = false;
    assert!(c.layout.merge_boxes(1, 2));
    c.rebuild().unwrap();
    c.activate_box(2, 1).unwrap();
    c.tick(Instant::now()).unwrap();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(918, 260));
    ui.set_hovered(true);
    advance(&time, 240);
    frame(ui.window(), "wide-two-categories");
    assert_eq!(ui.get_data().box_tabs.row_count(), 2);
    assert_eq!(ui.get_data().box_tabs.row_data(1).unwrap().label, "收纳盒");
    assert_eq!(c.panel.global::<Desk>().get_face().box_tabs.row_count(), 2);
    for (x, key, index) in [
        (1., "box-tab", 2),
        (424., "box-tab", 2),
        (426., "box-tab", 1),
        (849., "box-tab", 1),
        (865., "fold", 0),
        (332., "tab", 1),
    ] {
        click(ui.window(), x, if key == "tab" { 62. } else { 22. });
        assert!(
            c.io.rx
                .try_iter()
                .any(|event| matches!(event,Event::Card(1,k,i,_) if k==key && i==index)),
            "x={x}, {key}"
        );
    }
    click(ui.window(), 896., 22.);
    assert!(
        c.io.rx
            .try_iter()
            .any(|event| matches!(event, Event::Card(1, key, ..) if key == "native-menu")),
        "a short box must route the same button to the system popup"
    );
    ui.window().set_size(PhysicalSize::new(918, 296));
    advance(&time, 300);
    click(ui.window(), 896., 22.);
    assert!(ui.get_menu_open());
    ui.set_menu_open(false);
    // Repeat the user's two-tab layout with eight items in one category.
    for (i, item) in c.snapshot.desktop.entries.iter_mut().take(8).enumerate() {
        item.name = format!("资料 {}.txt", i + 1);
        item.path = item.name.clone().into();
        item.directory = false;
    }
    c.rebuild().unwrap();
    advance(&time, 300);
    assert_eq!(ui.get_data().count, 8);
    assert_eq!(ui.get_data().tabs.row_count(), 1);
    frame(ui.window(), "wide-two-tabs");
    click(ui.window(), 44., 75.);
    assert_eq!(
        ui.get_selected(),
        0,
        "icons occupy the space immediately below the single header"
    );
    c.card_action(1, "rename-box", 0, None).unwrap();
    advance(&time, 80);
    frame(ui.window(), "wide-two-edit");
    let edit = ui.global::<crate::TitleEdit>();
    assert!((425.0..431.0).contains(&edit.get_left()));
    assert!(edit.get_left() + edit.get_width() < 850.);
    assert!(edit.get_top() >= 0. && edit.get_top() + edit.get_height() <= 44.);
    edit.set_draft("临时项目".into());
    edit.invoke_finish(crate::TitleEnd::Blur);
    c.poll_rename();
    assert_eq!(c.layout.card(1).unwrap().title, "临时项目");
    assert_eq!(c.layout.card(2).unwrap().title, "收纳盒 2");
    c.apply_appearance(true, Material::Acrylic);
    advance(&time, 300);
    frame(ui.window(), "wide-two-dark");
}

#[test]
fn tab_press_switch_cancel_return_and_detach_across_displays() {
    let (mut c, _) = preview();
    c.screens.push(Screen {
        id: "upper".into(),
        work: Rect {
            x: -100,
            y: -1400,
            w: 2200,
            h: 1400,
        },
        scale: 1.5,
        primary: false,
    });
    let third = c.layout.add(Kind::Desktop).unwrap();
    c.layout.card_mut(third).unwrap().list_view = true;
    c.layout.card_mut(2).unwrap().click_through = true;
    c.layout.pins.insert("文档.docx".into(), 1);
    assert!(c.layout.merge_boxes(2, 1));
    assert!(c.layout.merge_boxes(third, 1));
    c.rebuild().unwrap();
    c.tick(Instant::now()).unwrap();
    let r = c.widgets[&1].placed.unwrap();
    let second = Point {
        x: r.x + r.w / 2,
        y: r.y + 22,
    };
    c.card_action(1, "box-tab", 2, Some(second)).unwrap();
    c.drag_to(Some(second), false).unwrap();
    assert_eq!(c.layout.stack(1).unwrap().active, 2);
    c.tick(Instant::now()).unwrap();
    let prior = c.layout.clone();
    let dest = Point { x: 700, y: -960 };
    let press = |c: &mut Controller| c.card_action(2, "box-tab", 2, Some(second)).unwrap();
    press(&mut c);
    c.drag_to(Some(dest), true).unwrap();
    assert!(c.widgets[&2].ui.get_merge_hint().contains("分离"));
    assert_eq!(c.layout, prior);
    c.drag_to(Some(second), false).unwrap();
    assert_eq!(c.layout, prior);
    press(&mut c);
    c.drag_to(Some(dest), true).unwrap();
    c.cancel_drag();
    assert_eq!(c.layout, prior);
    assert!(c.widgets[&2].ui.get_merge_hint().is_empty());
    press(&mut c);
    c.drag_to(Some(dest), false).unwrap();
    assert_eq!(c.layout.stack(third).unwrap().active, 1);
    assert!(c.layout.stack(2).is_none());
    let detached = c.layout.card(2).unwrap();
    assert!(detached.click_through);
    let bounds = c.screens[1].fit(&detached.pos, true);
    assert_eq!(detached.pos.monitor, "upper");
    assert!((bounds.x + bounds.w / 2 - dest.x).abs() <= 1);
    assert!((bounds.y + 33 - dest.y).abs() <= 1);
    assert_eq!(c.layout.card(1).unwrap().pos, prior.card(1).unwrap().pos);
    c.tick(Instant::now()).unwrap();
    let last = Point {
        x: r.x + 5 * (r.w - 68) / 6,
        y: r.y + 22,
    };
    c.card_action(1, "box-tab", third as i32, Some(last))
        .unwrap();
    c.drag_to(Some(Point { x: 410, y: 315 }), false).unwrap();
    assert!(c.layout.box_stacks.is_empty());
    assert!(c.layout.card(third).unwrap().list_view);
    assert_eq!(c.layout.rules, prior.rules);
    assert_eq!(c.layout.pins, prior.pins);
    assert_eq!(c.widgets[&1].ui.get_data().box_tabs.row_count(), 0);
    c.layout.validate().unwrap();
}

#[test]
fn title_double_click_edits_only_the_original_box_and_can_cancel() {
    let (mut c, time) = preview();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    let original = c.layout.clone();
    for _ in 0..2 {
        click(ui.window(), 95., 21.);
        advance(&time, 60);
    }
    let event =
        c.io.rx
            .try_iter()
            .find(|event| matches!(event,Event::Card(1,key,..) if key=="rename-box"))
            .expect("double-click title");
    c.event(event, Instant::now()).unwrap();
    let editor = ui.global::<crate::TitleEdit>();
    assert!(editor.get_active());
    advance(&time, 50);
    assert_eq!(editor.get_draft(), original.card(1).unwrap().title);
    frame(ui.window(), "rename-box");
    for invalid in ["    ", &"界".repeat(33)] {
        editor.set_draft(invalid.into());
        editor.invoke_finish(crate::TitleEnd::Save);
        c.poll_rename();
        assert!(!editor.get_error().is_empty());
        assert_eq!(c.layout, original);
    }
    frame(ui.window(), "rename-box-invalid");
    editor.invoke_finish(crate::TitleEnd::Cancel);
    c.poll_rename();
    assert!(c.rename.is_none() && !editor.get_active());
    assert_eq!(c.layout, original);
    c.card_action(1, "rename-box", 0, None).unwrap();
    let editor = ui.global::<crate::TitleEdit>();
    c.selected = 2;
    editor.set_draft("  今天的文档  ".into());
    editor.invoke_finish(crate::TitleEnd::Save);
    c.poll_rename();
    assert_eq!(c.layout.card(1).unwrap().title, "今天的文档");
    assert!(!c.layout.card(1).unwrap().folded);
    assert_eq!(c.layout.card(2), original.card(2));
    assert_eq!(c.selected, 2);
    c.card_action(1, "rename-box", 0, None).unwrap();
    c.layout.card_mut(1).unwrap().title = "主应用已修改".into();
    editor.invoke_finish(crate::TitleEnd::Save);
    c.poll_rename();
    assert_eq!(c.layout.card(1).unwrap().title, "主应用已修改");
    c.set_showing(false, false);
    assert!(c.rename.is_none());
}

#[test]
fn native_color_plane_previews_locally_and_applies_on_confirm() {
    let (mut c, time) = preview();
    let ui = c.panel.clone_strong();
    ui.global::<Desk>().set_page(2);
    c.panel_action("page", 2, "", Instant::now()).unwrap();
    advance(&time, 250);
    click(ui.window(), 785., 447.);
    advance(&time, 220);
    frame(ui.window(), "color-plane");
    click(ui.window(), 976., 545.);
    click(ui.window(), 850., 514.);
    advance(&time, 30);
    frame(ui.window(), "color-plane-draft");
    assert_eq!(c.layout.look.custom_color, None);
    click(ui.window(), 965., 447.);
    let event =
        c.io.rx
            .try_iter()
            .find(|e| matches!(e,Event::Panel(key,..) if key=="custom-color"))
            .unwrap();
    c.event(event, Instant::now()).unwrap();
    let saved = c.layout.look.custom_color.as_deref().unwrap();
    assert_ne!(saved, "#EAF3FE");
    assert_eq!(
        view::color(parse_rgb(saved).unwrap()),
        c.widgets[&1].ui.get_skin().background
    );
    advance(&time, 260);
    frame(ui.window(), "color-applied");
}

#[test]
fn desktop_and_box_feedback_match_without_resizing_the_icon() {
    let (mut c, time) = preview();
    let ui = c.widgets[&1].ui.clone_strong();
    ui.window().set_size(PhysicalSize::new(352, 296));
    let image =
        slint::SharedPixelBuffer::clone_from_slice(&[253, 19, 165, 255].repeat(34 * 34), 34, 34);
    let tile = crate::FileTile {
        icon: slint::Image::from_rgba8(image),
        has_icon: true,
        name: "图标".into(),
        ..Default::default()
    };
    let (sx, sy) = (16, 57);
    let at = |bytes: &[u8]| -> [u8; 3] {
        bytes[(sy * 352 + sx) * 4..(sy * 352 + sx) * 4 + 3]
            .try_into()
            .unwrap()
    };
    let pink = |bytes: &[u8]| {
        bytes
            .as_chunks::<4>()
            .0
            .iter()
            .enumerate()
            .filter_map(|(i, p)| (p[..3] == [253, 19, 165]).then_some(i))
            .collect::<Vec<_>>()
    };
    let blend = |base: [u8; 3], tint: [u8; 4]| {
        std::array::from_fn::<_, 3, _>(|i| {
            ((u32::from(tint[i]) * u32::from(tint[3])
                + u32::from(base[i]) * (255 - u32::from(tint[3]))
                + 127)
                / 255) as u8
        })
    };
    let compare = |actual: [u8; 3], expected: [u8; 3]| {
        assert!(
            actual.iter().zip(expected).all(|(a, b)| a.abs_diff(b) <= 3),
            "{actual:?} vs {expected:?}"
        )
    };
    for hex in ["#172034", "#E6F0EF"] {
        let look = Look {
            custom_color: Some(hex.into()),
            opacity: 100,
            ..Default::default()
        };
        ui.set_skin(c.images.skin(&look));
        ui.set_data(crate::Face {
            kind: "desktop".into(),
            count: 1,
            row_height: 70,
            files: view::model([tile.clone()]),
            ..Default::default()
        });
        ui.set_selected(-1);
        advance(&time, 250);
        let normal = frame(ui.window(), &format!("box-idle-{}", &hex[1..]));
        let position = LogicalPosition::new(42., 80.);
        ui.window()
            .dispatch_event(WindowEvent::PointerMoved { position });
        let hover = frame(ui.window(), &format!("box-hover-{}", &hex[1..]));
        let button = PointerEventButton::Left;
        ui.window()
            .dispatch_event(WindowEvent::PointerPressed { position, button });
        let pressed = frame(ui.window(), &format!("box-pressed-{}", &hex[1..]));
        ui.window()
            .dispatch_event(WindowEvent::PointerReleased { position, button });
        assert_eq!(ui.get_selected(), 0);
        ui.window().dispatch_event(WindowEvent::PointerExited);
        let selected = frame(ui.window(), &format!("box-selected-{}", &hex[1..]));
        let bounds = pink(&normal);
        assert!(bounds.len() > 1000);
        for pixels in [&hover, &pressed, &selected] {
            assert_eq!(pink(pixels), bounds);
        }
        let desktop_hover = [182, 220, 255, 41];
        compare(at(&hover), blend(at(&normal), desktop_hover));
        compare(at(&selected), blend(at(&normal), view::ICON_SELECTION));
        compare(at(&pressed), blend(at(&selected), desktop_hover));
    }
}
