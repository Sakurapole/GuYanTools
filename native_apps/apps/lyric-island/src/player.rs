use crate::{
    provider::{MatchResult, Song},
    settings::Settings,
    timeline::Timeline,
    Verse,
};
use guyantools_app_sdk::PlaybackState;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};

pub struct Player {
    pub song: Option<Song>,
    pub generation: u64,
    pub playing: bool,
    pub loading_file: bool,
    pub timeline: Option<Timeline>,
    pub message: &'static str,
    pub source: &'static str,
    pub preview: bool,
    offset_ms: u64,
    speed: u32,
    sampled: Instant,
    lookup_at: Option<Instant>,
    active: Option<Arc<AtomicBool>>,
}

pub fn clock(ms: u64) -> String {
    let sec = ms / 1000;
    format!("{:02}:{:02}", sec / 60, sec % 60)
}

impl Player {
    pub fn new(preview: bool) -> Self {
        Self {
            song: None,
            generation: 0,
            playing: false,
            loading_file: false,
            timeline: if preview {
                Timeline::parse("[ti:海岸]\n[00:00]<00:00>海风<00:01.60>轻轻<00:02.8>掠过<00:04>窗台<00:05.8>\n[00:06]听见潮汐的回声\n[00:12]一路向晴朗的远方\n[00:18]风从海上来")
            } else {
                None
            },
            message: "",
            source: if preview { "示例歌词" } else { "" },
            preview,
            offset_ms: 0,
            speed: 1000,
            sampled: Instant::now(),
            lookup_at: None,
            active: None,
        }
    }

    pub fn cancel(&mut self) {
        if let Some(job) = self.active.take() {
            job.store(true, Ordering::Relaxed);
        }
        self.lookup_at = None;
    }

    pub fn update(&mut self, state: Option<PlaybackState>, now: Instant) -> bool {
        let next = state.as_ref().map(Song::from);
        let changed = match (&self.song, &next) {
            (Some(a), Some(b)) => !a.same_track(b),
            (None, None) => false,
            _ => true,
        };
        if changed {
            self.cancel();
            self.generation += 1;
            self.timeline = None;
            self.source = "";
            self.message = "";
        }
        self.playing = state.as_ref().is_some_and(|s| s.playing);
        self.offset_ms = state.as_ref().map_or(0, |s| s.position_ms);
        self.speed = state
            .as_ref()
            .and_then(|s| s.track.as_ref())
            .map_or(1000, |t| t.rate_milli);
        self.sampled = now;
        self.song = next;
        changed
    }

    pub fn position(&self, now: Instant, delay: u32) -> u64 {
        let elapsed = now.saturating_duration_since(self.sampled).as_millis() as u64;
        let mut position = self.offset_ms;
        if self.preview {
            let duration = self
                .timeline
                .as_ref()
                .and_then(|t| t.lines.last())
                .map_or(24000, |l| l.at.saturating_add(5500));
            position = elapsed % duration;
        } else if self.playing {
            // Interpolate between SMTC samples, but never run ahead for a stalled reader.
            position = position.saturating_add(elapsed.min(900) * self.speed as u64 / 1000);
        }
        if let Some(song) = self.song.as_ref().filter(|s| s.duration > 0) {
            position = position.min(song.duration);
        }
        position.saturating_sub(delay as u64)
    }

    pub fn schedule(&mut self, settings: &Settings, now: Instant, force: bool) {
        self.cancel();
        if self.preview || !settings.online || settings.info_only || (!settings.enabled && !force) {
            return;
        }
        if self.song.as_ref().is_some_and(Song::searchable)
            && (self.timeline.is_none() || force)
            && (self.playing || force)
        {
            self.message = "";
            self.lookup_at = Some(
                now + if force {
                    Duration::ZERO
                } else {
                    Duration::from_millis(350)
                },
            );
        }
    }

    pub fn take_lookup(&mut self, now: Instant) -> Option<(Song, Arc<AtomicBool>)> {
        if self.lookup_at? > now {
            return None;
        }
        self.lookup_at = None;
        let job = Arc::new(AtomicBool::new(false));
        let song = self.song.clone()?;
        self.active = Some(job.clone());
        Some((song, job))
    }

    pub fn finish_lookup(&mut self, job: Arc<AtomicBool>, result: MatchResult) {
        if !self
            .active
            .as_ref()
            .is_some_and(|active| Arc::ptr_eq(active, &job))
        {
            return;
        }
        self.active = None;
        match result {
            Ok((source, lyrics)) => {
                self.timeline = Some(lyrics);
                self.source = source;
                self.message = "";
            }
            Err(reason) => self.message = reason,
        }
    }

    pub fn finish_file(&mut self, generation: u64, result: Result<Option<Timeline>, &'static str>) {
        self.loading_file = false;
        if generation != self.generation {
            self.message = "歌曲已切换，已忽略之前选择的文件";
            return;
        }
        match result {
            Ok(Some(lyrics)) => {
                self.cancel();
                self.timeline = Some(lyrics);
                self.source = "本地 LRC";
                self.message = "";
                if self.preview {
                    self.sampled = Instant::now();
                }
            }
            Ok(None) => self.message = "已取消选择",
            Err(reason) => self.message = reason,
        }
    }

