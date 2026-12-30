use sha2::{Digest, Sha256};
use std::ops::Range;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Source {
    Original,
    Add,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Piece {
    source: Source,
    start: usize,
    len: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocumentSnapshot {
    pub text: String,
    pub version: u64,
    pub hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocumentChange {
    pub range: Range<usize>,
    pub removed: String,
    pub inserted: String,
    pub version: u64,
    pub hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DocumentError {
    InvalidRange,
    InvalidUtf8,
}

#[derive(Debug, Clone)]
struct PieceTable {
    original: Vec<u8>,
    appended: Vec<u8>,
    pieces: Vec<Piece>,
}

impl PieceTable {
    fn new(text: &str) -> Self {
        let original = text.as_bytes().to_vec();
        let pieces = if original.is_empty() {
            Vec::new()
        } else {
            vec![Piece {
                source: Source::Original,
                start: 0,
                len: original.len(),
            }]
        };
        Self {
            original,
            appended: Vec::new(),
            pieces,
        }
    }

    fn len(&self) -> usize {
        self.pieces.iter().map(|piece| piece.len).sum()
    }

    fn source(&self, piece: Piece) -> &[u8] {
        match piece.source {
            Source::Original => &self.original,
            Source::Add => &self.appended,
        }
    }

    fn bytes(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(self.len());
        for piece in &self.pieces {
            bytes.extend_from_slice(&self.source(*piece)[piece.start..piece.start + piece.len]);
        }
        bytes
    }

    fn byte_at(&self, offset: usize) -> Option<u8> {
        if offset >= self.len() {
            return None;
        }
        let mut cursor = 0;
        for piece in &self.pieces {
            if offset < cursor + piece.len {
                return Some(self.source(*piece)[piece.start + offset - cursor]);
            }
            cursor += piece.len;
        }
        None
    }

    fn is_char_boundary(&self, offset: usize) -> bool {
        offset == 0
            || offset == self.len()
            || self
                .byte_at(offset)
                .is_some_and(|byte| byte & 0b1100_0000 != 0b1000_0000)
    }

    fn read_bytes(&self, range: Range<usize>) -> Result<Vec<u8>, DocumentError> {
        if range.start > range.end
            || range.end > self.len()
            || !self.is_char_boundary(range.start)
            || !self.is_char_boundary(range.end)
        {
            return Err(DocumentError::InvalidRange);
        }
        let mut result = Vec::with_capacity(range.end - range.start);
        let mut cursor = 0;
        for piece in &self.pieces {
            let piece_end = cursor + piece.len;
            let start = range.start.max(cursor);
            let end = range.end.min(piece_end);
            if start < end {
                let source = self.source(*piece);
                let from = piece.start + start - cursor;
                let to = piece.start + end - cursor;
                result.extend_from_slice(&source[from..to]);
            }
            if piece_end >= range.end {
                break;
            }
            cursor = piece_end;
        }
        Ok(result)
    }

    fn text(&self) -> Result<String, DocumentError> {
        String::from_utf8(self.bytes()).map_err(|_| DocumentError::InvalidUtf8)
    }

    fn hash(&self) -> String {
        let mut digest = Sha256::new();
        for piece in &self.pieces {
            digest.update(&self.source(*piece)[piece.start..piece.start + piece.len]);
        }
        format!("{:x}", digest.finalize())
    }

    fn split_at(&mut self, offset: usize) -> Result<usize, DocumentError> {
        if offset > self.len() {
            return Err(DocumentError::InvalidRange);
        }
        if offset == 0 {
            return Ok(0);
        }
        let total = self.len();
        if offset == total {
            return Ok(self.pieces.len());
        }
        let mut cursor = 0;
        for index in 0..self.pieces.len() {
            let piece = self.pieces[index];
            let next = cursor + piece.len;
            if offset == cursor {
                return Ok(index);
            }
            if offset < next {
                let left_len = offset - cursor;
                let right_len = piece.len - left_len;
                let left = Piece {
                    len: left_len,
                    ..piece
                };
                let right = Piece {
                    start: piece.start + left_len,
                    len: right_len,
                    ..piece
                };
                self.pieces[index] = left;
                self.pieces.insert(index + 1, right);
                return Ok(index + 1);
            }
            cursor = next;
        }
        Err(DocumentError::InvalidRange)
    }

    fn compact(&mut self) {
        let mut compacted = Vec::with_capacity(self.pieces.len());
        for piece in self.pieces.drain(..) {
            if piece.len == 0 {
                continue;
            }
            if let Some(previous) = compacted.last_mut() {
                let previous: &mut Piece = previous;
                if previous.source == piece.source && previous.start + previous.len == piece.start {
                    previous.len += piece.len;
                    continue;
                }
            }
            compacted.push(piece);
        }
        self.pieces = compacted;
    }

    fn replace(&mut self, range: Range<usize>, inserted: &str) -> Result<String, DocumentError> {
        let removed = String::from_utf8(self.read_bytes(range.clone())?)
            .map_err(|_| DocumentError::InvalidUtf8)?;
        let start = self.split_at(range.start)?;
        let end = self.split_at(range.end)?;
        self.pieces.drain(start..end);
        if !inserted.is_empty() {
            let add_start = self.appended.len();
            self.appended.extend_from_slice(inserted.as_bytes());
            self.pieces.insert(
                start,
                Piece {
                    source: Source::Add,
                    start: add_start,
                    len: inserted.len(),
                },
            );
        }
        self.compact();
        Ok(removed)
    }
}

/// Incremental UTF-8 document storage based on a piece table.
///
/// The original buffer is immutable. Every edit appends bytes to the add buffer and only
/// changes piece descriptors, so repeated edits do not rebuild the whole document.
#[derive(Debug, Clone)]
pub struct DocumentCore {
    table: PieceTable,
    version: u64,
    saved_version: u64,
}

impl DocumentCore {
    pub fn new(text: &str) -> Self {
        Self {
            table: PieceTable::new(text),
            version: 0,
            saved_version: 0,
        }
    }

    pub fn version(&self) -> u64 {
        self.version
    }

    pub fn is_dirty(&self) -> bool {
        self.version != self.saved_version
    }

    pub fn len_bytes(&self) -> usize {
        self.table.len()
    }

    pub fn text(&self) -> Result<String, DocumentError> {
        self.table.text()
    }

    pub fn hash(&self) -> String {
        self.table.hash()
    }

    pub fn snapshot(&self) -> Result<DocumentSnapshot, DocumentError> {
        Ok(DocumentSnapshot {
            text: self.text()?,
            version: self.version,
            hash: self.hash(),
        })
    }

    pub fn read_range(&self, range: Range<usize>) -> Result<String, DocumentError> {
        String::from_utf8(self.table.read_bytes(range)?).map_err(|_| DocumentError::InvalidUtf8)
    }

    pub fn apply_edit(
        &mut self,
        range: Range<usize>,
        inserted: &str,
    ) -> Result<DocumentChange, DocumentError> {
        let removed = self.table.replace(range.clone(), inserted)?;
        self.version = self.version.saturating_add(1);
        Ok(DocumentChange {
            range,
            removed,
            inserted: inserted.to_owned(),
            version: self.version,
            hash: self.hash(),
        })
    }

    pub fn mark_saved(&mut self) {
        self.saved_version = self.version;
    }
}

#[cfg(test)]
mod tests {
    use super::{DocumentCore, DocumentError};

    #[test]
    fn applies_utf8_edits_without_cutting_grapheme_bytes() {
        let mut document = DocumentCore::new("你好🌱");
        let change = document.apply_edit(3..6, "世界").unwrap();
        assert_eq!(change.removed, "好");
        assert_eq!(change.inserted, "世界");
        assert_eq!(document.text().unwrap(), "你世界🌱");
        assert_eq!(document.version(), 1);
        assert_eq!(document.len_bytes(), "你世界🌱".len());
        assert_eq!(document.read_range(3..9).unwrap(), "世界");
    }

    #[test]
    fn rejects_invalid_utf8_boundaries_and_keeps_document_intact() {
        let mut document = DocumentCore::new("🌱abc");
        let before = document.snapshot().unwrap();
        assert_eq!(
            document.apply_edit(1..4, "x"),
            Err(DocumentError::InvalidRange)
        );
        assert_eq!(document.snapshot().unwrap(), before);
    }

    #[test]
    fn versions_dirty_state_and_sha256_are_stable() {
        let mut document = DocumentCore::new("hello");
        assert_eq!(document.version(), 0);
        assert!(!document.is_dirty());
        let first_hash = document.hash();
        assert_eq!(
            first_hash,
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );

        document.apply_edit(5..5, " world").unwrap();
        assert_eq!(document.version(), 1);
        assert!(document.is_dirty());
        assert_ne!(document.hash(), first_hash);
        document.mark_saved();
        assert!(!document.is_dirty());
    }

    #[test]
    fn change_ranges_and_snapshots_support_incremental_consumers() {
        let mut document = DocumentCore::new("one\ntwo\nthree");
        let first = document.apply_edit(4..7, "TWO").unwrap();
        assert_eq!(first.range, 4..7);
        assert_eq!(first.removed, "two");
        assert_eq!(document.snapshot().unwrap().text, "one\nTWO\nthree");
        let second = document.apply_edit(0..0, "# ").unwrap();
        assert_eq!(second.range, 0..0);
        assert_eq!(second.version, 2);
        assert_eq!(document.text().unwrap(), "# one\nTWO\nthree");
    }
}
