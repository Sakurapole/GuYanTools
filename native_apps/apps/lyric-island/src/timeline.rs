use guyantools_timed_lyrics::{timestamp, Lyrics};

#[derive(Debug, Default)]
pub struct Timeline {
    pub title: String,
    pub lines: Vec<Line>,
}

#[derive(Debug, Default)]
pub struct Line {
    pub at: u64,
    pub text: String,
    pub translation: String,
    end: Option<u64>,
    words: Vec<Word>,
}

#[derive(Debug)]
struct Word {
    at: u64,
    until: Option<u64>,
    // Byte offsets into the displayed UTF-8 string. Slint measures the actual prefixes.
    start: usize,
    end: usize,
}

#[derive(Debug, PartialEq)]
pub struct Sweep<'a> {
    pub before: &'a str,
    pub through: &'a str,
    pub progress: f32,
}

fn fraction(now: u64, start: u64, end: u64) -> f32 {
    (now.saturating_sub(start) as f32 / end.saturating_sub(start).max(1) as f32).min(1.)
}

impl Line {
    pub fn sweep(&self, position: u64, next: Option<u64>) -> Sweep<'_> {
        let end = self
            .end
            .or(next)
            .unwrap_or_else(|| self.at.saturating_add(5000));
        if self.words.is_empty() {
            return Sweep {
                before: "",
                through: &self.text,
                progress: fraction(position, self.at, end),
            };
        }
        let index = self
            .words
            .partition_point(|w| w.at <= position)
            .saturating_sub(1);
        let word = &self.words[index];
        let until = word
            .until
            .or_else(|| self.words.get(index + 1).map(|w| w.at))
            .unwrap_or(end);
        Sweep {
            before: &self.text[..word.start],
            through: &self.text[..word.end],
            progress: fraction(position, word.at, until),
        }
    }

    fn word(&mut self, at: u64, until: Option<u64>, value: &str) {
        let start = self.text.len();
        self.text.push_str(value);
        if !value.is_empty() && self.words.last().is_none_or(|w| w.at <= at) {
            self.words.push(Word {
                at,
                until,
                start,
                end: self.text.len(),
            });
        }
    }

    fn lrc(at: u64, input: &str, offset: i64) -> Self {
        let mut line = Self {
            at,
            ..Default::default()
        };
        let mut time = at;
        let mut pos = 0;
        for (index, _) in input.match_indices('<') {
            let Some((tag, _)) = input[index + 1..].split_once('>') else {
                break;
            };
            let Some(ms) = timestamp(tag) else { continue };
            if index > pos {
                line.word(time, None, &input[pos..index]);
            }
            time = ms.saturating_add_signed(offset.saturating_neg());
            pos = index + tag.len() + 2;
        }
        if pos == 0 {
            line.text.push_str(input);
        } else if pos == input.len() {
            line.end = Some(time);
        } else {
            line.word(time, None, &input[pos..]);
        }
        line
    }

    fn yrc(raw: &str) -> Option<Self> {
        let (range, body) = raw.trim().strip_prefix('[')?.split_once(']')?;
        let (start, len) = range.split_once(',')?;
        let at: u64 = start.parse().ok()?;
        let end = at.checked_add(len.parse().ok()?)?;
        let mut line = Self {
            at,
            end: Some(end),
            ..Default::default()
        };
        let mut previous = None;
        for (index, _) in body.match_indices('(') {
            let Some((tag, _)) = body[index + 1..].split_once(')') else {
                break;
            };
            let mut fields = tag.split(',');
            let (Some(start), Some(duration), Some(_)) = (
                fields.next().and_then(|s| s.parse::<u64>().ok()),
                fields.next().and_then(|s| s.parse::<u64>().ok()),
                fields.next(),
            ) else {
                continue;
            };
            if let Some((time, until, pos)) = previous {
                line.word(time, Some(until), &body[pos..index]);
            }
            previous = Some((start, start.saturating_add(duration), index + tag.len() + 2));
        }
        let (time, until, pos) = previous?;
        line.word(time, Some(until), &body[pos..]);
        (!line.text.trim().is_empty()).then_some(line)
    }
}

