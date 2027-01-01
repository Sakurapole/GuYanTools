//! A flat screenshot already contains line/cell boundaries in its whitespace.
//! Use those only when the whole crop has a reliable background and text bands.
//! Otherwise leave detection to the bundled DB model.
use crate::pixels::Pixels;
use guyantools_native_screenshot_contract::{OcrWord, Rect};

pub(crate) struct Ink {
    width: usize,
    mask: Vec<u8>,
}

// A gap no wider than 'bridge' inside a letter must not create another line.
fn spans(counts: &[usize], bridge: usize) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut start = None;
    let mut end = 0;
    for (i, &n) in counts.iter().enumerate() {
        if n == 0 {
            continue;
        }
        if let Some(x) = start {
            if i - end > bridge {
                out.push((x, end));
                start = Some(i)
            }
        } else {
            start = Some(i)
        }
        end = i + 1;
    }
    if let Some(x) = start {
        out.push((x, end))
    }
    out
}

fn luma(pixel: &[u8]) -> u8 {
    ((77 * u32::from(pixel[0]) + 150 * u32::from(pixel[1]) + 29 * u32::from(pixel[2])) >> 8) as u8
}

impl Ink {
    pub(crate) fn analyze(pixels: &Pixels) -> Option<(Self, Vec<Rect>)> {
        let (width, height) = (pixels.width() as usize, pixels.height() as usize);
        if width < 3 || height < 3 || width * height > 16 * 1024 * 1024 {
            return None;
        }
        let mut histogram = [0usize; 256];
        let mut samples = 0;
        let bytes = pixels.as_bytes().as_chunks::<4>().0;
        for px in bytes.iter().step_by((bytes.len() / 32768).max(1)) {
            histogram[usize::from(luma(px))] += 1;
            samples += 1;
        }
        let (bg, _) = histogram.iter().enumerate().max_by_key(|(_, n)| **n)?;
        let count: usize = histogram[bg.saturating_sub(12)..=(bg + 12).min(255)]
            .iter()
            .sum();
        if count * 2 < samples {
            return None;
        }
        let mut mask: Vec<u8> = bytes.iter().map(|p| luma(p)).collect();
        let contrast = mask.iter().map(|p| p.abs_diff(bg as u8)).max()?;
        if contrast < 14 {
            return None;
        }
        let cutoff = (contrast / 3).clamp(12, 65);
        for row in mask.chunks_exact_mut(width) {
            // Selected rows and title bars often invert text/background colors.
            // Accept a different background only when both margins agree and
            // that color actually occupies most of the scanline.
            let edge = row[0];
            let bg = if edge.abs_diff(bg as u8) >= cutoff
                && row[width - 1].abs_diff(edge) < 12
                && row.iter().filter(|p| p.abs_diff(edge) < 12).count() * 2 > width
            {
                edge
            } else {
                bg as u8
            };
            for p in row {
                *p = u8::from(p.abs_diff(bg) >= cutoff);
            }
        }
        let mut ink = Self { width, mask };
        ink.remove_rules(height);
        let rows = ink.rows()?;
        Some((ink, rows))
    }

    fn remove_rules(&mut self, height: usize) {
        // Suppress long grid strokes only in the mask. Never modify input pixels.
        let mut runs = vec![0usize; self.width];
        for y in 0..=height {
            for (x, n) in runs.iter_mut().enumerate() {
                if y < height && self.mask[y * self.width + x] != 0 {
                    *n += 1;
                    continue;
                }
                if *n >= 32 && (*n * 3 > height || *n > 90) {
                    for j in y - *n..y {
                        self.mask[j * self.width + x] = 0
                    }
                }
                *n = 0;
            }
        }
        for row in self.mask.chunks_exact_mut(self.width) {
            if self.width > 48 && row.iter().filter(|&&n| n != 0).count() * 5 > self.width * 4 {
                row.fill(0);
            }
        }
    }

