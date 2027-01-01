//! Recover visual rows before building clipboard text. Windows supplies words in
//! reading blocks, while the neural detector may return a separate box per cell.
use guyantools_native_screenshot_contract::{OcrLine, OcrWord, Rect};

pub(crate) fn han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{20000}'..='\u{323af}')
}

pub(crate) fn union(a: Rect, b: Rect) -> Rect {
    let x = a.x.min(b.x);
    let y = a.y.min(b.y);
    Rect {
        x,
        y,
        width: (a.x + a.width).max(b.x + b.width) - x,
        height: (a.y + a.height).max(b.y + b.height) - y,
    }
}

pub(crate) fn same_row(a: Rect, b: Rect) -> bool {
    let overlap = (a.y + a.height).min(b.y + b.height) - a.y.max(b.y);
    overlap >= a.height.min(b.height) * 0.5
        && ((a.y + a.height * 0.5) - (b.y + b.height * 0.5)).abs() <= a.height.max(b.height) * 0.55
}

// Chinese text inside a string can cause the recognizer to switch the
// surrounding code punctuation to full width. Restrict repairs to key/value
// separators and trailing delimiters, leaving the literal itself untouched.
pub(crate) fn code_delimiters(text: &str) -> String {
    let Some((key, rest)) = text.split_once([':', '：']) else {
        return text.to_owned();
    };
    let name = key.trim().trim_matches(['"', '\'']);
    if name.is_empty()
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
    {
        return text.to_owned();
    }
    let value = rest.trim();
    if !value.starts_with(['"', '\'']) {
        return text.to_owned();
    }
    let mut result = format!("{key}:{}", rest.trim_end());
    if value.ends_with("\"，") || value.ends_with("'，") {
        result.pop();
        result.push(',');
    }
    result.push_str(&rest[rest.trim_end().len()..]);
    result
}

fn median(mut values: Vec<f64>) -> Option<f64> {
    values.sort_by(f64::total_cmp);
    values.get(values.len().saturating_sub(1) / 2).copied()
}

fn gap(a: &OcrWord, b: &OcrWord, h: f64) -> &'static str {
    let dx = b.rect.x - a.rect.x - a.rect.width;
    if dx > h * 1.45 {
        return "\t";
    }
    let (Some(l), Some(r)) = (a.text.chars().last(), b.text.chars().next()) else {
        return "";
    };
    // The blank half of a full-width punctuation mark is part of the glyph.
    if "，。；：？！、（《「『【“([{".contains(l)
        || "，。；：？！、）》」』】”.,;:!?)]}".contains(r)
    {
        return "";
    }
    if dx >= h * 0.23 || (l.is_ascii_alphanumeric() && r.is_ascii_alphanumeric() && dx >= h * 0.14)
    {
        " "
    } else {
        ""
    }
}

// Windows may emit the enclosure radical (U+56D7) for 口. Restrict this
// correction to a joined Chinese word. Standalone boxes and radicals survive.
fn contextual_text(s: String) -> String {
    if !s.contains(['囗', '“']) {
        return s;
    }
    let mut chars = s.chars().peekable();
    let mut result = String::with_capacity(s.len());
    let mut previous = None;
    let mut quoted = false;
    while let Some(ch) = chars.next() {
        let neighbor = |c| han(c) && c != '囗';
        let joined = previous.is_some_and(neighbor) || chars.peek().copied().is_some_and(neighbor);
        let mapped = match ch {
            '囗' if joined => '口',
            '“' if quoted
                && previous.is_some_and(|p| han(p) || "。！？".contains(p))
                && chars.peek().is_none_or(|c| "。，；！？".contains(*c)) =>
            {
                '”'
            }
            _ => ch,
        };
        if matches!(mapped, '“' | '”') {
            quoted = mapped == '“'
        }
        result.push(mapped);
        previous = Some(ch);
    }
    result
}

