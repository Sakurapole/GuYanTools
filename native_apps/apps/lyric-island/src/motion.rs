//! Keep the real hit area and the visible island on the same physical frame.
use crate::placement::Rect;
use std::time::{Duration, Instant};

const RESIZE: Duration = Duration::from_millis(220);
const SHOW: Duration = Duration::from_millis(180);
const HIDE: Duration = Duration::from_millis(150);

#[derive(Clone, Copy)]
struct Resize {
    start: Instant,
    from: Rect,
    to: Rect,
}

impl Resize {
    fn sample(self, now: Instant) -> Rect {
        let t = (now.saturating_duration_since(self.start).as_secs_f32() / RESIZE.as_secs_f32())
            .min(1.);
        let mix = |a: i32, b: i32| (b as f32 + (a - b) as f32 * (1. - t).powi(3)).round() as i32;
        let width = mix(self.from.width, self.to.width);
        let center = mix(
            self.from.x + self.from.width / 2,
            self.to.x + self.to.width / 2,
        );
        Rect {
            width,
            height: mix(self.from.height, self.to.height),
            x: center - width / 2,
            y: mix(self.from.y, self.to.y),
        }
    }
}

#[derive(Default)]
pub struct Motion {
    rect: Option<Rect>,
    resize: Option<Resize>,
    fade: Option<(Instant, f32, bool)>,
}

impl Motion {
    pub fn active(&self) -> bool {
        self.resize.is_some() || self.fade.is_some()
    }

    // A direction change starts at the current opacity, including rapid pointer re-entry.
    pub fn frame(
        &mut self,
        now: Instant,
        target: Option<Rect>,
        snap: bool,
        reduced: bool,
    ) -> Option<(Rect, f32)> {
        let show = target.is_some();
        let was_visible = self.rect.is_some();
        let (start, from, entering) =
            self.fade
                .unwrap_or((now, if was_visible { 1. } else { 0. }, was_visible));
        let elapsed = now.saturating_duration_since(start).as_secs_f32();
        let level = if reduced {
            if show {
                1.
            } else {
                0.
            }
        } else if entering {
            (from + elapsed / SHOW.as_secs_f32()).min(1.)
        } else {
            (from - elapsed / HIDE.as_secs_f32()).max(0.)
        };
        if !show && level == 0. {
            *self = Self::default();
            return None;
        }
        self.fade = if reduced || (show && level == 1.) {
            None
        } else if entering != show {
            Some((now, level, show))
        } else {
            Some((start, from, show))
        };
        let mut rect = self.rect.or(target)?;
        if let Some(move_to) = self.resize {
            rect = move_to.sample(now);
            if rect == move_to.to {
                self.resize = None;
            }
        }
        if let Some(to) = target {
            if snap || reduced {
                rect = to;
                self.resize = None;
            } else if self.resize.map_or(rect, |m| m.to) != to {
                self.resize = Some(Resize {
                    start: now,
                    from: rect,
                    to,
                });
            }
        }
        self.rect = Some(rect);
        Some((rect, level * level * (3. - 2. * level)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SMALL: Rect = Rect {
        x: 350,
        y: 0,
        width: 300,
        height: 62,
    };
    const LARGE: Rect = Rect {
        x: 200,
        y: 0,
        width: 600,
        height: 84,
    };

    #[test]
    fn fading_reverses_and_only_unmaps_the_last_frame() {
        let mut m = Motion::default();
        let t = Instant::now();
        let mut at = |ms, visible: bool| {
            m.frame(
                t + Duration::from_millis(ms),
                visible.then_some(SMALL),
                false,
                false,
            )
        };
        assert!(at(0, false).is_none());
        assert_eq!(at(0, true), Some((SMALL, 0.)));
        assert!((at(90, true).unwrap().1 - 0.5).abs() < 0.001);
        assert_eq!(at(190, true), Some((SMALL, 1.)));
        at(200, false);
        let mid = at(275, false).unwrap();
        assert!((mid.1 - 0.5).abs() < 0.001);
        assert_eq!(at(275, true), Some(mid));
        assert!(at(310, true).unwrap().1 > mid.1);
        at(320, false);
        assert!(at(500, false).is_none());
        assert!(!m.active());
    }

    #[test]
    fn resize_stays_centered_and_can_retarget_without_jumps() {
        let mut m = Motion::default();
        let t = Instant::now();
        let mut at = |ms, target| {
            m.frame(t + Duration::from_millis(ms), Some(target), false, false)
                .unwrap()
                .0
        };
        at(0, SMALL);
        assert_eq!(at(300, LARGE), SMALL);
        let mid = at(380, LARGE);
        assert!((301..600).contains(&mid.width) && (63..84).contains(&mid.height));
        assert_eq!(mid.x + mid.width / 2, 500);
        assert_eq!(at(380, SMALL), mid);
        assert_eq!(at(610, SMALL), SMALL);
        assert!(!m.active());
        let later = t + Duration::from_secs(1);
        assert_eq!(m.frame(later, Some(LARGE), true, false), Some((LARGE, 1.)));
        assert_eq!(m.frame(later, None, false, true), None);
        assert_eq!(m.frame(later, Some(SMALL), false, true), Some((SMALL, 1.)));
    }
}