impl Timeline {
    pub fn from_lrc(file: Lyrics) -> Result<Self, &'static str> {
        // A short file may contain thousands of timestamps referencing one long line.
        let mut budget = 2 * 1024 * 1024usize;
        let mut lines: Vec<Line> = Vec::new();
        for cue in file.cues {
            budget = budget
                .checked_sub(cue.text.len() + 32)
                .ok_or("歌词行数或内容过多")?;
            if cue.text.len() > 4096 || lines.len() >= 16000 {
                return Err("歌词行数或单行长度超出限制");
            }
            let line = Line::lrc(cue.at, &cue.text, file.offset);
            if let Some(prev) = lines.last_mut().filter(|p| p.at == line.at) {
                if prev.text.is_empty() {
                    *prev = line;
                } else if prev.translation.is_empty() && prev.text != line.text {
                    prev.translation = line.text;
                }
            } else {
                lines.push(line);
            }
        }
        if !lines.iter().any(|l| !l.text.trim().is_empty()) {
            return Err("没有可显示的歌词");
        }
        Ok(Self {
            title: file.title,
            lines,
        })
    }

    pub fn parse(lrc: &str) -> Option<Self> {
        Self::from_lrc(Lyrics::parse(lrc).ok()?).ok()
    }

    pub fn yrc(source: &str) -> Option<Self> {
        let mut lines: Vec<_> = source
            .lines()
            .filter(|s| s.len() <= 8192)
            .filter_map(Line::yrc)
            .collect();
        if lines.is_empty() {
            return None;
        }
        lines.sort_by_key(|l| l.at);
        Some(Self {
            title: String::new(),
            lines,
        })
    }

    pub fn add_translation(&mut self, source: &str) {
        let Ok(extra) = Lyrics::parse(source) else {
            return;
        };
        for cue in extra.cues {
            if cue.text.trim().is_empty() || cue.text.len() > 4096 {
                continue;
            }
            let i = self.lines.partition_point(|line| line.at < cue.at);
            // Providers round translation times differently from word timings.
            let end = (i + 1).min(self.lines.len());
            if let Some(line) = self.lines[i.saturating_sub(1)..end]
                .iter_mut()
                .min_by_key(|l| l.at.abs_diff(cue.at))
                .filter(|l| {
                    l.at.abs_diff(cue.at) <= 250 && l.translation.is_empty() && l.text != *cue.text
                })
            {
                line.translation = cue.text.to_string();
            }
        }
    }

    pub fn index(&self, position: u64) -> Option<usize> {
        let i = self
            .lines
            .partition_point(|line| line.at <= position)
            .checked_sub(1)?;
        let line = &self.lines[i];
        if line
            .end
            .is_some_and(|end| position > end.saturating_add(1200))
        {
            return None;
        }
        Some(i)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lrc_keeps_blanks_bilingual_lines_and_backward_seeks() {
        let song =
            Timeline::parse("[00:02]风\n[00:02]Wind\n[00:04]\n[00:07]晴\n[offset:+100]").unwrap();
        assert_eq!(song.lines.len(), 3);
        assert_eq!(song.index(1899), None);
        assert_eq!(song.index(6900), Some(2));
        assert_eq!(song.index(3900), Some(1));
        assert!(song.lines[1].text.is_empty());
        assert_eq!(song.lines[0].translation, "Wind");
        assert_eq!(song.lines[0].sweep(2900, Some(3900)).progress, 0.5);
    }

    #[test]
    fn enhanced_word_boundaries_preserve_spaces_and_offset() {
        let song = Timeline::parse("[00:01]<00:01>明天 <00:02>🌊<00:03>\n[offset:-40]").unwrap();
        let l = &song.lines[0];
        assert_eq!(l.text, "明天 🌊");
        assert_eq!(
            l.sweep(2540, None),
            Sweep {
                before: "明天 ",
                through: "明天 🌊",
                progress: 0.5
            }
        );
        assert_eq!(
            Timeline::parse("[00:00]A < B").unwrap().lines[0].text,
            "A < B"
        );
    }

    #[test]
    fn yrc_uses_true_word_times_with_pauses_and_nearest_translation() {
        let mut song = Timeline::yrc(
            "metadata\n[1000,3000](1000,500,0)海(2000,1000,0)岸 (live)\n[7000,1200](7000,1200,0)月",
        )
        .unwrap();
        song.add_translation("[00:01.10]Shore\n[00:02.90]extra\n[00:07]Moon");
        song.add_translation("[00:01]Romaji");
        let l = &song.lines[0];
        assert_eq!(l.text, "海岸 (live)");
        assert_eq!(l.translation, "Shore");
        assert_eq!(l.sweep(1750, None).progress, 1.);
        assert_eq!(l.sweep(2500, None).before, "海");
        assert_eq!(l.sweep(2500, None).progress, 0.5);
        assert_eq!(song.index(6500), None);
        assert_eq!(song.lines[1].translation, "Moon");
    }
}
