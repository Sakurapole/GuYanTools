import type { MusicSourceSong } from '@guyantools/plugin-sdk';
import type { MusicHistory, MusicSourceHistory } from '@/contracts/music';
import { normalizeMusicSourceSong } from './music_source_registry';

const label = (value: unknown) =>
  typeof value === 'string' ? value.trim().slice(0, 512) || undefined : undefined;
const count = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
function cover(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // A malformed artwork URL should not invalidate an otherwise useful record.
  }
}

function historySong(song: MusicSourceSong) {
  const {
    sourceId,
    sourceSongId,
    title,
    artists,
    publicId,
    durationMs,
    album,
    availability,
    availabilityReason,
    lyricIds,
    sourceData,
  } = song;
  return normalizeMusicSourceSong({
    sourceId,
    sourceSongId,
    title,
    artists,
    publicId,
    durationMs,
    album,
    availability: availability ?? 'unknown',
    availabilityReason,
    lyricIds,
    sourceData,
    coverUrl: cover(song.coverUrl),
  });
}

export function normalizeHistory(sourceId: string, result: MusicSourceHistory): MusicHistory {
  if (!Array.isArray(result?.rows) || result.rows.length > 1000)
    throw new Error('invalid-response');
  const rows: MusicHistory['rows'] = [];
  for (const row of result.rows) {
    if (!row) continue;
    const playedAt = count(row.playedAt);
    const meta = {
      playedAt: playedAt && playedAt <= 8640000000000000 ? playedAt : undefined,
      playCount: count(row.playCount),
      listenSeconds: count(row.listenSeconds),
    };
    if (row.song) {
      if (row.song.sourceId === sourceId) rows.push({ ...meta, song: historySong(row.song) });
    } else if (row.collection) {
      const { id, kind, title, subtitle, coverUrl, trackCount, creator } = row.collection;
      if (
        row.collection.sourceId !== sourceId ||
        !['playlist', 'album'].includes(kind) ||
        typeof id !== 'string' ||
        !id.trim() ||
        id.length > 128 ||
        !label(title)
      )
        continue;
      rows.push({
        ...meta,
        collection: {
          sourceId,
          id,
          kind,
          title: label(title)!,
          subtitle: label(subtitle),
          creator: label(creator),
          coverUrl: cover(coverUrl),
          trackCount: count(trackCount),
        },
      });
    } else if (label(row.title)) {
      rows.push({
        ...meta,
        title: label(row.title),
        subtitle: label(row.subtitle),
        coverUrl: cover(row.coverUrl),
      });
    }
  }
  return {
    rows,
    listenSeconds: count(result.listenSeconds),
    durationText: label(result.durationText),
    listenCount: count(result.listenCount),
    listenDays: count(result.listenDays),
    partial: result.partial === true,
    highlights: Array.isArray(result.highlights)
      ? result.highlights
          .map(label)
          .filter((item): item is string => !!item)
          .slice(0, 6)
      : [],
  };
}