    fn rows(&self) -> Option<Vec<Rect>> {
        let horizontal = self
            .mask
            .chunks_exact(self.width)
            .map(|row| row.iter().map(|&n| usize::from(n)).sum::<usize>())
            .collect::<Vec<_>>();
        let mut boxes = Vec::new();
        let mut columns = vec![0usize; self.width];
        let mut bands = spans(&horizontal, 2).into_iter().peekable();
        while let Some((top, mut bottom)) = bands.next() {
            // In monospace fonts an underscore can sit several empty scanlines
            // below the baseline. Keep it with its row instead of dropping it.
            if let Some(&(start, end)) = bands.peek() {
                if end - start <= 2
                    && start - bottom <= (bottom - top) / 3
                    && horizontal[start] * 2 < self.width
                {
                    bottom = end;
                    bands.next();
                }
            }
            let h = bottom - top;
            if h < 3 {
                continue;
            }
            if h > 110 || boxes.len() > 1000 {
                return None;
            }
            columns.fill(0);
            for row in self.mask[top * self.width..bottom * self.width].chunks_exact(self.width) {
                for (n, &p) in columns.iter_mut().zip(row) {
                    *n += usize::from(p)
                }
            }
            for (left, right) in spans(&columns, (h * 2).max(6)) {
                let w = right - left;
                if w <= 1 {
                    continue;
                }
                // A block of color or tightly stacked rows is a poor candidate.
                let area: usize = columns[left..right].iter().sum();
                if (h >= 28 && area * 10 > w * h * 8) || (w > h * 2 && area * 10 > w * h * 7) {
                    return None;
                }
                if h > 8 && w > h * 72 {
                    return None;
                }
                boxes.push(Rect {
                    x: left as f64,
                    y: top as f64,
                    width: w as f64,
                    height: h as f64,
                });
            }
        }
        (!boxes.is_empty() && boxes.len() <= 1000).then_some(boxes)
    }

    fn columns(&self, rect: Rect) -> Vec<bool> {
        let mut out = vec![false; rect.width as usize];
        let left = rect.x as usize;
        for y in rect.y as usize..(rect.y + rect.height) as usize {
            let offset = y * self.width + left;
            for (v, p) in out.iter_mut().zip(&self.mask[offset..]) {
                *v |= *p != 0
            }
        }
        out
    }

    // A list marker is frequently ignored, or confused with a Chinese word.
    // Split only a separated square with four continuous sides at the start of
    // a row. Never use a character substitution on the rest of the text.
    fn marker(&self, rect: Rect) -> Option<(OcrWord, f64)> {
        let h = rect.height as usize;
        let columns = self.columns(rect);
        let n = columns.iter().position(|&v| !v)?;
        if n < 6 || n * 5 < h * 2 || n >= h {
            return None;
        }
        let next = n + columns[n..].iter().position(|&v| v)?;
        if (next - n) * 4 < h {
            return None;
        }
        let x = rect.x as usize;
        let mut y = rect.y as usize;
        let line = |i: usize| &self.mask[i * self.width + x..i * self.width + x + n];
        let count = |i: usize| line(i).iter().map(|&v| usize::from(v)).sum::<usize>();
        let bottom = (y..y + h).rev().find(|&i| count(i) > 0)?;
        y = (y..=bottom).find(|&i| count(i) > 0)?;
        let size = bottom + 1 - y;
        if size.abs_diff(n) > 2 || size < 6 {
            return None;
        }
        let at = |i: usize, j: usize| line(y + j)[i] != 0;
        let vertical = |i: usize| (0..size).filter(|&j| at(i, j)).count();
        // In many Chinese fonts the two stems of 口 extend below its
        // bottom stroke. Do not turn those stems into a list marker.
        if count(bottom) * 4 < n * 3
            || count(y).max(count(y + 1)) * 4 < n * 3
            || [
                vertical(0).max(vertical(1)),
                vertical(n - 1).max(vertical(n - 2)),
            ]
            .iter()
            .any(|v| v * 4 < size * 3)
        {
            return None;
        }
        let pad = (n / 6).max(2);
        let mut filled = 0;
        let mut diag = 0;
        let mut anti = 0;
        for j in pad..size - pad {
            for i in pad..n - pad {
                if at(i, j) {
                    filled += 1;
                    if i.abs_diff(j) <= 1 {
                        diag += 1
                    }
                    if (n - i - 1).abs_diff(j) <= 2 {
                        anti += 1
                    }
                }
            }
        }
        let inner = (size - 2 * pad) * (n - 2 * pad);
        let symbol = if filled * 10 >= inner * 9 {
            "■"
        } else if filled == 0 {
            "□"
        } else if diag >= size - 2 * pad && anti >= size - 2 * pad {
            "☒"
        } else if anti >= size - 2 * pad {
            "☑"
        } else {
            return None;
        };
        let marker = Rect {
            x: rect.x,
            y: y as f64,
            width: n as f64,
            height: size as f64,
        };
        Some((
            OcrWord {
                text: symbol.into(),
                confidence: 1.,
                rect: marker,
            },
            next as f64,
        ))
    }

