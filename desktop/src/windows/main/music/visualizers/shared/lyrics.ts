import type { MusicLyricLine } from '@/contracts/music';

export interface GraphemeTiming {
  char: string;
  startTime: number;
  endTime: number;
  wordIndex: number;
}

export interface SegmentedToken {
  text: string;
  startTime: number;
  endTime: number;
  space: boolean;
}

export interface LyricParagraph {
  startIndex: number;
  endIndex: number;
  startTime: number;
  endTime: number;
  isChorus: boolean;
}

type SegmenterLike = {
  segment(input: string): Iterable<{ segment: string; isWordLike?: boolean }>;
};

type IntlWithSegmenter = typeof Intl & {
  Segmenter?: new (
    locale?: string | string[],
    options?: { granularity: 'grapheme' | 'word' }
  ) => SegmenterLike;
};

const graphemeSegmenter: SegmenterLike | null = (() => {
  const Ctor = (Intl as IntlWithSegmenter).Segmenter;
  if (!Ctor) return null;
  try {
    return new Ctor(undefined, { granularity: 'grapheme' });
  } catch {
    return null;
  }
})();

const wordSegmenter: SegmenterLike | null = (() => {
  const Ctor = (Intl as IntlWithSegmenter).Segmenter;
  if (!Ctor) return null;
  try {
    return new Ctor(undefined, { granularity: 'word' });
  } catch {
    return null;
  }
})();

const STICKY_PUNCT = /^[,.!?;:)\]}>、。！？；：，）》」』】…—·～~]+$/u;
const HAS_CONTENT = /[\p{L}\p{N}]/u;

/** Splits text into user-perceived grapheme clusters. */
export function splitGraphemes(text: string): string[] {
  if (!text) return [];
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(text), (item) => item.segment);
  }
  return Array.from(text);
}

/** Resolves the effective end time for a lyric line. */
export function getLineEndTime(
  lines: readonly MusicLyricLine[],
  index: number,
  duration: number
): number {
  const line = lines[index];
  if (!line) return 0;
  if (typeof line.endTime === 'number' && Number.isFinite(line.endTime) && line.endTime > line.startTime) {
    return line.endTime;
  }
  const next = lines[index + 1];
  if (next && Number.isFinite(next.startTime) && next.startTime > line.startTime) {
    return next.startTime;
  }
  if (Number.isFinite(duration) && duration > line.startTime) {
    return Math.min(duration, line.startTime + 6);
  }
  return line.startTime + 4;
}

/** Finds the index of the last line whose startTime is at or before seconds. */
export function findActiveLineIndex(lines: readonly MusicLyricLine[], seconds: number): number {
  if (!lines.length || !Number.isFinite(seconds)) return -1;
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].startTime <= seconds) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

/** Returns true when a lyric string contains only whitespace or punctuation/symbols. */
export function isInterludeText(text: string): boolean {
  return !HAS_CONTENT.test(text.trim());
}

/** Builds per-grapheme start and end timestamps for a lyric line. */
export function buildGraphemeTimeline(
  line: MusicLyricLine,
  fallbackEnd: number
): GraphemeTiming[] {
  const start = Number.isFinite(line.startTime) ? line.startTime : 0;
  const end = Math.max(
    start + 0.08,
    typeof line.endTime === 'number' && Number.isFinite(line.endTime) ? line.endTime : fallbackEnd
  );

  if (line.words && line.words.length > 0) {
    const out: GraphemeTiming[] = [];
    line.words.forEach((word, wordIndex) => {
      const chars = splitGraphemes(word.text);
      if (!chars.length) return;
      const ws = Number.isFinite(word.startTime) ? word.startTime : start;
      const we = Math.max(ws + 0.02, Number.isFinite(word.endTime) ? word.endTime : ws + 0.2);
      const step = (we - ws) / chars.length;
      chars.forEach((char, idx) => {
        out.push({
          char,
          startTime: ws + idx * step,
          endTime: ws + (idx + 1) * step,
          wordIndex,
        });
      });
    });
    if (out.length > 0) return out;
  }

  const chars = splitGraphemes(line.fullText);
  if (!chars.length) return [];
  const step = (end - start) / chars.length;
  return chars.map((char, idx) => ({
    char,
    startTime: start + idx * step,
    endTime: start + (idx + 1) * step,
    wordIndex: idx,
  }));
}

/** Segments a lyric line into timed words with sticky trailing punctuation. */
export function segmentLyricWords(
  line: MusicLyricLine,
  fallbackEnd: number
): SegmentedToken[] {
  const text = line.fullText;
  if (!text) return [];
  const timeline = buildGraphemeTimeline(line, fallbackEnd);
  const start = Number.isFinite(line.startTime) ? line.startTime : 0;
  const end = Math.max(start + 0.1, fallbackEnd);

  const rawPieces: string[] = wordSegmenter
    ? Array.from(wordSegmenter.segment(text), (item) => item.segment)
    : (text.match(/\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu) ?? [text]);

  const merged: Array<{ text: string; space: boolean }> = [];
  for (const piece of rawPieces) {
    const space = /^\s+$/u.test(piece);
    if (!space && STICKY_PUNCT.test(piece) && merged.length > 0 && !merged[merged.length - 1].space) {
      merged[merged.length - 1].text += piece;
    } else {
      merged.push({ text: piece, space });
    }
  }

  const totalChars = Math.max(1, timeline.length);
  let cursor = 0;
  return merged.map((piece) => {
    const len = splitGraphemes(piece.text).length;
    const fromIdx = Math.min(totalChars - 1, cursor);
    const toIdx = Math.min(totalChars - 1, cursor + Math.max(1, len) - 1);
    cursor += len;
    const t0 = timeline[fromIdx]?.startTime ?? start;
    const t1 = Math.max(t0 + 0.04, timeline[toIdx]?.endTime ?? end);
    return {
      text: piece.text,
      startTime: t0,
      endTime: t1,
      space: piece.space,
    };
  });
}

/** Groups lyric lines into structural paragraphs and marks repeated lines as chorus. */
export function groupParagraphs(
  lines: readonly MusicLyricLine[],
  duration: number
): LyricParagraph[] {
  if (!lines.length) return [];

  const textCounts = new Map<string, number>();
  for (const line of lines) {
    const key = line.fullText.trim().toLowerCase();
    if (!key || isInterludeText(key)) continue;
    textCounts.set(key, (textCounts.get(key) ?? 0) + 1);
  }

  const paragraphs: LyricParagraph[] = [];
  let startIndex = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const lineEnd = getLineEndTime(lines, i, duration);
    const next = lines[i + 1];
    const gap = next ? next.startTime - lineEnd : 0;
    const length = i - startIndex + 1;
    const isLast = i === lines.length - 1;
    if (isLast || gap >= 3.0 || length >= 8) {
      let repeated = 0;
      let total = 0;
      for (let j = startIndex; j <= i; j += 1) {
        const key = lines[j].fullText.trim().toLowerCase();
        if (!key || isInterludeText(key)) continue;
        total += 1;
        if ((textCounts.get(key) ?? 0) >= 2) repeated += 1;
      }
      paragraphs.push({
        startIndex,
        endIndex: i,
        startTime: lines[startIndex].startTime,
        endTime: lineEnd,
        isChorus: total > 0 && repeated / total >= 0.45,
      });
      startIndex = i + 1;
    }
  }

  return paragraphs;
}
