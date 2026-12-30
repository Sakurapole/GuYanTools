use crate::model::Placement;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    pub fn contains(self, point: Point) -> bool {
        point.x >= self.x
            && point.x < self.x + self.w
            && point.y >= self.y
            && point.y < self.y + self.h
    }

    #[cfg(windows)]
    pub fn fit_origin(self, point: Point, item: Self) -> Point {
        Point {
            x: point.x.clamp(self.x, self.x + (self.w - item.w).max(0)),
            y: point.y.clamp(self.y, self.y + (self.h - item.h).max(0)),
        }
    }

    #[cfg(windows)]
    pub fn union(self, other: Self) -> Self {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Self {
            x,
            y,
            w: (self.x + self.w).max(other.x + other.w) - x,
            h: (self.y + self.h).max(other.y + other.h) - y,
        }
    }

    pub fn title_bar(self, height: i32, bottom: bool) -> Self {
        Self {
            y: if bottom {
                self.y + self.h - height
            } else {
                self.y
            },
            h: height,
            ..self
        }
    }

    pub fn overlap(self, other: Self) -> (i32, i32) {
        (
            (self.x + self.w).min(other.x + other.w) - self.x.max(other.x),
            (self.y + self.h).min(other.y + other.h) - self.y.max(other.y),
        )
    }

    #[cfg(test)]
    fn center(self) -> Point {
        Point {
            x: self.x + self.w / 2,
            y: self.y + self.h / 2,
        }
    }
}

pub const CARD_SNAP_DISTANCE: i32 = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResizeEdge {
    Left,
    Right,
    Bottom,
    BottomLeft,
    BottomRight,
}

pub fn snap_move(
    rect: Rect,
    work: Rect,
    neighbors: impl Iterator<Item = Rect>,
    distance: i32,
) -> Rect {
    let mut x = None;
    let mut y = None;
    let consider = |best: &mut Option<i32>, delta: i32| {
        if delta.abs() <= distance && best.is_none_or(|old| delta.abs() < old.abs()) {
            *best = Some(delta);
        }
    };
    for delta in [work.x - rect.x, work.x + work.w - rect.x - rect.w] {
        consider(&mut x, delta);
    }
    for delta in [work.y - rect.y, work.y + work.h - rect.y - rect.h] {
        consider(&mut y, delta);
    }
    for other in neighbors {
        let (ox, oy) = rect.overlap(other);
        if oy >= -distance {
            for a in [rect.x, rect.x + rect.w] {
                for b in [other.x, other.x + other.w] {
                    if (work.x..=work.x + (work.w - rect.w).max(0)).contains(&(rect.x + b - a)) {
                        consider(&mut x, b - a);
                    }
                }
            }
        }
        if ox >= -distance {
            for a in [rect.y, rect.y + rect.h] {
                for b in [other.y, other.y + other.h] {
                    if (work.y..=work.y + (work.h - rect.h).max(0)).contains(&(rect.y + b - a)) {
                        consider(&mut y, b - a);
                    }
                }
            }
        }
    }
    Rect {
        x: rect.x + x.unwrap_or(0),
        y: rect.y + y.unwrap_or(0),
        ..rect
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Screen {
    pub id: String,
    pub work: Rect,
    pub scale: f32,
    pub primary: bool,
}

impl Default for Screen {
    fn default() -> Self {
        Self {
            id: String::new(),
            work: Rect {
                x: 0,
                y: 0,
                w: 1280,
                h: 720,
            },
            scale: 1.,
            primary: true,
        }
    }
}

pub fn selected<'a>(screens: &'a [Screen], id: &str) -> &'a Screen {
    screens
        .iter()
        .find(|s| s.id == id)
        .or_else(|| screens.iter().find(|s| s.primary))
        .unwrap_or(&screens[0])
}

fn adapted(value: i32, extent: i32, old: i32, size: i32, adapt: bool) -> i32 {
    let space = (extent - size).max(0);
    if adapt && old > size && old != extent {
        (value as f32 * space as f32 / (old - size) as f32).round() as i32
    } else {
        value
    }
    .clamp(0, space)
}

impl Screen {
    /// Use the original bounds and total delta, not the previous frame. Limit
    /// each moving edge to the work area before committing the opposite anchor.
    pub fn resize(
        &self,
        rect: Rect,
        edge: ResizeEdge,
        delta: (i32, i32),
        limits: (i32, i32, i32, i32),
    ) -> Placement {
        use ResizeEdge::*;
        let mut p = self.capture(rect, false);
        let (min_w, min_h, max_w, max_h) = limits;
        let (dx, dy) = (self.logical(delta.0), self.logical(delta.1));
        match edge {
            Left | BottomLeft => {
                let right = p.x + p.width;
                let limit = right.min(max_w);
                p.width = (p.width - dx).clamp(min_w.min(limit), limit);
                p.x = right - p.width;
            }
            Right | BottomRight => {
                let limit = (p.work_width - p.x).max(264).min(max_w);
                p.width = (p.width + dx).clamp(min_w.min(limit), limit);
            }
            Bottom => (),
        }
        if matches!(edge, Bottom | BottomLeft | BottomRight) {
            let limit = (p.work_height - p.y).max(164).min(max_h);
            p.height = (p.height + dy).clamp(min_h.min(limit), limit);
        }
        p
    }