    pub(crate) fn split_markers(&self, regions: &mut [Rect]) -> Vec<OcrWord> {
        let mut markers = Vec::new();
        for r in regions {
            if let Some((marker, offset)) = self.marker(*r) {
                r.x += offset;
                r.width -= offset;
                markers.push(marker);
            }
        }
        // Empty ballots and an outline square can be pixel-identical. Only use
        // the ballot character when supported by a neighboring checked option.
        for i in 0..markers.len() {
            if markers[i].text != "□" {
                continue;
            }
            let r = markers[i].rect;
            let neighbor = markers
                .iter()
                .filter(|m| {
                    matches!(m.text.as_str(), "☑" | "☒" | "■")
                        && (m.rect.x - r.x).abs() < r.width * 0.3
                        && (m.rect.y - r.y).abs() < r.height * 8.
                })
                .min_by(|a, b| (a.rect.y - r.y).abs().total_cmp(&(b.rect.y - r.y).abs()));
            if neighbor.is_some_and(|m| m.text != "■") {
                markers[i].text = "☐".into()
            }
        }
        markers
    }

    pub(crate) fn isolate_word(
        &self,
        rect: Rect,
        positions: &[f64],
        word: &std::ops::Range<usize>,
        ascii: bool,
    ) -> Option<Rect> {
        let cols = self.columns(rect);
        let stride = if ascii { 2 } else { 1 };
        let split = |a: usize, b: usize| {
            let (l, r) = word_gap(&cols, positions[a], positions[b], rect.height);
            let required = if ascii { rect.height * 0.28 } else { 1. };
            ((r - l) as f64 >= required).then_some((l, r))
        };
        let left = if word.start >= stride {
            split(word.start - stride, word.start)?.1
        } else {
            0
        };
        let right = if word.end + stride <= positions.len() {
            split(word.end - 1, word.end - 1 + stride)?.0
        } else {
            cols.len()
        };
        let width = right.checked_sub(left)? as f64;
        let pitch = width / (rect.height * word.len() as f64);
        (0.25..=1.15).contains(&pitch).then_some(Rect {
            x: rect.x + left as f64,
            width,
            ..rect
        })
    }

    pub(crate) fn restore_spacing(&self, rect: Rect, text: &str, positions: &[f64]) -> String {
        use crate::ocr_layout::han;
        let columns = self.columns(rect);
        let corrected = self.latin_case(rect, text, positions);
        let text = corrected.as_deref().unwrap_or(text);
        if let Some(s) = fixed_spacing(&columns, text, rect.height) {
            return s;
        }
        let mut output = String::new();
        let mixed = text.chars().any(han);
        let mut prev = None;
        let mut space = None;
        let h = rect.height;
        let bearings = if mixed {
            han_bearings(text, positions, &columns, h)
        } else {
            0.
        };
        for (ch, &x) in text.chars().zip(positions) {
            if ch.is_whitespace() {
                space = Some(ch);
                continue;
            }
            // Shape-equivalent upper/lowercase Latin letters are easy to
            // confuse in a Chinese label. Compare their observed height with
            // the full-height Han characters, never with a filename dictionary.
            let ch = if mixed && "COSUVWXZ".contains(ch) && h >= 13. && self.is_x_height(rect, x) {
                ch.to_ascii_lowercase()
            } else {
                ch
            };
            if let Some((left, start)) = prev {
                let (a, b) = word_gap(&columns, start, x, h);
                let glyphs = Gap {
                    left,
                    right: ch,
                    model_space: space,
                    width: (b - a) as f64 / h,
                    distance: (x - start) / h,
                };
                if han(left) && han(ch) {
                    let advance = ink_advance(&columns, a, b, h as usize) / h;
                    glyphs.append_han(&mut output, bearings, advance);
                } else {
                    let pitch = (rect.width + 2.) / positions.len().max(1) as f64 / h;
                    glyphs.append(&mut output, bearings, pitch);
                }
            }
            output.push(ch);
            prev = Some((ch, x));
            space = None;
        }
        output
    }

