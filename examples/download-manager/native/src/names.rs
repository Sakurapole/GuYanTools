use percent_encoding::percent_decode_str;
use std::path::Path;
use url::Url;

const MAX_NAME: usize = 200;

fn truncate_name(name: &str, max_bytes: usize) -> &str {
    let mut cut = name.len().min(max_bytes);
    while !name.is_char_boundary(cut) {
        cut -= 1;
    }
    name[..cut].trim_end_matches(['.', ' '])
}

// Keep the result a single portable filename even for names suggested by a server.
pub fn safe_name(value: &str) -> String {
    let mut name: String = value
        .chars()
        .map(|c| {
            if c.is_control()
                || r#"<>:"/\|?*"#.contains(c)
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            {
                '_'
            } else {
                c
            }
        })
        .collect();
    name = name.trim().trim_matches(['.', ' ']).to_owned();
    if name.is_empty() {
        return "download".into();
    }
    let base = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    if matches!(
        base.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        base.strip_prefix(prefix)
            .is_some_and(|s| s.chars().count() == 1 && "0123456789¹²³".contains(s))
    }) {
        name.insert(0, '_');
    }
    if name.len() > MAX_NAME {
        let extension = name
            .rfind('.')
            .filter(|&i| name.len() - i <= 18)
            .map(|i| name[i..].to_string())
            .unwrap_or_default();
        name.truncate(truncate_name(&name, MAX_NAME - extension.len()).len());
        name.push_str(&extension);
    }
    name
}

pub fn from_url(url: &Url) -> String {
    let tail = url
        .path_segments()
        .and_then(|mut it| it.next_back())
        .unwrap_or("");
    if tail.is_empty() {
        safe_name(url.host_str().unwrap_or("download"))
    } else {
        safe_name(&percent_decode_str(tail).decode_utf8_lossy())
    }
}

pub fn from_disposition(value: &str) -> Option<String> {
    let mut plain = None;
    let mut quoted = false;
    let mut escaped = false;
    for field in value
        .split(|c| {
            if escaped {
                escaped = false;
            } else if quoted && c == '\\' {
                escaped = true;
            } else if c == '"' {
                quoted = !quoted;
            }
            c == ';' && !quoted
        })
        .skip(1)
    {
        let Some((key, value)) = field.trim().split_once('=') else {
            continue;
        };
        let value = value.trim().trim_matches('"');
        if key.trim().eq_ignore_ascii_case("filename*") {
            if let Some((charset, rest)) = value.split_once('\'') {
                if charset.eq_ignore_ascii_case("utf-8") {
                    if let Some((_, encoded)) = rest.split_once('\'') {
                        if let Ok(text) = percent_decode_str(encoded).decode_utf8() {
                            if !text.trim().is_empty() {
                                return Some(safe_name(&text));
                            }
                        }
                    }
                }
            }
        } else if key.trim().eq_ignore_ascii_case("filename") && !value.trim().is_empty() {
            plain = Some(safe_name(value));
        }
    }
    plain
}

pub fn numbered(name: &str, index: usize) -> String {
    if index == 0 {
        return name.to_string();
    }
    let path = Path::new(name);
    let suffix = format!(" ({index})");
    let ext = path
        .extension()
        .and_then(|value| value.to_str())
        .filter(|value| value.len() <= 17);
    let extension = ext.map_or_else(String::new, |value| format!(".{value}"));
    let stem = if ext.is_some() {
        path.file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or(name)
    } else {
        name
    };
    let stem = truncate_name(stem, MAX_NAME - suffix.len() - extension.len());
    format!("{stem}{suffix}{extension}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_decoded_paths_devices_and_long_names() {
        assert_eq!(
            from_url(&Url::parse("https://a.com/%E9%9F%B3%2F%E4%B9%90.mp3?k=s").unwrap()),
            "音_乐.mp3"
        );
        assert_eq!(safe_name("..\\..\\x:tmp. "), "_.._x_tmp");
        assert_eq!(safe_name("Lpt1.zip"), "_Lpt1.zip");
        assert_eq!(safe_name("aux .txt"), "_aux .txt");
        assert_eq!(safe_name(".."), "download");
        let long = safe_name(&format!("{}.tar", "中".repeat(256)));
        assert!(long.ends_with(".tar") && long.len() <= 200);
        assert_eq!(safe_name(&numbered(&long, 10)), numbered(&long, 10));
        assert_eq!(numbered("图.tar.gz", 2), "图.tar (2).gz");
    }

    #[test]
    fn disposition_prefers_utf8_even_with_quoted_semicolon() {
        assert_eq!(
            from_disposition(
                "attachment; filename=\"file;1.zip\"; filename*=UTF-8'zh'%E8%B5%84%E6%96%99.zip"
            )
            .unwrap(),
            "资料.zip"
        );
        assert_eq!(
            from_disposition("attachment; filename=\"file;1.zip\"").unwrap(),
            "file;1.zip"
        );
        assert_eq!(from_disposition("inline"), None);
    }
}
