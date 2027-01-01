//! Align tab-separated OCR rows in one selectable text run. Only the preview
//! contains padding. Every copy is a slice of the original UTF-8 text.
use slint::SharedString;
use std::ops::Range;

#[derive(Default)]
pub(super) struct TabStops(Vec<Range<usize>>);

const MAX_TABS: usize = 1600;
const MAX_PADDING_BYTES: usize = 64 * 1024;
const IDEOGRAPHIC_SPACE: char = '\u{3000}';

impl TabStops {
    fn source_offset(&self, offset: usize) -> usize {
        let mut extra = 0;
        for span in &self.0 {
            if offset <= span.start {
                break;
            }
            if offset < span.end {
                // A tab is one character. Snap a hit in its gap to the nearer edge.
                return span.start - extra + usize::from(offset - span.start >= span.end - offset);
            }
            extra += span.len() - 1;
        }
        offset - extra
    }

    pub(super) fn selection<'a>(
        &self,
        source: &'a str,
        anchor: i32,
        cursor: i32,
    ) -> Option<&'a str> {
        let start = self.source_offset(usize::try_from(anchor.min(cursor)).ok()?);
        let end = self.source_offset(usize::try_from(anchor.max(cursor)).ok()?);
        source.get(start..end).filter(|text| !text.is_empty())
    }
}

// Consolas and its CJK fallback have different advances. Try a bounded
// number of wide spaces and fill the rest of the gap with regular spaces.
fn padding(gap: f32, space: f32, wide: f32) -> (usize, usize, f32) {
    let regular = (gap / space).round().max(1.) as usize;
    let mut best = (regular, 0, gap - regular as f32 * space);
    for full in 1..=(gap / wide).min(6.) as usize {
        let rest = gap - full as f32 * wide;
        let normal = (rest / space).round() as usize;
        let error = rest - normal as f32 * space;
        if error.abs() < best.2.abs() {
            best = (normal, full, error);
        }
    }
    best
}

pub(super) fn preview(text: &str, measure: impl Fn(&str) -> f32) -> (SharedString, TabStops) {
    // Keep the plain-text path cheap and bound the amount of layout work for
    // very large or sparse tables. The input can also display unexpanded tabs.
    if !text.contains('\t') || text.matches('\t').count() > MAX_TABS {
        return (text.into(), TabStops::default());
    }
    // Slint rounds preferred widths up. Measure a run between markers so
    // trailing whitespace and fractional advances survive the measurement.
    let markers = measure("||");
    let advance = |c: char| {
        let run = c.to_string().repeat(32);
        ((measure(&format!("|{run}|")) - markers) / 32.).max(1.)
    };
    let space = advance(' ');
    let wide = advance(IDEOGRAPHIC_SPACE);
    let column_gap = (2. * wide).max(24.);
    let mut display = String::with_capacity(text.len());
    let mut tabs = TabStops::default();
    let mut padding_bytes = 0;
    let lines: Vec<_> = text.split('\n').collect();
    // A lone gap in a log must not align to the longest line in the log.
    for block in lines.chunk_by(|a, b| a.contains('\t') && b.contains('\t')) {
        if !block[0].contains('\t') {
            display.push_str(block[0]);
            display.push('\n');
            continue;
        }
        let mut stops = Vec::<f32>::new();
        let rows = block
            .iter()
            .map(|line| {
                let mut cells = Vec::new();
                let mut rest = *line;
                while let Some((cell, tail)) = rest.split_once('\t') {
                    let width = if cell.is_empty() { 0. } else { measure(cell) };
                    let col = cells.len();
                    if stops.len() == col {
                        stops.push(0.);
                    }
                    stops[col] = stops[col].max(width + column_gap);
                    cells.push((cell, width));
                    rest = tail;
                }
                (cells, rest)
            })
            .collect::<Vec<_>>();
        for (cells, last) in rows {
            // Carry the fractional advance to the next column so rounding to
            // whole spaces never accumulates across a wide table.
            let mut remainder = 0.;
            for ((cell, width), stop) in cells.into_iter().zip(&stops) {
                display.push_str(cell);
                let gap = stop - width + remainder;
                let (count, full, error) = padding(gap, space, wide);
                remainder = error;
                padding_bytes += count + IDEOGRAPHIC_SPACE.len_utf8() * full;
                if padding_bytes > MAX_PADDING_BYTES {
                    return (text.into(), TabStops::default());
                }
                let start = display.len();
                display.extend(std::iter::repeat_n(' ', count));
                display.extend(std::iter::repeat_n(IDEOGRAPHIC_SPACE, full));
                tabs.0.push(start..display.len());
            }
            display.push_str(last);
            display.push('\n');
        }
    }
    display.pop();
    (display.into(), tabs)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn width(text: &str) -> f32 {
        text.chars()
            .map(|c| if c.is_ascii() { 6. } else { 12. })
            .sum()
    }

    #[test]
    fn log_gaps_are_local_and_copy_uses_original_utf8_offsets() {
        let source = "  long_identifier_0123456789\n}\telapsedMs: 12\n\n  中文、□\n";
        let (display, tabs) = preview(source, width);
        assert_eq!(display, source.replace('\t', "    "));
        let a = display.find('}').unwrap() as i32;
        let b = display.find('□').unwrap() as i32;
        assert_eq!(
            tabs.selection(source, b, a),
            Some("}\telapsedMs: 12\n\n  中文、")
        );
        assert_eq!(tabs.selection(source, b, b + 3), Some("□"));
        assert_eq!(tabs.selection(source, b, b + 1), None);
        assert_eq!(tabs.selection(source, b, b), None);
        assert_eq!(tabs.selection(source, -1, b), None);
        assert_eq!(
            tabs.selection(source, 0, display.len() as i32),
            Some(source)
        );
    }

    #[test]
    fn aligns_each_table_and_preserves_empty_cells_without_copying_padding() {
        let source = "编号\t姓名\t年龄\n10012\t李\t\n2\t\t29\n\nk\tv";
        let (display, tabs) = preview(source, width);
        let rows: Vec<_> = display.split('\n').collect();
        assert_eq!(
            width(rows[0].split("年龄").next().unwrap()),
            width(rows[2].split("29").next().unwrap())
        );
        assert_eq!(rows[4], "k    v");
        let a = display.find("012").unwrap() as i32;
        let b = display.find("29").unwrap() as i32 + 1;
        assert_eq!(tabs.selection(source, a, b), Some("012\t李\t\n2\t\t2"));
        assert_eq!(
            tabs.selection(source, 0, display.len() as i32),
            Some(source)
        );
    }

    #[test]
    fn plain_and_oversized_text_remains_selectable_without_layout_work() {
        for source in ["  code\n\n   indent".to_string(), "x\t".repeat(1601)] {
            let (display, tabs) = preview(&source, |_| panic!("no measurement expected"));
            assert_eq!(display.as_str(), source);
            assert_eq!(tabs.selection(&source, 1, 3), Some(&source[1..3]));
        }
    }
}
