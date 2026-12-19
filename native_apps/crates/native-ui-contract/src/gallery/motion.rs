use std::time::Instant;

/// Finite, interruptible transition for controlled switch values. Neither the
/// shared driver nor the model owns a timer: each view requests its next frame.
#[derive(Default)]
pub struct ScalarMotion {
    start: Option<Instant>,
    from: f32,
    target: f32,
}

impl ScalarMotion {
    pub fn frame(
        &mut self,
        now: Instant,
        target: f32,
        reduced: bool,
        ms: u64,
        curve: [f32; 4],
    ) -> (f32, bool) {
        let target = target.clamp(0., 1.);
        if reduced || ms == 0 {
            self.target = target;
            self.from = target;
            self.start = None;
            return (target, false);
        }
        if self.start.is_none() && (self.target - target).abs() > f32::EPSILON {
            self.from = self.target;
            self.target = target;
            self.start = Some(now);
        }
        let Some(start) = self.start else {
            return (self.target, false);
        };
        let elapsed = now.saturating_duration_since(start).as_secs_f32() * 1000. / ms as f32;
        if elapsed >= 1. {
            self.start = None;
            self.from = self.target;
            return (self.target, false);
        }
        (self.from + (self.target - self.from) * ease(elapsed, curve), true)
    }
}

#[derive(Default)]
pub struct SwitchMotion {
    start: Option<Instant>,
    from: f32,
    target: Option<bool>,
}

fn ease(x: f32, [x1, y1, x2, y2]: [f32; 4]) -> f32 {
    let bezier = |t: f32, a: f32, b: f32| {
        let s = 1. - t;
        3. * s * s * t * a + 3. * s * t * t * b + t * t * t
    };
    // CSS time is the x coordinate, not the Bézier parameter.
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..16 {
        let mid = (lo + hi) * 0.5;
        if bezier(mid, x1, x2) < x {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    bezier((lo + hi) * 0.5, y1, y2)
}

impl SwitchMotion {
    pub fn frame(
        &mut self,
        now: Instant,
        checked: bool,
        reduced: bool,
        ms: u64,
        curve: [f32; 4],
    ) -> (f32, bool) {
        let end = if checked { 1. } else { 0. };
        if self.target.is_none() || reduced || ms == 0 {
            self.target = Some(checked);
            self.start = None;
            return (end, false);
        }
        let previous = if self.target == Some(true) { 1. } else { 0. };
        let position = match self.start {
            Some(start) => {
                let elapsed =
                    now.saturating_duration_since(start).as_secs_f32() * 1000. / ms as f32;
                if elapsed >= 1. {
                    self.start = None;
                    previous
                } else {
                    self.from + (previous - self.from) * ease(elapsed, curve)
                }
            }
            None => previous,
        };
        if self.target != Some(checked) {
            self.target = Some(checked);
            self.from = position;
            self.start = (position != end).then_some(now);
        }
        (position, self.start.is_some())
    }
}

#[test]
fn scalar_motion_interpolates_press_state_and_honors_reduced_motion() {
    use std::time::Duration;
    let mut tween = ScalarMotion::default();
    let start = Instant::now();
    assert_eq!(tween.frame(start, 0., false, 120, [0.2, 0.8, 0.2, 1.]), (0., false));
    let (_, running) = tween.frame(start + Duration::from_millis(1), 1., false, 120, [0.2, 0.8, 0.2, 1.]);
    assert!(running);
    let (middle, running) = tween.frame(start + Duration::from_millis(60), 1., false, 120, [0.2, 0.8, 0.2, 1.]);
    assert!(middle > 0. && middle < 1. && running);
    assert_eq!(tween.frame(start + Duration::from_millis(61), 0., true, 120, [0.2, 0.8, 0.2, 1.]), (0., false));
}

#[test]
fn switch_retargets_without_jumping_and_reduced_motion_stops_immediately() {
    use std::time::Duration;
    let mut tween = SwitchMotion::default();
    let start = Instant::now();
    let mut at = |t, checked, reduced| {
        tween.frame(
            start + Duration::from_millis(t),
            checked,
            reduced,
            140,
            [0.2, 0.8, 0.2, 1.],
        )
    };
    assert_eq!(at(0, false, false), (0., false));
    assert_eq!(at(10, true, false), (0., true));
    let middle = at(60, true, false);
    assert!(middle.0 > 0.5 && middle.0 < 1. && middle.1);
    assert_eq!(at(60, false, false), middle);
    assert_eq!(at(205, false, false), (0., false));
    assert_eq!(at(210, true, false), (0., true));
    assert_eq!(at(220, true, true), (1., false));
    assert_eq!(at(221, true, false), (1., false));
}
