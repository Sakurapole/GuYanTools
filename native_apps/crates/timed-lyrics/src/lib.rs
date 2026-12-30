//! Bounded UTF-8 LRC reader shared by the native lyric displays.
use std::{fs::File, io::Read, path::Path, sync::Arc};

const MAX_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug)]
pub struct Cue {
    pub at: u64,
    pub text: Arc<str>,
}

#[derive(Debug)]
pub struct Lyrics {
    pub title: String,
    /// Positive offsets advance timestamps, including enhanced word markers.
    pub offset: i64,
    pub cues: Vec<Cue>,
}

pub fn timestamp(tag: &str) -> Option<u64> {
    let (minutes, rest) = tag.split_once(':')?;
    let (seconds, fraction) = match rest.split_once(['.', ':']) {
        Some((s, f)) if (1..=3).contains(&f.len()) && f.bytes().all(|b| b.is_ascii_digit()) => {
            (s, f.parse::<u64>().ok()? * 10u64.pow(3 - f.len() as u32))
        }
        Some(_) => return None,
        None => (rest, 0),
    };
    if seconds.len() != 2
        || !seconds
            .bytes()
            .chain(minutes.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let seconds = seconds.parse::<u64>().ok()?;
    if seconds >= 60 {
        return None;
    }
    minutes
        .parse::<u64>()
        .ok()?
        .checked_mul(60_000)?
        .checked_add(seconds * 1000 + fraction)
}

impl Lyrics {
    pub fn read(path: &Path) -> Result<Self, &'static str> {
        let file = File::open(path).map_err(|_| "无法打开文件，请检查文件位置和权限")?;
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "无法读取歌词文件")?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("歌词文件不能超过 2 MB");
        }
        let source =
            std::str::from_utf8(&bytes).map_err(|_| "请将歌词转为 UTF-8 编码后重新载入")?;
        let mut lyrics = Self::parse(source)?;
        if lyrics.title.is_empty() {
            lyrics.title = path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
        }
        Ok(lyrics)
    }

    pub fn parse(source: &str) -> Result<Self, &'static str> {
        let mut title = String::new();
        let mut offset = 0i64;
        let mut cues = Vec::new();
        for line in source.trim_start_matches('\u{feff}').lines() {
            let mut rest = line.trim();
            let mut times = Vec::new();
            while let Some((tag, after)) = rest.strip_prefix('[').and_then(|s| s.split_once(']')) {
                if let Some(ms) = timestamp(tag) {
                    times.push(ms);
                } else if !times.is_empty() {
                    break; // A bracket inside a lyric is part of the text.
                } else if let Some((key, value)) = tag.split_once(':') {
                    if key.eq_ignore_ascii_case("ti") {
                        title = value.trim().to_owned();
                    }
                    if key.eq_ignore_ascii_case("offset") {
                        offset = value.trim().parse().unwrap_or(offset);
                    }
                }
                rest = after.trim_start();
            }
            if !times.is_empty() {
                let text: Arc<str> = rest.into();
                cues.extend(times.into_iter().map(|at| Cue {
                    at,
                    text: text.clone(),
                }));
            }
        }
        if !cues.iter().any(|cue| !cue.text.is_empty()) {
            return Err("没有找到带时间标签的歌词，请选择有效的 LRC 文件");
        }
        cues.sort_by_key(|cue| cue.at);
        // A positive LRC offset brings the entire timeline forward, even if the tag comes last.
        for cue in &mut cues {
            cue.at = cue.at.saturating_add_signed(offset.saturating_neg());
        }
        Ok(Self {
            title,
            offset,
            cues,
        })
    }

    pub fn at(&self, position_ms: u64) -> Option<usize> {
        self.cues
            .partition_point(|cue| cue.at <= position_ms)
            .checked_sub(1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handles_bom_crlf_repeated_tags_and_fraction_precision() {
        let lrc = Lyrics::parse(
            "\u{feff}[ti: 晚风 ]\r\n[01:02.123][00:02.1] 风\r\n[00:04.01]月\n[00:10]星",
        )
        .unwrap();
        assert_eq!(lrc.title, "晚风");
        assert_eq!(
            lrc.cues.iter().map(|c| c.at).collect::<Vec<_>>(),
            [2100, 4010, 10000, 62123]
        );
        assert_eq!(lrc.at(2099), None);
        assert_eq!(lrc.at(2100), Some(0));
        assert_eq!(lrc.at(4010), Some(1));
        assert_eq!(lrc.at(u64::MAX), Some(3));
        assert_eq!(&*lrc.cues[3].text, "风");
    }

    #[test]
    fn offset_applies_globally_and_blanks_clear_the_previous_line() {
        let lrc = Lyrics::parse("[00:00.10]intro\n[00:02:20]\n[00:05]end\n[offset:+200]").unwrap();
        assert_eq!(lrc.at(0), Some(0));
        assert_eq!(lrc.at(1999), Some(0));
        assert!(lrc.cues[lrc.at(2000).unwrap()].text.is_empty());
        let delayed = Lyrics::parse("[offset:-400]\n[00:00]a\n[00:00]b").unwrap();
        assert_eq!(delayed.at(399), None);
        assert_eq!(delayed.at(400), Some(1));
    }

    #[test]
    fn rejects_metadata_only_overflow_and_bad_timestamps() {
        for text in [
            "[ar:Artist]",
            "[00:00]  ",
            "[99:60]bad",
            "[00:00.0000]bad",
            "[18446744073709551615:10]overflow",
        ] {
            assert!(Lyrics::parse(text).is_err());
        }
        let lrc = Lyrics::parse("bad\n[00:00][合唱] line").unwrap();
        assert_eq!(&*lrc.cues[0].text, "[合唱] line");
    }
}
