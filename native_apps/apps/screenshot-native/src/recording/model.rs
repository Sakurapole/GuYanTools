use std::time::{Duration, Instant};

pub const HNS: u64 = 10_000_000;
pub const AUDIO_HZ: u32 = 48_000;
pub const RATES: [u32; 4] = [15, 24, 30, 60];

/// Physical pixels in virtual desktop coordinates. Negative origins are normal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Area {
    /// Electron's DIP conversion can round a monitor out by one pixel at
    /// fractional DPI. Intersect the authorized rectangle with the real
    /// monitor, never slide it inward to read a different column.
    pub fn on_screen(self, expected: Self, actual: Self) -> Result<Self, String> {
        self.within(expected)?;
        let edges = |d: Self| {
            [
                i64::from(d.x),
                i64::from(d.y),
                i64::from(d.x) + i64::from(d.width),
                i64::from(d.y) + i64::from(d.height),
            ]
        };
        let screen = edges(actual);
        if edges(expected)
            .iter()
            .zip(screen)
            .any(|(a, b)| a.abs_diff(b) > 2)
        {
            return Err("显示器尺寸已改变，请重新框选".into());
        }
        let rect = edges(self);
        let x = rect[0].max(screen[0]);
        let y = rect[1].max(screen[1]);
        let width = rect[2].min(screen[2]) - x;
        let height = rect[3].min(screen[3]) - y;
        if width <= 0 || height <= 0 {
            return Err("选区不在屏幕内".into());
        }
        Ok(Self {
            x: x as i32,
            y: y as i32,
            width: width as u32,
            height: height as u32,
        })
    }

    pub fn within(self, display: Self) -> Result<(u32, u32), String> {
        let check = |origin: i32, start: i32, size: u32, extent: u32| {
            let local = u32::try_from(start.checked_sub(origin)?).ok()?;
            if size == 0 || local.checked_add(size)? > extent || extent > 16_384 {
                return None;
            }
            origin.checked_add(extent as i32)?;
            Some(local)
        };
        check(display.x, self.x, self.width, display.width)
            .zip(check(display.y, self.y, self.height, display.height))
            .ok_or_else(|| "选区超出屏幕范围，请重新框选".to_string())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Encoder {
    Auto,
    Hardware,
    Named(String),
    Software,
}

#[derive(Clone, Debug)]
pub struct Options {
    pub fps: u32,
    pub encoder: Encoder,
    /// Thousandths of a bit per pixel per frame for the automatic presets.
    pub quality: u32,
    pub bitrate_mbps: Option<u32>,
    pub cursor: bool,
    pub system: bool,
    pub mic: bool,
    pub mic_id: Option<String>,
    pub volume: [f32; 2],
    pub audio_kbps: u32,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            fps: 30,
            encoder: Encoder::Auto,
            quality: 220,
            bitrate_mbps: None,
            cursor: true,
            system: false,
            mic: false,
            mic_id: None,
            volume: [1.0; 2],
            audio_kbps: 192,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Format {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub bitrate: u32,
    pub audio_kbps: Option<u32>,
}

impl Format {
    pub fn new(area: Area, options: &Options) -> Result<Self, String> {
        if !(1..=16_384).contains(&area.width)
            || !(1..=16_384).contains(&area.height)
            || !RATES.contains(&options.fps)
            || ![128, 192, 256].contains(&options.audio_kbps)
            || !options.volume.iter().all(|v| (0.0..=1.0).contains(v))
            || ![100, 220, 400].contains(&options.quality)
            || options
                .bitrate_mbps
                .is_some_and(|v| !(1..=100).contains(&v))
        {
            return Err("录屏尺寸或参数无效".into());
        }
        let width = area.width.max(16).next_multiple_of(2);
        let height = area.height.max(16).next_multiple_of(2);
        let bitrate = options
            .bitrate_mbps
            .map(|v| v * 1_000_000)
            .unwrap_or_else(|| {
                (width as u64 * height as u64 * options.fps as u64 * options.quality as u64 / 1000)
                    .clamp(1_000_000, 80_000_000) as u32
            });
        Ok(Self {
            width,
            height,
            bitrate,
            fps: options.fps,
            audio_kbps: (options.system || options.mic).then_some(options.audio_kbps),
        })
    }

    pub fn video_time(self, index: u64) -> i64 {
        (index * HNS / self.fps as u64) as i64
    }
    pub fn frame_time(self, index: u64) -> (i64, i64) {
        let t = self.video_time(index);
        (t, self.video_time(index + 1) - t)
    }
}

/// Deadlines, video timestamps and audio cursors use the same active clock.
pub struct Clock {
    began: Instant,
    paused: Option<Instant>,
    next: u64,
    fps: u64,
    pub skipped: u64,
}

impl Clock {
    pub fn new(now: Instant, fps: u32) -> Self {
        Self {
            began: now,
            paused: None,
            fps: fps.into(),
            next: 0,
            skipped: 0,
        }
    }
    pub fn elapsed(&self, now: Instant) -> Duration {
        self.paused
            .unwrap_or(now)
            .saturating_duration_since(self.began)
    }
    pub fn pause(&mut self, now: Instant) {
        self.paused.get_or_insert(now);
    }
    pub fn resume(&mut self, now: Instant) {
        if let Some(pause) = self.paused.take() {
            self.began += now.saturating_duration_since(pause);
        }
    }
    pub fn wait(&self, now: Instant) -> Duration {
        Duration::from_nanos((self.next * 1_000_000_000).div_ceil(self.fps))
            .saturating_sub(self.elapsed(now))
    }
    pub fn due(&mut self, now: Instant) -> Option<u64> {
        if self.paused.is_some() {
            return None;
        }
        let index = (self.elapsed(now).as_nanos() * self.fps as u128 / 1_000_000_000) as u64;
        if index < self.next {
            return None;
        }
        self.skipped += index - self.next;
        self.next = index + 1;
        Some(index)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const DISPLAY: Area = Area {
        x: -2560,
        y: -120,
        width: 2560,
        height: 1440,
    };
    #[test]
    fn odd_selection_keeps_both_edges_and_checked_origin() {
        let rect = Area {
            x: -501,
            y: 100,
            width: 501,
            height: 281,
        };
        assert_eq!(rect.within(DISPLAY), Ok((2059, 220)));
        assert!(Area { x: -500, ..rect }.within(DISPLAY).is_err());
        assert!(Area {
            x: i32::MAX,
            ..rect
        }
        .within(DISPLAY)
        .is_err());
        assert!(Area {
            width: u32::MAX,
            ..rect
        }
        .within(DISPLAY)
        .is_err());
        let f = Format::new(rect, &Options::default()).unwrap();
        assert_eq!((f.width, f.height, f.audio_kbps), (502, 282, None));
    }
    #[test]
    fn dpi_rounding_intersects_without_moving_the_crop() {
        let expected = Area {
            x: -2561,
            width: 2562,
            ..DISPLAY
        };
        let area = Area {
            x: -499,
            y: 100,
            width: 500,
            height: 100,
        };
        let cropped = area.on_screen(expected, DISPLAY).unwrap();
        assert_eq!((cropped.x, cropped.width), (-499, 499));
        assert!(area
            .on_screen(
                expected,
                Area {
                    width: 2550,
                    ..DISPLAY
                }
            )
            .is_err());
    }
    #[test]
    fn no_drift_through_pause_late_frames_or_long_session() {
        for fps in RATES {
            let f = Format::new(
                DISPLAY,
                &Options {
                    fps,
                    ..Default::default()
                },
            )
            .unwrap();
            let start = Instant::now();
            let mut c = Clock::new(start, fps);
            assert_eq!(c.due(start), Some(0));
            assert_eq!(c.due(start), None);
            c.pause(start + Duration::from_secs(1));
            assert_eq!(
                c.elapsed(start + Duration::from_secs(9)),
                Duration::from_secs(1)
            );
            assert_eq!(c.due(start + Duration::from_secs(9)), None);
            let now = start + Duration::from_secs(10);
            c.resume(now);
            assert_eq!(c.due(now), Some(fps as u64));
            assert_eq!(c.skipped, fps as u64 - 1);
            assert_eq!(f.video_time(fps as u64 * 3600), 36_000_000_000);
            assert_eq!(
                (0..fps).map(|n| f.frame_time(n.into()).1).sum::<i64>(),
                HNS as i64
            );
        }
    }
}
