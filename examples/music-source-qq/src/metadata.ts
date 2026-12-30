import type { MusicSourceSong, MusicSourceCollection } from '@guyantools/plugin-sdk';

export const sourceId = 'qqmusic';
export type Raw = Record<string, unknown>;

// The SDK sends error.code across the source runtime boundary.
export class SourceError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export function record(input: unknown): Raw {
  return input && typeof input === 'object' && !Array.isArray(input) ? (input as Raw) : {};
}

export function array(input: unknown): unknown[] {
  if (!Array.isArray(input)) throw new SourceError('invalid-response');
  return input;
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function mid(value: unknown): string {
  const id = text(value);
  return /^[A-Za-z0-9]{1,64}$/.test(id) ? id : '';
}

export function count(value: unknown): number | undefined {
  const n = Number(value);
  return value !== null && value !== '' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

export function cover(input: unknown): string | undefined {
  const value = text(input)
    .replace(/^\/\//, 'https://')
    .replace(/^http:\/\//, 'https://');
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    return;
  }
}

function albumCover(albumMid: string) {
  return albumMid
    ? 'https://y.gtimg.cn/music/photo_new/T002R300x300M000' + albumMid + '.jpg'
    : undefined;
}

export function normalizeSong(raw: unknown): MusicSourceSong | null {
  const item = record(raw);
  const songMid = mid(item.mid ?? item.songmid);
  const title = text(item.title ?? item.name ?? item.songname);
  if (!songMid || !title || title.length > 1024) return null;
  const songId = count(item.id ?? item.songid);
  const mediaMid = mid(record(item.file).media_mid ?? item.strMediaMid);
  const album = record(item.album);
  const albumMid = mid(album.mid ?? item.albummid);
  const albumName = text(album.name ?? album.title ?? item.albumname);
  const coverUrl = cover(album.picUrl) ?? albumCover(albumMid);
  const artists = Array.isArray(item.singer)
    ? item.singer.map(record).flatMap((artist) => {
        const name = text(artist.name);
        const id = mid(artist.mid);
        return name ? [{ name, ...(id && { id }) }] : [];
      })
    : [];
  const seconds = count(item.interval);
  const takenDown = (Number(record(item.action).switch ?? item.switch) & 0x8000000) !== 0;
  return {
    sourceId,
    sourceSongId: songMid,
    ...(songId && { publicId: String(songId) }),
    title,
    artists,
    ...(albumName && { album: { name: albumName, ...(albumMid && { id: albumMid }), coverUrl } }),
    ...(coverUrl && { coverUrl }),
    ...(seconds && { durationMs: seconds * 1000 }),
    lyricIds: { qq: songMid },
    ...(mediaMid && { sourceData: { mediaMid } }),
    ...(takenDown
      ? { availability: 'unavailable', availabilityReason: 'taken-down' }
      : { availability: 'unknown' }),
  };
}

export function songs(items: unknown[]): MusicSourceSong[] {
  return items.map(normalizeSong).filter((item): item is MusicSourceSong => item !== null);
}

export function normalizeCollection(
  raw: unknown,
  kind: 'album' | 'playlist'
): MusicSourceCollection | null {
  const item = record(raw);
  const album = kind === 'album';
  const title = text(
    item.dirName ?? item.dissname ?? item.title ?? item.name ?? item.albumName ?? item.albumname
  );
  const tid = count(item.tid ?? item.dissid ?? item.id);
  const dir = count(item.dirId ?? item.dirid);
  const id = album
    ? mid(item.mid ?? item.albumMID ?? item.albumMid ?? item.albummid)
    : item.dirName && dir !== undefined
      ? 'owned-' + dir + '-' + (tid ?? 0)
      : tid
        ? String(tid)
        : '';
  if (!id || !title) return null;
  const creator =
    text(record(item.creator).nick ?? item.singerName ?? item.singername) ||
    (Array.isArray(item.singers)
      ? item.singers
          .map((singer) => text(record(singer).name))
          .filter(Boolean)
          .join(' / ')
      : '');
  const trackCount = count(item.songnum ?? item.songNum ?? item.trackCount ?? item.total_song_num);
  const coverUrl =
    cover(
      item.picurl ??
        item.picUrl ??
        item.bigpicUrl ??
        item.coverUrl ??
        item.albumPic ??
        item.pic ??
        item.logo
    ) ?? (album ? albumCover(id) : undefined);
  const writable =
    !album &&
    id.startsWith('owned-') &&
    tid &&
    dir &&
    dir < 200 &&
    (item.dirType === undefined || item.dirType === 0);
  return {
    id,
    sourceId,
    kind,
    title,
    creator,
    trackCount,
    coverUrl,
    description: text(item.desc),
    ...(writable && { writable: true }),
  };
}
