import type { MusicLyricLine, MusicLyrics } from '@guyantools/plugin-sdk';
import { sourceId, text } from './metadata.ts';

function timedLines(value: string) {
  const lines = new Map<number, string>();
  const offset = Number(value.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0);
  for (const row of value.split(/\r?\n/)) {
    const tags = [...row.matchAll(/\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
    const content = row.slice((tags.at(-1)?.index ?? 0) + (tags.at(-1)?.[0].length ?? 0)).trim();
    if (!content) continue;
    for (const tag of tags) {
      const ms =
        (Number(tag[1]) * 60 + Number(tag[2])) * 1000 + Number((tag[3] ?? '').padEnd(3, '0'));
      const time = Math.max(0, ms + offset);
      if (Number.isSafeInteger(time)) lines.set(time, content);
    }
  }
  return lines;
}

function translation(input: unknown) {
  const value = text(input);
  if (!value || value.includes('[')) return value;
  // The QQ endpoint sends its original translation in base64 and its fallback as LRC.
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0)));
  } catch {
    return '';
  }
}

export function parseLyrics(lyric: unknown, trans: unknown): MusicLyrics | null {
  const original = timedLines(text(lyric));
  if (!original.size) return null;
  const translated = timedLines(translation(trans));
  const lines: MusicLyricLine[] = [...original]
    .sort(([a], [b]) => a - b)
    .map(([startTime, fullText]) => ({
      startTime,
      fullText,
      ...(translated.has(startTime) && { translation: translated.get(startTime) }),
    }));
  return { sourceId, format: 'lrc', lines };
}