fn cell_starts(line: &OcrLine) -> Vec<f64> {
    let mut out = vec![line.words[0].rect.x];
    for pair in line.words.windows(2) {
        if gap(&pair[0], &pair[1], line.rect.height) == "\t" {
            out.push(pair[1].rect.x)
        }
    }
    out
}

// Missing cells carry information too. Only add an empty column if all visible
// entries align with distinct columns of a neighboring, more complete row.
fn align_tables(lines: &mut [OcrLine], height: f64) {
    for rows in lines.split_mut(|l| !l.text.contains('\t')) {
        if rows.len() < 2 {
            continue;
        }
        let Some(guide) = rows.iter().map(cell_starts).max_by_key(Vec::len) else {
            continue;
        };
        if guide.len() > 64 {
            continue;
        }
        for row in rows {
            let starts = cell_starts(row);
            if starts.len() >= guide.len() {
                continue;
            }
            let mut cells = vec![""; guide.len()];
            let mut indices = guide.iter().enumerate();
            let aligned = starts.iter().zip(row.text.split('\t')).all(|(x, text)| {
                if let Some((i, _)) =
                    indices.find(|(_, anchor)| (*x - **anchor).abs() <= height * 0.8)
                {
                    cells[i] = text;
                    true
                } else {
                    false
                }
            });
            if aligned {
                row.text = cells.join("\t")
            }
        }
    }
}

fn line(mut words: Vec<OcrWord>, rect: Rect) -> OcrLine {
    words.sort_by(|l, r| l.rect.x.total_cmp(&r.rect.x));
    let mut text = String::new();
    for (i, word) in words.iter().enumerate() {
        if i > 0 {
            text.push_str(gap(&words[i - 1], word, rect.height))
        }
        text.push_str(&word.text);
    }
    let confidence = words.iter().map(|w| w.confidence).sum::<f32>() / words.len() as f32;
    OcrLine {
        text: contextual_text(text),
        rect,
        words,
        confidence,
    }
}