    // The same letter can appear in two cases on long English lines. Only
    // change a lone case outlier if the line provides both height references
    // and the measured glyph agrees with the neighbors rather than the label.
    fn latin_case(&self, rect: Rect, text: &str, positions: &[f64]) -> Option<String> {
        if !text.is_ascii() || rect.height < 12. || text.len() < 12 {
            return None;
        }
        let bytes = text.as_bytes();
        let mut corrections = Vec::new();
        let mut run = 0;
        for (i, &c) in bytes.iter().enumerate() {
            if !c.is_ascii_alphabetic() {
                run = i + 1;
                continue;
            }
            if i < run + 3
                || bytes.get(i + 1).is_some_and(u8::is_ascii_alphabetic)
                || !b"cosuvwxz".contains(&c.to_ascii_lowercase())
            {
                continue;
            }
            let prefix = &bytes[run..i];
            if prefix.iter().all(u8::is_ascii_uppercase) && c.is_ascii_lowercase()
                || prefix.iter().all(u8::is_ascii_lowercase) && c.is_ascii_uppercase()
            {
                corrections.push(i)
            }
        }
        if corrections.is_empty() {
            return None;
        }
        let typical = |upper: bool| {
            let mut tops = Vec::new();
            for (i, &c) in bytes.iter().enumerate() {
                if (if upper {
                    c.is_ascii_uppercase()
                } else {
                    b"aceimnorsuvwxz".contains(&c)
                }) && !corrections.contains(&i)
                {
                    if let Some((y, _)) = self.ink_height(rect, positions[i]) {
                        tops.push(y)
                    }
                }
            }
            if tops.len() < 3 {
                return None;
            }
            tops.sort_unstable();
            Some(tops[tops.len() / 2])
        };
        let (cap, small) = (typical(true)?, typical(false)?);
        if cap + 2 > small {
            return None;
        }
        let mut value = text.to_owned();
        for i in corrections {
            let Some((top, _)) = self.ink_height(rect, positions[i]) else {
                continue;
            };
            if top == cap {
                value[i..=i].make_ascii_uppercase()
            }
            if top == small {
                value[i..=i].make_ascii_lowercase()
            }
        }
        Some(value)
    }

    fn ink_height(&self, rect: Rect, position: f64) -> Option<(usize, usize)> {
        let width = rect.width as usize;
        let delta = rect.height * 0.18;
        let left = ((position - delta).max(0.) as usize).min(width);
        let right = ((position + delta).ceil() as usize).min(width);
        if left >= right {
            return None;
        }
        let rows = rect.height as usize;
        let visible = |&y: &usize| {
            let i = (rect.y as usize + y) * self.width + rect.x as usize;
            self.mask[i + left..i + right].contains(&1)
        };
        let first = (0..rows).find(visible)?;
        let last = (0..rows).rev().find(visible).unwrap_or(first);
        Some((first, last))
    }

    fn is_x_height(&self, rect: Rect, position: f64) -> bool {
        let Some((first, last)) = self.ink_height(rect, position) else {
            return false;
        };
        let rows = rect.height as usize;
        first * 4 >= rows
            && (last + 1 - first) * 100 <= rows * 61
            && (last + 1 - first) * 100 >= rows * 40
    }
}

// Distances are in units of the ink height, so the same thresholds apply at
// different monitor scales. CTC labels locate the pair; the pixels decide
// whether the apparent blank is a side bearing or an actual separator.
struct Gap {
    left: char,
    right: char,
    model_space: Option<char>,
    width: f64,
    distance: f64,
}

impl Gap {
    fn append_han(&self, output: &mut String, bearings: f64, advance: f64) {
        // CJK fonts with wider margins (e.g. SimSun) should not gain
        // spaces around narrow glyphs like 口.
        let extra = self.width - bearings;
        let separated = advance >= 1.21
            && (self.distance > 1.19 || (bearings < 0.10 && extra > 0.20))
            || self.width >= 0.4
            || self.model_space.is_some();
        if extra < 0.12 || !separated {
            return;
        }
        let cell = if bearings > 0.11 { 0.50 } else { 0.30 };
        if (0.92..1.21).contains(&extra) && cell < 0.4 {
            output.push('\u{3000}');
        } else {
            output.extend(std::iter::repeat_n(
                ' ',
                (extra / cell).round().clamp(1., 6.) as usize,
            ));
        }
    }