    pub fn status(&self, settings: &Settings) -> String {
        if self.loading_file {
            return "等待选择歌词文件…".into();
        }
        if !self.message.is_empty() {
            return self.message.into();
        }
        if self.preview {
            return format!("独立预览  ·  {}", self.source);
        }
        if self.song.is_none() {
            return if self.timeline.is_some() {
                "本地歌词预览  ·  等待播放"
            } else {
                "等待音乐播放  ·  请在播放器中启用系统媒体控件 (SMTC)"
            }
            .into();
        }
        let mode = if self.playing {
            "正在播放"
        } else {
            "已暂停"
        };
        let content = if settings.info_only {
            "仅显示歌曲信息".to_owned()
        } else if self.lookup_at.is_some() || self.active.is_some() {
            "正在匹配歌词…".to_owned()
        } else if self.timeline.is_some() {
            format!("{}  ·  同步歌词", self.source)
        } else if !settings.online {
            "在线匹配已关闭".to_owned()
        } else if self.song.as_ref().is_some_and(|s| !s.searchable()) {
            "缺少音乐信息，未查询歌词".to_owned()
        } else {
            "歌曲信息".to_owned()
        };
        format!("{mode}  ·  {content}")
    }

    pub fn title(&self) -> &str {
        self.song
            .as_ref()
            .map(|s| s.title.as_str())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                self.timeline
                    .as_ref()
                    .map(|t| t.title.as_str())
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or(if self.preview {
                "预览曲目"
            } else {
                "等待播放"
            })
    }

    pub fn verse(&self, settings: &Settings, position: u64) -> Verse {
        let time = clock(position).into();
        if !settings.info_only {
            if let Some(lyrics) = self.timeline.as_ref() {
                let index = if !self.preview && self.song.is_none() {
                    Some(0)
                } else {
                    lyrics.index(position)
                };
                if let Some(i) = index {
                    let line = &lyrics.lines[i];
                    if !line.text.is_empty() {
                        let next = lyrics.lines.get(i + 1);
                        let translation =
                            !settings.hide_translation && !line.translation.is_empty();
                        let sub = if translation {
                            line.translation.as_str()
                        } else if settings.two_lines {
                            next.map_or("", |l| &l.text)
                        } else {
                            ""
                        };
                        let sweep = line.sweep(position, next.map(|l| l.at));
                        return Verse {
                            main: line.text.as_str().into(),
                            subtitle: sub.into(),
                            two: settings.two_lines || translation,
                            karaoke: settings.karaoke && (self.preview || self.song.is_some()),
                            before: sweep.before.into(),
                            through: sweep.through.into(),
                            progress: sweep.progress,
                            time,
                        };
                    }
                }
            }
        }
        let artist = self.song.as_ref().map_or("", |s| s.artist.as_str());
        let title = self.title();
        let main = if artist.is_empty() || settings.two_lines {
            title.into()
        } else {
            format!("{title}  ·  {artist}").into()
        };
        Verse {
            main,
            subtitle: if settings.two_lines {
                artist.into()
            } else {
                Default::default()
            },
            two: settings.two_lines,
            time,
            ..Default::default()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(name: &str, position_ms: u64, playing: bool) -> Option<PlaybackState> {
        Some(PlaybackState {
            title: name.into(),
            artist: "歌手".into(),
            position_ms,
            playing,
            track: None,
        })
    }

    #[test]
    fn interpolation_is_bounded_and_pause_seek_device_delay_are_absolute() {
        let mut p = Player::new(false);
        let now = Instant::now();
        p.update(sample("A", 1000, true), now);
        assert_eq!(p.position(now + Duration::from_millis(200), 50), 1150);
        assert_eq!(p.position(now + Duration::from_secs(8), 0), 1900);
        p.update(sample("A", 50, false), now);
        assert_eq!(p.position(now + Duration::from_secs(1), 90), 0);
        assert_eq!(p.position(now + Duration::from_secs(1), 20), 30);
    }
    #[test]
    fn manual_file_and_new_song_win_against_late_network_responses() {
        let mut p = Player::new(false);
        let now = Instant::now();
        let mut settings = Settings::default();
        p.update(sample("A", 100, true), now);
        p.schedule(&settings, now, true);
        let (_, job) = p.take_lookup(now).unwrap();
        p.finish_file(
            p.generation,
            Ok(Timeline::parse("[00:00]本地\n[00:00]Local\n[00:01]下一句")),
        );
        p.finish_lookup(job, Ok(("test", Timeline::parse("[00:00]过期").unwrap())));
        assert_eq!(p.verse(&settings, 0).main, "本地");
        assert_eq!(p.verse(&settings, 0).subtitle, "Local");
        settings.hide_translation = true;
        assert!(!p.verse(&settings, 0).two);
        settings.two_lines = true;
        assert_eq!(p.verse(&settings, 0).subtitle, "下一句");
        settings.info_only = true;
        assert_eq!(p.verse(&settings, 0).main, "A");
        assert_eq!(p.verse(&settings, 0).subtitle, "歌手");
        let old = p.generation;
        p.update(sample("B", 500, true), now);
        p.finish_file(old, Ok(Timeline::parse("[00:00]A")));
        assert!(p.timeline.is_none());
        assert_eq!(p.title(), "B");
        p.update(None, now);
        assert_eq!(p.title(), "等待播放");
    }

    #[test]
    fn debounce_and_disabling_online_stop_requests() {
        let now = Instant::now();
        let mut p = Player::new(false);
        let mut settings = Settings::default();
        p.update(sample("A", 0, true), now);
        p.schedule(&settings, now, false);
        assert!(p.take_lookup(now).is_none());
        let (_, job) = p.take_lookup(now + Duration::from_secs(1)).unwrap();
        settings.online = false;
        p.schedule(&settings, now, false);
        assert!(job.load(Ordering::Relaxed));
        p.finish_lookup(job, Err("旧请求"));
        assert!(p.message.is_empty());
        assert!(p.take_lookup(now + Duration::from_secs(1)).is_none());
    }
}