    pub fn logical(&self, pixels: i32) -> i32 {
        (pixels as f32 / self.scale).round() as i32
    }
    pub fn physical(&self, logical: i32) -> i32 {
        (logical as f32 * self.scale).round() as i32
    }

    pub fn fit(&self, p: &Placement, adapt: bool) -> Rect {
        let w = self.physical(p.width).min(self.work.w);
        let h = self.physical(p.height).min(self.work.h);
        let x = adapted(p.x, self.logical(self.work.w), p.work_width, p.width, adapt);
        let y = adapted(
            p.y,
            self.logical(self.work.h),
            p.work_height,
            p.height,
            adapt,
        );
        Rect {
            x: self.work.x + self.physical(x).min(self.work.w - w),
            y: self.work.y + self.physical(y).min(self.work.h - h),
            w,
            h,
        }
    }

    pub fn capture(&self, rect: Rect, snap: bool) -> Placement {
        let work_width = self.logical(self.work.w);
        let work_height = self.logical(self.work.h);
        let width = self
            .logical(rect.w)
            .clamp(264, 1600)
            .min(work_width.max(264));
        let height = self
            .logical(rect.h)
            .clamp(164, 1200)
            .min(work_height.max(164));
        let offset = |n: i32, end: i32| {
            if snap && n <= CARD_SNAP_DISTANCE {
                0
            } else if snap && end - n <= CARD_SNAP_DISTANCE {
                end.max(0)
            } else {
                n.clamp(0, end.max(0))
            }
        };
        Placement {
            monitor: self.id.clone(),
            width,
            height,
            work_width,
            work_height,
            x: offset(self.logical(rect.x - self.work.x), work_width - width),
            y: offset(self.logical(rect.y - self.work.y), work_height - height),
        }
    }

    pub fn free(&self, mut placement: Placement, occupied: &[Rect]) -> Placement {
        // Prefer the right edge so the first run doesn't cover Explorer's icon columns.
        let (w, h) = (self.logical(self.work.w), self.logical(self.work.h));
        let mut best = i64::MAX;
        let mut result = placement.clone();
        for x in (12..=(w - placement.width - 20).max(12)).rev().step_by(24) {
            for y in (20..=(h - placement.height - 12).max(20)).step_by(20) {
                placement.x = x;
                placement.y = y;
                let r = self.fit(&placement, false);
                let overlap: i64 = occupied
                    .iter()
                    .map(|b| {
                        let dx = (r.x + r.w + 12).min(b.x + b.w + 12) - r.x.max(b.x);
                        let dy = (r.y + r.h + 12).min(b.y + b.h + 12) - r.y.max(b.y);
                        dx.max(0) as i64 * dy.max(0) as i64
                    })
                    .sum();
                if overlap < best {
                    best = overlap;
                    result = self.capture(r, false);
                    if best == 0 {
                        return result;
                    }
                }
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nearby_card_and_screen_edges_snap_without_moving_distant_cards() {
        let work = Rect {
            x: -1920,
            y: -100,
            w: 1920,
            h: 1080,
        };
        let target = Rect {
            x: -1000,
            y: 200,
            w: 200,
            h: 150,
        };
        let moving = Rect {
            x: -796,
            y: 204,
            w: 220,
            h: 180,
        };
        let snap = |r| snap_move(r, work, [target].into_iter(), CARD_SNAP_DISTANCE);
        assert_eq!(
            snap(moving),
            Rect {
                x: -800,
                y: 200,
                ..moving
            }
        );
        let distant = Rect { y: 510, ..moving };
        assert_eq!(snap(distant), distant);
        let just_outside = Rect {
            x: -795,
            y: 205,
            ..moving
        };
        assert_eq!(snap(just_outside), just_outside);
        let edge = Rect {
            x: -1916,
            y: -96,
            ..moving
        };
        assert_eq!(
            snap(edge),
            Rect {
                x: -1920,
                y: -100,
                ..edge
            }
        );
    }

    #[test]
    fn cross_dpi_roundtrip_edge_snap_and_unplug() {
        let s = Screen {
            id: "left".into(),
            work: Rect {
                x: -1920,
                y: -100,
                w: 1920,
                h: 1060,
            },
            scale: 1.5,
            primary: false,
        };
        let r = Rect {
            x: -1916,
            y: 110,
            w: 480,
            h: 420,
        };
        let p = s.capture(r, true);
        assert_eq!(p.x, 0);
        assert_eq!(s.fit(&p, true), Rect { x: -1920, ..r });
        let screens = [Screen::default()];
        let replaced = selected(&screens, &p.monitor).fit(&p, true);
        assert!(replaced.x >= 0 && replaced.y + replaced.h <= 720);
        let first = screens[0].free(p.clone(), &[]);
        let a = screens[0].fit(&first, false);
        let b = screens[0].fit(&screens[0].free(p, &[a]), false);
        assert!(!a.contains(b.center()));
    }
}