    fn append(&self, output: &mut String, bearings: f64, pitch: f64) {
        use crate::ocr_layout::han;
        let (l, r) = (self.left, self.right);
        let punctuation = "，。；：？！、（）《》「」『』【】“”‘’";
        if punctuation.contains(l) || punctuation.contains(r) {
            if let Some(s) = self.model_space {
                output.push(s)
            }
            return;
        }
        if han(l) || han(r) {
            if (l == '"' || r == '"') && self.width < 0.4 {
                return;
            }
            // A half-width numeral next to a Han character (e.g. 第1项)
            // can have a large side bearing even in unspaced text.
            if (l.is_ascii_digit() || r.is_ascii_digit())
                && (self.width < 0.25 || self.width <= 0.26 && self.model_space.is_none())
                && self.distance < 0.91
            {
                return;
            }
            let model_break = self.model_space.is_some()
                && (self.width >= 0.14 || l.is_ascii_alphanumeric() || r.is_ascii_alphanumeric());
            if self.width >= 0.20 || model_break {
                let n = if (l.is_ascii_digit() || l == '%') && bearings < 0.10 {
                    ((self.width - 0.08) / 0.30).round().clamp(1., 6.) as usize
                } else {
                    1
                };
                output.extend(std::iter::repeat_n(' ', n));
            }
        } else if self.width >= 1.
            && self.width > 1.80 * pitch
            && self.distance > 2.35 * pitch
            && l.is_ascii_alphanumeric()
            && r.is_ascii_alphanumeric()
        {
            output.push_str("  ");
        } else if let Some(s) = self.model_space {
            // A drive separator and an adjacent key colon are not word breaks.
            if !(l == ':' && r == '\\' || r == ':' && self.width < 0.42) {
                output.push(s)
            }
        } else if self.ascii_break() {
            output.push(' ');
        }
    }

    fn ascii_break(&self) -> bool {
        let (l, r) = (self.left, self.right);
        let (w, d) = (self.width, self.distance);
        // Operators and punctuation have narrower strokes than letters. Use
        // both the empty run and the two label centers for ambiguous glyphs.
        let words = l.is_ascii_alphanumeric() && r.is_ascii_alphanumeric() && w >= 0.36 && d >= 0.8;
        let unit = l.is_ascii_digit() && r.is_ascii_alphabetic() && w >= 0.28 && d > 0.83;
        let operator =
            ("×><+=".contains(l) || "×><+=".contains(r) || l == '%' && r == '(') && w >= 0.31;
        let star = (l == '*' && r != '*' || r == '*' && !matches!(l, ':' | '*')) && w >= 0.48;
        let separator = (l == '/' || r == '/') && w >= 0.30 && d >= 0.71
            || (l == '-' || r == '-') && w >= 0.34 && d > 0.70;
        let punctuation = matches!(l, '.' | ':' | ',') && w > 0.47 && d > 0.70;
        words || unit || operator || star || separator || punctuation
    }
}

// A reliable monospace grid gives an exact count of internal spaces. Fall
// back to CTC and local gaps for proportional fonts, ligatures or touching ink.
fn fixed_spacing(columns: &[bool], text: &str, height: f64) -> Option<String> {
    if !text.is_ascii() || text.len() < 8 {
        return None;
    }
    let glyphs = text
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<Vec<_>>();
    let counts = columns.iter().map(|&p| usize::from(p)).collect::<Vec<_>>();
    let centers: Vec<_> = spans(&counts, 0)
        .iter()
        .map(|&(l, r)| (l + r) as f64 * 0.5)
        .collect();
    if centers.len() != glyphs.len() || centers.len() < 7 {
        return None;
    }
    let mut distances: Vec<_> = centers.windows(2).map(|w| w[1] - w[0]).collect();
    distances.sort_by(f64::total_cmp);
    let guess = distances[distances.len() * 2 / 5];
    let span = centers[centers.len() - 1] - centers[0];
    let cells = (span / guess).round();
    if cells < (centers.len() - 1) as f64 || cells > 2. * centers.len() as f64 {
        return None;
    }
    let pitch = span / cells;
    if pitch < 0.40 * height || pitch > height {
        return None;
    }
    let mut out = String::new();
    let mut residual = 0.;
    let mut last = None;
    for (&x, c) in centers.iter().zip(glyphs) {
        let cell = (x - centers[0]) / pitch;
        let at = cell.round() as usize;
        let error = (cell - at as f64).abs();
        if error > 0.32 {
            return None;
        }
        residual += error;
        if let Some(prev) = last {
            if at <= prev || at > prev + 8 {
                return None;
            }
            out.push_str(&" ".repeat(at - prev - 1));
        }
        last = Some(at);
        out.push(c);
    }
    // Ignore accidental alignments in proportional fonts. In particular, a
    // narrow dot plus a space can look exactly as wide as an ordinary letter.
    (out != text && residual < 0.13 * centers.len() as f64).then_some(out)
}

