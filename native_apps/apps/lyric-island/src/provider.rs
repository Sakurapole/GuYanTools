//! Provider-specific fields and matching rules never enter the host.
use crate::timeline::Timeline;
use guyantools_app_sdk::{GuyanApp, NetworkRequest, PlaybackState, ResponseType};
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Song {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub app: String,
    pub duration: u64,
    pub kind: String,
}

impl From<&PlaybackState> for Song {
    fn from(p: &PlaybackState) -> Self {
        let t = p.track.as_ref();
        Self {
            title: p.title.trim().into(),
            artist: p.artist.trim().into(),
            album: t.map(|v| v.album.trim().to_owned()).unwrap_or_default(),
            app: t.map(|v| v.source_app_id.clone()).unwrap_or_default(),
            duration: t.map_or(0, |v| v.duration_ms),
            kind: t.map(|v| v.media_type.clone()).unwrap_or_default(),
        }
    }
}

impl Song {
    pub fn same_track(&self, other: &Self) -> bool {
        self.title == other.title
            && self.artist == other.artist
            && self.app == other.app
            && self.album == other.album
    }

    pub fn player(&self) -> &str {
        match self.app.to_ascii_lowercase() {
            s if s.contains("cloudmusic") || s.contains("neteasemusic") => "网易云音乐",
            s if s.contains("qqmusic") => "QQ 音乐",
            _ => self.app.strip_suffix(".exe").unwrap_or(&self.app),
        }
    }

