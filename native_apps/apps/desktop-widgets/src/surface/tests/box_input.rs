use super::*;

fn click_target(point: POINT, expected: HWND) {
    unsafe {
        let hit = WindowFromPoint(point);
        assert_eq!(
            hit, expected,
            "wrong recipient at ({}, {})",
            point.x, point.y
        );
        let mut local = point;
        assert_ne!(ScreenToClient(hit, &mut local), 0);
        let position = ((local.y << 16) | local.x) as isize;
        SendMessageW(hit, WM_LBUTTONDOWN, 1, position);
        SendMessageW(hit, WM_LBUTTONUP, 0, position);
    }
}

#[test]
#[ignore = "two overlapping non-activating test windows, no global mouse input"]
fn pass_through_reaches_the_lower_card_but_retains_menu_and_tab_input() {
    unsafe {
        SetThreadDpiAwarenessContext(-4isize as _);
    }
    let _ole = platform::Ole::start();
    i_slint_backend_testing::init_no_event_loop();
    let screen = platform::screens().remove(0);
    let mut layout = Layout::default();
    layout.look.opacity = 88;
    layout.look.radius = 14;
    assert!(layout.merge_boxes(2, 1));
    let (tx, rx) = mpsc::channel();
    let mut widget = Widget::new(layout.card(1).unwrap(), tx, true).unwrap();
    let (send, _) = mpsc::channel();
    let mut images = Images::new(send, true);
    let (tx, _) = mpsc::channel();
    let (lower, mut base) = DesktopSurface::new(4, tx).unwrap();
    lower.set_skin(images.skin(&layout.look));
    lower.global::<crate::UiTheme>().set_reduced_motion(true);
    let received = Rc::new(Cell::new(0));
    let count = received.clone();
    lower.on_action(move |key, _| {
        if key == "move" {
            count.set(count.get() + 1);
        }
    });
    lower.show().unwrap();
    widget.ui.show().unwrap();
    let mut expected = 0;
    for (scale, bottom) in [(1., false), (1.25, true), (1.5, false)] {
        let px = |n: f32| (n * scale).round() as i32;
        let rect = Rect {
            x: screen.work.x + 12,
            y: screen.work.y + 20,
            w: px(352.),
            h: px(296.),
        };
        layout.look.title_bottom = bottom;
        let body = POINT {
            x: rect.x + px(108.),
            y: rect.y + px(148.),
        };
        let lower_rect = Rect {
            y: body.y - px(22.),
            ..rect
        };
        assert!(base.present(lower_rect, scale, false));
        unsafe {
            raise_fixture(base.hwnd());
        }
        for enabled in [false, true, false] {
            layout.card_mut(1).unwrap().click_through = enabled;
            widget.sync(
                layout.card(1).unwrap(),
                &layout,
                &BTreeMap::new(),
                &mut images,
                false,
            );
            let surface = widget.surface.as_mut().unwrap();
            assert!(surface.present(rect, scale, false));
            unsafe {
                raise_fixture(surface.hwnd());
                if enabled {
                    raise_fixture(surface.input_hwnd());
                }
            }
            assert_eq!(surface.controls.is_some(), enabled);
            click_target(body, if enabled { base.hwnd() } else { surface.hwnd() });
            expected += i32::from(enabled);
            assert_eq!(received.get(), expected);
            let control = surface.input_hwnd();
            let y = |offset| {
                if bottom {
                    rect.y + rect.h - px(offset)
                } else {
                    rect.y + px(offset)
                }
            };
            if enabled {
                // Open the real built-in "..." menu. Its close action must
                // still work when there are no hit targets behind the header.
                click_target(
                    POINT {
                        x: rect.x + px(330.),
                        y: y(22.),
                    },
                    control,
                );
                assert!(widget.ui.get_menu_open());
                i_slint_backend_testing::mock_elapsed_time(std::time::Duration::from_millis(260));
                slint::platform::update_timers_and_animations();
                assert!(surface.present(rect, scale, false));
                click_target(
                    POINT {
                        x: rect.x + px(264.),
                        y: rect.y + px(if bottom { 166. } else { 197. }),
                    },
                    control,
                );
                assert!(rx
                    .try_iter()
                    .any(|e| matches!(e,Event::Card(1,k,..) if k=="toggle-input")));
                assert!(!widget.ui.get_menu_open());
                assert!(surface.present(rect, scale, false));
                click_target(
                    POINT {
                        x: rect.x + px(264.),
                        y: y(22.),
                    },
                    control,
                );
                assert!(rx
                    .try_iter()
                    .any(|e| matches!(e,Event::Card(1,k,2,_) if k=="box-tab")));
                // Consume the pointer feedback from the tab release first.
                assert!(surface.present(rect, scale, false));
                // Moving both native planes must reuse the rendered content.
                for i in 1..=60 {
                    assert!(surface.present(
                        Rect {
                            x: rect.x + i,
                            ..rect
                        },
                        scale,
                        false
                    ));
                    assert!(!surface.painted, "drag step {i} redrew the card");
                }
            }
        }
    }
    widget.hide().unwrap();
    assert!(widget.surface.as_ref().unwrap().input_hwnd().is_null());
    base.hide();
}