pub(crate) fn compose(mut words: Vec<OcrWord>) -> (Vec<OcrLine>, String) {
    words.retain(|w| !w.text.is_empty() && w.rect.is_valid());
    words.sort_by(|a, b| {
        a.rect
            .y
            .total_cmp(&b.rect.y)
            .then(a.rect.x.total_cmp(&b.rect.x))
    });
    let mut rows: Vec<(Rect, Vec<OcrWord>)> = Vec::new();
    for word in words {
        if let Some((r, cells)) = rows.last_mut().filter(|(r, _)| same_row(*r, word.rect)) {
            *r = union(*r, word.rect);
            cells.push(word)
        } else {
            rows.push((word.rect, vec![word]));
        }
    }
    let mut lines: Vec<_> = rows.into_iter().map(|(r, words)| line(words, r)).collect();
    let Some(h) = median(lines.iter().map(|l| l.rect.height).collect()) else {
        return (lines, String::new());
    };
    align_tables(&mut lines, h);
    let left = lines.iter().map(|l| l.rect.x).fold(f64::INFINITY, f64::min);
    // Estimate the character cell from long code lines rather than using the
    // width of individual glyphs (notably braces on lines of their own).
    let code_pitch = median(
        lines
            .iter()
            .filter_map(|l| {
                if l.text.len() < 8
                    || !l.text.is_ascii()
                    || l.text.contains('\t')
                    || !l
                        .text
                        .contains(['{', '}', '[', ']', '(', ')', '=', ';', ':', '\\', '/', '_'])
                {
                    return None;
                }
                let pitch = (l.rect.width + 2.) / l.text.len() as f64;
                (pitch >= h * 0.35 && pitch <= h * 0.96).then_some(pitch)
            })
            .collect(),
    );
    let center = |r: Rect| r.y + r.height * 0.5;
    let distances: Vec<_> = lines
        .windows(2)
        .map(|p| center(p[1].rect) - center(p[0].rect))
        .collect();
    let pitch = median(
        distances
            .iter()
            .copied()
            .filter(|&d| d >= h * 0.95 && d <= h * 2.35)
            .collect(),
    )
    .or_else(|| {
        if distances.len() > 1 {
            median(distances)
        } else {
            None
        }
    })
    .unwrap_or(h * 1.65);
    let mut text = String::new();
    let mut previous = None;
    for l in &mut lines {
        if let Some(prior) = previous {
            let distance = (center(l.rect) - center(prior)) / pitch;
            let count = if distance >= 1.65 && prior.height.max(l.rect.height) < h * 1.6 {
                (distance.round() as usize).clamp(1, 4)
            } else {
                1
            };
            text.push_str(&"\n".repeat(count));
        }
        // The left half of an opening ideographic bracket can be blank.
        let bearing = if l.text.starts_with(['《', '「', '『', '【', '（', '“']) {
            0.5 * h
        } else {
            0.
        };
        let dx = l.rect.x - left - bearing;
        let space = code_pitch.unwrap_or(h * 0.30).max(1.);
        if dx >= space * 0.8 && dx > h * 0.28 && dx <= space * 32. && !l.text.contains('\t') {
            l.text
                .insert_str(0, &" ".repeat((dx / space).round() as usize));
        }
        text.push_str(&l.text);
        previous = Some(l.rect);
    }
    (lines, text)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn word(text: &str, x: f64, y: f64, width: f64) -> OcrWord {
        OcrWord {
            text: text.into(),
            rect: Rect {
                x,
                y,
                width,
                height: 20.,
            },
            confidence: 0.95,
        }
    }
    #[test]
    fn assembles_words_and_punctuation_without_inventing_spaces_between_han() {
        let (_, text) = compose(vec![
            word("窗", 10., 10., 18.),
            word("囗", 30., 10., 17.),
            word("，", 50., 15., 5.),
            word("接", 70., 10., 20.),
            word("口", 90., 10., 19.),
            word("API", 116., 10., 30.),
            word("V2", 151., 9., 23.),
            word("。", 178., 13., 6.),
        ]);
        assert_eq!(text, "窗口，接口 API V2。");
        assert_eq!(contextual_text("囗 □ 口 ☑ ☒".into()), "囗 □ 口 ☑ ☒");
    }
    #[test]
    fn code_repairs_do_not_rewrite_punctuation_inside_strings() {
        assert_eq!(
            code_delimiters("label： \"端口：8080，已连接\"， "),
            "label: \"端口：8080，已连接\", "
        );
        assert_eq!(code_delimiters("// 备注：稍后重试"), "// 备注：稍后重试");
        assert_eq!(code_delimiters("state: true"), "state: true");
    }
    #[test]
    fn restores_indents_and_blank_lines_without_making_fake_rectangles() {
        let (lines, text) = compose(vec![
            word("def test():", 5., 0., 108.),
            word("return 1", 45., 30., 78.),
            word("test()", 5., 90., 58.),
        ]);
        assert_eq!(text, "def test():\n    return 1\n\ntest()");
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[1].rect.x, 45.);
    }
    #[test]
    fn groups_cells_left_to_right_despite_different_top_edges() {
        let (lines, text) = compose(vec![
            word("22", 177., 41., 18.),
            word("数量", 175., 6., 42.),
            word("价格", 10., 9., 42.),
            word("售价", 10., 38., 42.),
        ]);
        assert_eq!(text, "价格\t数量\n售价\t22");
        assert_eq!(lines[0].words.len(), 2);
        assert_eq!(lines[0].rect.width, 207.);
        assert_eq!(compose(vec![]).1, "");
    }
    #[test]
    fn missing_cells_keep_their_column() {
        let (_, text) = compose(vec![
            word("A", 5., 5., 20.),
            word("B", 115., 5., 20.),
            word("C", 225., 5., 20.),
            word("1", 6., 35., 20.),
            word("3", 224., 35., 20.),
            word("x", 7., 65., 20.),
            word("y", 160., 65., 20.),
        ]);
        assert_eq!(text, "A\tB\tC\n1\t\t3\nx\ty");
    }
}
