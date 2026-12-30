use crate::document_core::DocumentCore;
use std::{collections::VecDeque, ops::Range, path::PathBuf};
use unicode_segmentation::UnicodeSegmentation;

struct Change {
    start: usize,
    removed: String,
    inserted: String,
    before: (usize, usize),
}

pub struct Document {
    pub name: String,
    pub path: Option<PathBuf>,
    pub text: String,
    saved: String,
    starts: Vec<usize>,
    pub chars: usize,
    pub anchor: usize,
    pub cursor: usize,
    pub marked: Option<Range<usize>>,
    goal: Option<usize>,
    undo: VecDeque<Change>,
    redo: Vec<Change>,
    pub eol: &'static str,
    pub core: DocumentCore,
}

// GPUI/IME reports UTF-16 offsets. Never cut through a surrogate pair.
pub fn byte_at(text: &str, offset: usize) -> usize {
    let mut units = 0;
    for (i, c) in text.char_indices() {
        units += c.len_utf16();
        if units > offset {
            return i;
        }
    }
    text.len()
}

impl Document {
    pub fn new(name: String, path: Option<PathBuf>, text: String) -> Self {
        let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
        let core = DocumentCore::new(&text);
        let mut doc = Self {
            name,
            path,
            saved: text.clone(),
            text,
            starts: vec![],
            chars: 0,
            anchor: 0,
            cursor: 0,
            marked: None,
            goal: None,
            undo: VecDeque::new(),
            redo: vec![],
            eol,
            core,
        };
        doc.reindex();
        doc
    }
    fn reindex(&mut self) {
        self.starts.clear();
        self.starts.push(0);
        self.starts
            .extend(self.text.match_indices('\n').map(|(i, _)| i + 1));
        self.chars = self.text.chars().count();
        self.goal = None;
        self.marked = None;
    }
    pub fn dirty(&self) -> bool {
        self.text != self.saved
    }
    pub fn saved_as(&mut self, name: String, path: PathBuf, snapshot: String) {
        self.name = name;
        self.path = Some(path);
        self.saved = snapshot;
        if self.saved == self.text {
            self.core.mark_saved();
        }
    }
    pub fn lines(&self) -> usize {
        self.starts.len()
    }
    pub fn row(&self, index: usize) -> usize {
        self.starts.partition_point(|&i| i <= index) - 1
    }
    pub fn line(&self, row: usize) -> Range<usize> {
        let start = self.starts[row];
        let mut end = self.starts.get(row + 1).map_or(self.text.len(), |i| i - 1);
        if end > start && self.text.as_bytes()[end - 1] == b'\r' {
            end -= 1;
        }
        start..end
    }
    pub fn col(&self) -> usize {
        self.text[self.starts[self.row(self.cursor)]..self.cursor]
            .graphemes(true)
            .count()
    }
    pub fn selection(&self) -> Range<usize> {
        self.anchor.min(self.cursor)..self.anchor.max(self.cursor)
    }
    pub fn bytes(&self, r: Range<usize>) -> Range<usize> {
        byte_at(&self.text, r.start)..byte_at(&self.text, r.end)
    }
    pub fn utf16(&self, r: Range<usize>) -> Range<usize> {
        let start = self.text[..r.start].encode_utf16().count();
        start..start + self.text[r].encode_utf16().count()
    }
    pub fn jump(&mut self, index: usize, extend: bool) {
        self.cursor = index;
        if !extend {
            self.anchor = index;
        }
        self.goal = None;
        self.marked = None;
    }
    fn neighbor(&self, forward: bool) -> usize {
        if forward {
            self.text[self.cursor..]
                .graphemes(true)
                .next()
                .map_or(self.cursor, |s| self.cursor + s.len())
        } else {
            self.text[..self.cursor]
                .grapheme_indices(true)
                .next_back()
                .map_or(0, |(i, _)| i)
        }
    }
    pub fn horizontal(&mut self, forward: bool, extend: bool) {
        let sel = self.selection();
        let dest = if !extend && !sel.is_empty() {
            if forward {
                sel.end
            } else {
                sel.start
            }
        } else {
            self.neighbor(forward)
        };
        self.jump(dest, extend);
    }
    pub fn vertical(&mut self, delta: isize, extend: bool) {
        let column = self.goal.unwrap_or_else(|| self.col());
        let row = self
            .row(self.cursor)
            .saturating_add_signed(delta)
            .min(self.lines() - 1);
        let range = self.line(row);
        let dest = self.text[range.clone()]
            .grapheme_indices(true)
            .nth(column)
            .map_or(range.end, |(i, _)| range.start + i);
        self.jump(dest, extend);
        self.goal = Some(column);
    }
    pub fn delete(&mut self, forward: bool) {
        let mut range = self.selection();
        if range.is_empty() {
            let other = self.neighbor(forward);
            range = self.cursor.min(other)..self.cursor.max(other);
        }
        self.replace_bytes(range, "", false, None);
    }
    pub fn insert(&mut self, text: &str) {
        self.replace(None, text, false, None);
    }
    pub fn replace(
        &mut self,
        utf16: Option<Range<usize>>,
        text: &str,
        composing: bool,
        selected: Option<Range<usize>>,
    ) {
        let range = utf16
            .map(|r| self.bytes(r))
            .or_else(|| self.marked.clone())
            .unwrap_or_else(|| self.selection());
        self.replace_bytes(range, text, composing, selected);
    }
    fn replace_bytes(
        &mut self,
        range: Range<usize>,
        text: &str,
        composing: bool,
        selected: Option<Range<usize>>,
    ) {
        let marked = self.marked.take();
        let start = range.start;
        let end = start + text.len();
        if !text.is_empty() || !range.is_empty() {
            // Merge all provisional IME replacements into a single undo step.
            if marked.as_ref() == Some(&range) && !self.undo.is_empty() {
                self.undo.back_mut().unwrap().inserted = text.into();
            } else {
                self.undo.push_back(Change {
                    start,
                    removed: self.text[range.clone()].into(),
                    inserted: text.into(),
                    before: (self.anchor, self.cursor),
                });
                if self.undo.len() > 256 {
                    self.undo.pop_front();
                }
            }
            self.redo.clear();
            self.core
                .apply_edit(range.clone(), text)
                .expect("document edit must use UTF-8 boundaries");
            self.text = self
                .core
                .text()
                .expect("document core must remain valid UTF-8");
            self.reindex();
        }
        self.jump(end, false);
        if composing && !text.is_empty() {
            self.marked = Some(start..end);
            if let Some(sel) = selected {
                self.anchor = start + byte_at(text, sel.start);
                self.cursor = start + byte_at(text, sel.end);
            }
        }
    }
    pub fn history(&mut self, redo: bool) {
        if redo {
            let Some(c) = self.redo.pop() else {
                return;
            };
            self.core
                .apply_edit(c.start..c.start + c.removed.len(), &c.inserted)
                .expect("redo edit must use UTF-8 boundaries");
            self.text = self
                .core
                .text()
                .expect("document core must remain valid UTF-8");
            self.jump(c.start + c.inserted.len(), false);
            self.undo.push_back(c);
        } else {
            let Some(c) = self.undo.pop_back() else {
                return;
            };
            self.core
                .apply_edit(c.start..c.start + c.inserted.len(), &c.removed)
                .expect("undo edit must use UTF-8 boundaries");
            self.text = self
                .core
                .text()
                .expect("document core must remain valid UTF-8");
            (self.anchor, self.cursor) = c.before;
            self.redo.push(c);
        }
        self.reindex();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn doc(text: &str) -> Document {
        Document::new("文稿".into(), None, text.into())
    }
    #[test]
    fn backspace_consumes_combining_and_zwj_graphemes_and_crlf() {
        let mut d = doc("汉e\u{301}👨‍👩‍👧\r\n");
        d.jump(d.text.len(), false);
        for expected in ["汉e\u{301}👨‍👩‍👧", "汉e\u{301}", "汉", ""] {
            d.delete(false);
            assert_eq!(d.text, expected);
        }
        d.delete(false);
        assert_eq!(d.cursor, 0);
    }
    #[test]
    fn undo_backspace_restores_caret_without_selecting_text() {
        let mut d = doc("甲乙");
        d.jump(3, false);
        d.delete(false);
        d.history(false);
        assert_eq!(d.selection(), 3..3);
        d.insert("和");
        assert_eq!(d.text, "甲和乙");
    }
    #[test]
    fn reversed_selection_replaces_and_undo_restores_direction() {
        let mut d = doc("甲🌱乙");
        d.jump(7, false);
        d.horizontal(false, true);
        d.insert("好");
        assert_eq!(d.text, "甲好乙");
        d.history(false);
        assert!(!d.dirty());
        assert_eq!((d.anchor, d.cursor), (7, 3));
        d.history(true);
        assert_eq!(d.text, "甲好乙");
        d.history(false);
        d.delete(true);
        d.history(true);
        assert_eq!(d.text, "甲乙");
    }
    #[test]
    fn ime_utf16_offsets_and_one_undo_for_composition() {
        let mut d = doc("🌱a");
        assert_eq!(d.bytes(1..2), 0..4);
        d.replace(Some(2..3), "ni", true, Some(1..1));
        assert_eq!(d.utf16(d.selection()), 3..3);
        d.replace(None, "你", true, None);
        d.insert("拟");
        assert_eq!(d.text, "🌱拟");
        d.history(false);
        assert_eq!(d.text, "🌱a");
    }
    #[test]
    fn vertical_motion_keeps_grapheme_column_across_short_lines() {
        let mut d = doc("a🎈\r\n\r\n你好啊");
        d.jump(5, false);
        d.vertical(1, false);
        assert_eq!(d.col(), 0);
        d.vertical(1, true);
        assert_eq!(d.col(), 2);
        assert_eq!(&d.text[d.selection()], "\r\n你好");
        d.jump(0, false);
        d.delete(true);
        assert_eq!(d.text, "🎈\r\n\r\n你好啊");
    }
    #[test]
    fn save_acknowledges_only_submitted_snapshot() {
        let mut d = doc("");
        d.insert("一");
        let snapshot = d.text.clone();
        d.insert("二");
        d.saved_as("a.txt".into(), "a.txt".into(), snapshot);
        assert!(d.dirty());
        d.history(false);
        assert!(!d.dirty());
    }
}
