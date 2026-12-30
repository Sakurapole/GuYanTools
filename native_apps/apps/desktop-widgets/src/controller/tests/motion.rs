use super::*;

// This drives the real Slint controls. Set GT_WIDGET_FRAMES to export the
// complete transition sequence without recording the user's desktop.
#[test]
fn first_run_through_manual_assignment_rules_and_theme() {
    use image::{
        codecs::png::{CompressionType, FilterType, PngEncoder},
        ImageEncoder,
    };
    use std::{
        fs,
        io::{BufWriter, Write},
    };
    let time = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(Software(time.clone()))).unwrap();
    let mut c = Controller::new(GuyanApp::preview(), true).unwrap();
    c.layout = Layout::desktop_mode_default();
    c.selected = 0;
    c.system_motion = true;
    c.next_screens = Instant::now() + Duration::from_secs(60);
    c.rebuild().unwrap();
    let panel = c.panel.clone_strong();
    let window = panel.window();
    window.set_size(PhysicalSize::new(1024, 728));
    let export = std::env::var_os("GT_WIDGET_FRAMES").map(PathBuf::from);
    let mut coordinates = export.as_ref().map(|dir| {
        fs::create_dir_all(dir).unwrap();
        BufWriter::new(fs::File::create(dir.join("pointer.csv")).unwrap())
    });
    let gestures = [
        (24, 938., 441.),  // preset
        (56, 495., 574.),  // manual picker
        (82, 727., 266.),  // one row
        (103, 712., 575.), // apply
        (134, 97., 171.),  // rules
        (161, 248., 194.), // switch
        (188, 88., 219.),  // theme
        (217, 837., 395.), // violet
        (250, 80., 118.),  // return to desktop
    ];
    let start = Instant::now();
    let mut previous = (740., 515.);
    let mut button_down = false;
    let mut press = Vec::new();
    let mut hover = Vec::new();
    for frame_index in 0..275 {
        time.set(frame_index as u64 * 40);
        let mut position = previous;
        for (frame, x, y) in gestures {
            if frame_index > frame + 3 {
                previous = (x, y);
                position = previous;
                continue;
            }
            let t = ((frame_index - frame + 15) as f32 / 12.).clamp(0., 1.);
            let mix = t * t * (3. - 2. * t);
            position = (
                previous.0 + (x - previous.0) * mix,
                previous.1 + (y - previous.1) * mix,
            );
            let position = LogicalPosition::new(position.0, position.1);
            let button = PointerEventButton::Left;
            window.dispatch_event(WindowEvent::PointerMoved { position });
            if frame_index == frame {
                button_down = true;
                window.dispatch_event(WindowEvent::PointerPressed { position, button });
            } else if frame_index == frame + 3 {
                button_down = false;
                window.dispatch_event(WindowEvent::PointerReleased { position, button });
            }
            break;
        }
        slint::platform::update_timers_and_animations();
        c.tick(start + Duration::from_millis(time.get())).unwrap();
        slint::platform::update_timers_and_animations();
        if let Some(log) = coordinates.as_mut() {
            writeln!(
                log,
                "{},{},{}",
                position.0,
                position.1,
                u8::from(button_down)
            )
            .unwrap();
        }
        if export.is_some()
            || matches!(
                frame_index,
                0 | 23 | 24 | 26 | 28 | 68 | 90 | 112 | 145 | 169 | 205 | 230 | 274
            )
        {
            let frame = window.take_snapshot().unwrap();
            if frame_index == 23 {
                hover = frame.as_bytes().to_vec();
            }
            if frame_index == 26 {
                press = frame.as_bytes().to_vec();
            }
            if let Some(dir) = &export {
                let output = BufWriter::new(
                    fs::File::create(dir.join(format!("{frame_index:03}.png"))).unwrap(),
                );
                PngEncoder::new_with_quality(output, CompressionType::Fast, FilterType::Sub)
                    .write_image(
                        frame.as_bytes(),
                        frame.width(),
                        frame.height(),
                        image::ExtendedColorType::Rgba8,
                    )
                    .unwrap();
            }
        }
        match frame_index {
            46 => assert_eq!(c.layout.cards.len(), 2),
            75 => assert!(panel.global::<Desk>().get_assigning()),
            95 => assert_eq!(panel.global::<Desk>().get_assigned(), 1),
            123 => assert_eq!(c.layout.pins.len(), 1),
            181 => assert!(!c.layout.rules[0].enabled),
            240 => assert_eq!(c.layout.look.palette, 2),
            274 => assert_eq!(panel.global::<Desk>().get_page(), 0),
            _ => (),
        }
    }
    assert!(hover != press && !press.is_empty());
}
