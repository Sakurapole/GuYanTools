use crate::{lyrics::Lyrics, LyricsWindow};
use guyantools_app_sdk::PlaybackState;

pub type LoadResult = Result<Option<Lyrics>, &'static str>;

#[derive(Default, PartialEq)]
enum Load {
    #[default]
    Idle,
    Reading,
    TrackChanged,
}

#[derive(Default)]
pub struct Session {
    playback: Option<PlaybackState>,
    lyrics: Option<Lyrics>,
    manual_line: usize,
    error: Option<&'static str>,
    changed_track: bool,
    load: Load,
}

impl Session {
    pub fn begin(&mut self) -> bool {
        if self.load != Load::Idle {
            return false;
        }
        self.load = Load::Reading;
        true
    }

    fn clear_track(&mut self) {
        if self.load == Load::Reading {
            self.load = Load::TrackChanged;
        }
        self.lyrics = None;
        self.error = None;
    }

    pub fn playback(&mut self, state: PlaybackState) {
        if self.playback.as_ref().is_some_and(|old| {
            (old.title.as_str(), old.artist.as_str())
                != (state.title.as_str(), state.artist.as_str())
        }) {
            self.changed_track |= self.lyrics.is_some() || self.load == Load::Reading;
            self.clear_track();
        }
        self.playback = Some(state);
    }

    pub fn unavailable(&mut self) {
        if self.playback.take().is_some() {
            self.clear_track();
            self.changed_track = false;
        }
    }

    pub fn finish(&mut self, result: LoadResult) {
        // A file picker can outlive the song it was opened for.
        if std::mem::take(&mut self.load) == Load::TrackChanged {
            return;
        }
        match result {
            Ok(Some(file)) => {
                self.lyrics = Some(file);
                self.manual_line = 0;
                self.changed_track = false;
                self.error = None;
            }
            Ok(None) => (),
            Err(message) => self.error = Some(message),
        }
    }

    pub fn step(&mut self, delta: i32) {
        if let (None, Some(file)) = (&self.playback, &self.lyrics) {
            self.manual_line = self
                .manual_line
                .saturating_add_signed(delta as isize)
                .min(file.cues.len() - 1);
        }
    }

    pub fn render(&self, ui: &LyricsWindow, preview: bool) {
        ui.set_busy(self.load != Load::Idle);
        ui.set_error(self.error.unwrap_or_default().into());
        let file = self.lyrics.as_ref();
        let browsing = self.playback.is_none() && file.is_some();
        ui.set_loaded(file.is_some());
        ui.set_browsing(browsing);
        ui.set_can_prev(browsing && self.manual_line > 0);
        ui.set_can_next(browsing && file.is_some_and(|f| self.manual_line + 1 < f.cues.len()));
        ui.set_playing(self.playback.as_ref().is_some_and(|p| p.playing));
        let mut title = file
            .map(|l| l.title.as_str())
            .filter(|t| !t.is_empty())
            .unwrap_or("桌面歌词")
            .to_owned();
        let status = if let Some(p) = &self.playback {
            if !p.title.is_empty() {
                title.clone_from(&p.title);
            }
            if !p.artist.is_empty() {
                title.push_str("  ·  ");
                title.push_str(&p.artist);
            }
            let seconds = p.position_ms / 1000;
            format!(
                "{}   {:02}:{:02}",
                if p.playing { "播放中" } else { "已暂停" },
                seconds / 60,
                seconds % 60
            )
        } else {
            let mode = if preview {
                "独立预览"
            } else {
                "等待播放"
            };
            match file {
                Some(f) => format!("{mode}   {} / {}", self.manual_line + 1, f.cues.len()),
                None => mode.to_owned(),
            }
        };
        ui.set_track(title.into());
        ui.set_status(status.into());
        let Some(file) = file else {
            ui.set_current(
                if self.changed_track {
                    "歌曲已切换，请载入新歌词"
                } else {
                    "载入歌词，跟随音乐逐行显示"
                }
                .into(),
            );
            ui.set_following(
                if preview {
                    "Ctrl + O 打开 LRC 文件，使用左右方向键浏览"
                } else {
                    "Ctrl + O 选择 LRC 文件  ·  拖动窗口调整位置"
                }
                .into(),
            );
            return;
        };
        let index = match &self.playback {
            Some(p) => file.at(p.position_ms),
            None => Some(self.manual_line),
        };
        let current = index.map(|i| file.cues[i].text.as_ref()).unwrap_or("");
        ui.set_current(
            if current.is_empty() {
                "···"
            } else {
                current
            }
            .into(),
        );
        let next = file.cues.get(index.map_or(0, |i| i + 1));
        ui.set_following(next.map_or("", |cue| cue.text.as_ref()).into());
    }
}