    pub fn searchable(&self) -> bool {
        !self.title.is_empty()
            && !self.artist.is_empty()
            && self.kind != "Video"
            && self.title.len() <= 512
            && self.artist.len() <= 512
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Provider {
    Netease,
    Qq,
    Lrclib,
}

impl Provider {
    fn name(self) -> &'static str {
        match self {
            Self::Netease => "网易云音乐",
            Self::Qq => "QQ 音乐",
            Self::Lrclib => "LRCLIB",
        }
    }

    fn order(song: &Song) -> [Self; 3] {
        if song.player() == "QQ 音乐" {
            [Self::Qq, Self::Netease, Self::Lrclib]
        } else {
            [Self::Netease, Self::Qq, Self::Lrclib]
        }
    }

    fn search(self, song: &Song) -> String {
        let title = utf8_percent_encode(&song.title, NON_ALPHANUMERIC);
        let artist = utf8_percent_encode(&song.artist, NON_ALPHANUMERIC);
        match self {
            Self::Netease => format!("https://music.163.com/api/search/get?s={title}%20{artist}&type=1&offset=0&limit=8"),
            Self::Qq => format!("https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w={title}%20{artist}&format=json&p=1&n=8"),
            Self::Lrclib => format!("https://lrclib.net/api/search?track_name={title}&artist_name={artist}"),
        }
    }

    fn request(self, url: String) -> NetworkRequest {
        let mut req = NetworkRequest {
            url,
            response_type: Some(ResponseType::Json),
            timeout_ms: Some(4500),
            max_bytes: Some(640 * 1024),
            follow_redirects: Some(false),
            ..Default::default()
        };
        req.headers.insert(
            "User-Agent".into(),
            "GuYanTools/0.1.0 (https://github.com/Sakurapole/GuYanTools)".into(),
        );
        if self == Self::Qq {
            req.headers
                .insert("Referer".into(), "https://y.qq.com/".into());
        }
        req
    }

    fn candidates<'a>(self, result: &'a Value, song: &Song) -> Vec<&'a Value> {
        let list = match self {
            Self::Netease => &result["result"]["songs"],
            Self::Qq => &result["data"]["song"]["list"],
            Self::Lrclib => result,
        };
        let mut matches: Vec<_> = list
            .as_array()
            .into_iter()
            .flatten()
            .take(30)
            .filter_map(|item| self.score(item, song).map(|score| (score, item)))
            .collect();
        matches.sort_by_key(|m| m.0);
        matches.into_iter().map(|(_, entry)| entry).collect()
    }

    fn score(self, entry: &Value, song: &Song) -> Option<(bool, u64)> {
        let (name, artists, album, ms) = match self {
            Self::Netease => (
                &entry["name"],
                names(&entry["artists"]),
                &entry["album"]["name"],
                entry["duration"].as_u64().unwrap_or(0),
            ),
            Self::Qq => (
                &entry["songname"],
                names(&entry["singer"]),
                &entry["albumname"],
                entry["interval"].as_u64().unwrap_or(0).saturating_mul(1000),
            ),
            Self::Lrclib => (
                &entry["trackName"],
                entry["artistName"].as_str()?.into(),
                &entry["albumName"],
                (entry["duration"].as_f64()? * 1000.) as u64,
            ),
        };
        let title = normalized(name.as_str()?);
        if title.is_empty()
            || title != normalized(&song.title)
            || !artists_match(&song.artist, &artists)
        {
            return None;
        }
        let diff = if song.duration > 0 && ms > 0 {
            let d = song.duration.abs_diff(ms);
            if d > 4500 {
                return None;
            }
            d
        } else {
            5000
        };
        let album_matches = !song.album.is_empty()
            && album
                .as_str()
                .is_some_and(|a| normalized(a) == normalized(&song.album));
        Some((!album_matches, diff))
    }

    fn lyric_url(self, item: &Value) -> Option<String> {
        match self {
            Self::Netease => Some(format!(
                "https://music.163.com/api/song/lyric?id={}&lv=-1&tv=-1&rv=-1&yv=-1",
                item["id"].as_u64()?
            )),
            Self::Qq => {
                let id = item["songmid"].as_str()?;
                if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric())
                {
                    return None;
                }
                Some(format!("https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid={id}&format=json&nobase64=1&g_tk=5381&platform=yqq.json&inCharset=utf8&outCharset=utf-8"))
            }
            Self::Lrclib => None,
        }
    }

    fn parse(self, body: &Value) -> Option<Timeline> {
        match self {
            Self::Netease => {
                let text = |key: &str| body[key]["lyric"].as_str().unwrap_or_default();
                let mut song =
                    Timeline::yrc(text("yrc")).or_else(|| Timeline::parse(text("lrc")))?;
                for key in ["ytlrc", "tlyric", "romalrc"] {
                    song.add_translation(text(key));
                }
                Some(song)
            }
            Self::Qq => {
                let mut song = Timeline::parse(&entities(body["lyric"].as_str()?))?;
                if let Some(t) = body["trans"].as_str() {
                    song.add_translation(&entities(t));
                }
                Some(song)
            }
            Self::Lrclib => Timeline::parse(body["syncedLyrics"].as_str()?),
        }
    }
}

fn names(value: &Value) -> String {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| s["name"].as_str())
        .collect::<Vec<_>>()
        .join("/")
}