fn han_bearings(text: &str, positions: &[f64], cols: &[bool], height: f64) -> f64 {
    use crate::ocr_layout::han;
    let mut gaps = Vec::new();
    let mut labels = text.chars().zip(positions);
    if let Some((mut prev, mut x)) = labels.next() {
        for (ch, next) in labels {
            if han(ch) && han(prev) && next - x < 1.30 * height {
                let (left, right) = word_gap(cols, *x, *next, height);
                let gap = (right - left) as f64 / height;
                if gap < 0.4 {
                    gaps.push(gap)
                }
            }
            prev = ch;
            x = next;
        }
    }
    gaps.sort_by(f64::total_cmp);
    gaps.get(gaps.len() / 2).copied().unwrap_or(0.07).min(0.23)
}

// Estimate the center-to-center distance of two Han characters from their
// facing ink edges. A narrow letter can have a wide margin even without a space.
fn ink_advance(ink: &[bool], a: usize, b: usize, h: usize) -> f64 {
    let left = &ink[a.saturating_sub(h)..a];
    let right = &ink[b..(b + h).min(ink.len())];
    let lw = left.iter().position(|&p| p).map_or(0, |i| left.len() - i);
    let rw = right.iter().rposition(|&p| p).map_or(0, |i| i + 1);
    (b - a) as f64 + 0.5 * (lw + rw) as f64
}

fn word_gap(ink: &[bool], left: f64, right: f64, h: f64) -> (usize, usize) {
    let midpoint = (left + right) * 0.5;
    let mut largest = (0, 0);
    let begin = left.max(0.) as usize;
    let end = (right.ceil() as usize).min(ink.len());
    let Some(between) = ink.get(begin..end) else {
        return largest;
    };
    let mut start = begin;
    // The sentinel also closes a whitespace run at the right edge.
    for (offset, filled) in between.iter().copied().chain([true]).enumerate() {
        if filled {
            let i = begin + offset;
            if ((start + i) as f64 * 0.5 - midpoint).abs() <= h * 0.28
                && i - start > largest.1 - largest.0
            {
                largest = (start, i);
            }
            start = i + 1;
        }
    }
    largest
}

#[cfg(test)]
mod tests {
    use super::*;
    fn image(w: u32, h: u32, boxes: &[(usize, usize, usize, usize)]) -> Pixels {
        let mut p = Pixels::new(w, h);
        for &(x, y, bw, bh) in boxes {
            for row in y..y + bh {
                p.make_mut_bytes()[(row * w as usize + x) * 4..(row * w as usize + x + bw) * 4]
                    .fill(255);
            }
        }
        p
    }
    #[test]
    fn splits_rows_and_cells_and_ignores_long_grid_rules() {
        let p = image(
            200,
            100,
            &[
                (3, 1, 1, 91),
                (100, 1, 1, 91),
                (3, 45, 190, 1),
                (10, 9, 9, 15),
                (23, 9, 8, 15),
                (120, 10, 8, 13),
                (12, 68, 10, 16),
            ],
        );
        let (_, r) = Ink::analyze(&p).unwrap();
        assert_eq!(r.len(), 3);
        assert_eq!(
            r[0],
            Rect {
                x: 10.,
                y: 9.,
                width: 21.,
                height: 15.
            }
        );
        assert_eq!(r[1].x, 120.);
        assert_eq!(r[2].y, 68.);
    }
    #[test]
    fn does_not_treat_empty_or_busy_regions_as_text_lines() {
        assert!(Ink::analyze(&Pixels::new(50, 50)).is_none());
        assert!(Ink::analyze(&image(80, 160, &[(10, 4, 14, 150)])).is_none());
        assert_eq!(spans(&[0, 1, 0, 0, 2, 0, 0, 0, 1], 2), [(1, 5), (8, 9)]);
    }
}