fn entities(value: &str) -> String {
    value
        .replace("&#10;", "\n")
        .replace("&#13;", "\r")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn normalized(input: &str) -> String {
    input
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn artists_match(a: &str, b: &str) -> bool {
    fn split(s: &str) -> Vec<String> {
        s.split(['/', '、', '&', ',', '，', ';', '；'])
            .map(normalized)
            .filter(|v| !v.is_empty())
            .collect()
    }
    let parts = split(b);
    split(a).iter().any(|part| parts.contains(part))
}

pub type MatchResult = Result<(&'static str, Timeline), &'static str>;

pub fn lookup(app: &GuyanApp, song: &Song, cancelled: &AtomicBool) -> MatchResult {
    lookup_with(song, cancelled, |request| {
        app.network_fetch(&request)
            .ok()
            .filter(|r| r.status == 200)
            .map(|r| r.body)
    })
}

fn lookup_with(
    song: &Song,
    cancelled: &AtomicBool,
    mut fetch: impl FnMut(NetworkRequest) -> Option<Value>,
) -> MatchResult {
    if !song.searchable() {
        return Err("需要音乐会话提供歌名和艺人");
    }
    let mut reachable = false;
    for provider in Provider::order(song) {
        if cancelled.load(Ordering::Relaxed) {
            break;
        }
        let Some(data) = fetch(provider.request(provider.search(song))) else {
            continue;
        };
        reachable = true;
        for item in provider.candidates(&data, song).into_iter().take(2) {
            if cancelled.load(Ordering::Relaxed) {
                return Err("已取消匹配");
            }
            let result = if provider == Provider::Lrclib {
                provider.parse(item)
            } else {
                provider
                    .lyric_url(item)
                    .and_then(|url| fetch(provider.request(url)))
                    .and_then(|record| provider.parse(&record))
            };
            if let Some(timeline) = result {
                return Ok((provider.name(), timeline));
            }
        }
    }
    Err(if reachable {
        "未匹配到同步歌词，可重试或载入 LRC"
    } else {
        "歌词服务不可用，请检查网络或插件权限"
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn song() -> Song {
        Song {
            title: "雨 & 风".into(),
            artist: "A / B".into(),
            app: "QQMusic.exe".into(),
            duration: 201000,
            ..Default::default()
        }
    }

    #[test]
    fn selects_by_player_artist_version_and_duration_and_encodes_url() {
        let mut requests = Vec::new();
        let result = lookup_with(&song(), &AtomicBool::new(false), |req| {
            requests.push(req.url.clone());
            Some(if requests.len() == 1 {
                json!({"data":{"song":{"list":[
                    {"songname":"雨 & 风 (Live)","singer":[{"name":"B"}],"interval":202,"songmid":"live"},
                    {"songname":"雨 & 风","singer":[{"name":"someone"}],"interval":201,"songmid":"bad"},
                    {"songname":"雨 & 风","singer":[{"name":"A"}],"interval":155,"songmid":"short"},
                    {"songname":"雨 & 风","singer":[{"name":"B"}],"interval":202,"songmid":"correct"}
                ]}}})
            } else { json!({"lyric":"[00:00]a &amp; b","trans":"[00:00]译"}) })
        }).unwrap();
        assert_eq!(result.0, "QQ 音乐");
        assert_eq!(result.1.lines[0].text, "a & b");
        assert_eq!(result.1.lines[0].translation, "译");
        assert!(requests[0].contains("%26"));
        assert!(requests[1].contains("songmid=correct&"));
    }

    #[test]
    fn handles_missing_word_lyrics_and_provider_fallback() {
        let mut target = song();
        target.app = "cloudmusic.exe".into();
        let mut count = 0;
        let (_, timeline) = lookup_with(&target, &AtomicBool::new(false), |req| {
            count += 1;
            if req.url.contains("music.163.com/api/search") {
                return Some(json!({"result":{"songs":[{"name":"雨 & 风","artists":[{"name":"A"}],"id":42}]}}))
            }
            assert!(req.url.contains("lyric?id=42&"));
            Some(json!({"lrc":{"lyric":"[00:00]雨"},"romalrc":{"lyric":"[00:00]yǔ"}}))
        }).unwrap();
        assert_eq!(count, 2);
        assert_eq!(timeline.lines[0].translation, "yǔ");
        let (source, _) = lookup_with(&target,&AtomicBool::new(false),|req| {
            req.url.starts_with("https://lrclib.net/").then(|| json!([{"trackName":"雨 & 风","artistName":"A", "duration":201,"syncedLyrics":"[00:00]风"}]))
        }).unwrap();
        assert_eq!(source, "LRCLIB");
    }

    #[test]
    fn cancellation_prevents_follow_on_queries_and_videos_never_search() {
        let cancel = AtomicBool::new(false);
        let mut calls = 0;
        assert!(lookup_with(&song(), &cancel, |_| {
            calls += 1;
            cancel.store(true, Ordering::Relaxed);
            None
        })
        .is_err());
        assert_eq!(calls, 1);
        let video = Song {
            kind: "Video".into(),
            ..song()
        };
        assert!(lookup_with(&video, &AtomicBool::new(false), |_| panic!()).is_err());
    }
}
