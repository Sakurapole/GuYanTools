import type { MusicHistoryView, MusicSourceHistory } from '@guyantools/plugin-sdk';
import {
  array,
  count,
  cover,
  normalizeCollection,
  normalizeSong,
  record,
  text,
  SourceError,
} from './metadata.ts';
import type { Request } from './qq.ts';

function timestamp(value: unknown) {
  const time = count(value);
  if (!time || time < 1e9) return;
  return time < 1e10 ? time * 1000 : time;
}

export async function qqHistory(
  request: Request,
  view: MusicHistoryView
): Promise<MusicSourceHistory> {
  const result: MusicSourceHistory = { rows: [] };
  if (['day', 'week', 'month', 'year'].includes(view)) {
    const [report, rank] = await Promise.allSettled([
      request('/user/listening-report', { range: view }),
      request('/user/listening-rank', { range: view }),
    ]);
    if (report.status === 'rejected' && rank.status === 'rejected') throw report.reason;
    result.partial = report.status !== 'fulfilled' || rank.status !== 'fulfilled';
    if (report.status === 'fulfilled') {
      const data = report.value;
      result.listenSeconds = count(data.listenSeconds);
      result.listenCount = count(data.listenCount);
      result.highlights = (Array.isArray(data.highlights) ? data.highlights : [])
        .map(record)
        .map((row) => [text(row.title), text(row.subtitle)].filter(Boolean).join(' · '))
        .filter(Boolean);
    }
    if (rank.status === 'fulfilled') {
      for (const item of array(rank.value.items).map(record)) {
        const song = normalizeSong(item.track);
        if (song) result.rows.push({ song, playCount: count(item.listenCount) });
      }
      // The provider's default year rank is the previous completed calendar year.
      if (view === 'year' && result.rows.length)
        result.highlights = ['歌曲排行来自上一完整年度', ...(result.highlights ?? [])];
    }
    return result;
  }
  if (!['song', 'album', 'playlist', 'radio', 'mv'].includes(view))
    throw new SourceError('invalid-response');
  const body = await request('/user/recent-plays', { type: view });
  for (const entry of array(body.items).map(record)) {
    const playedAt = timestamp(entry.lastTime);
    if (view === 'song') {
      const song = normalizeSong(entry.song);
      if (song) result.rows.push({ song, playedAt, playCount: count(entry.listenCount) });
      continue;
    }
    if (view === 'album' || view === 'playlist') {
      // Recent QQ albums without a MID can be shown but cannot be opened by the album API.
      const collection = normalizeCollection(
        {
          ...entry,
          coverUrl: entry.cover,
          trackCount: entry.songCount,
          creator: { nick: text(entry.creator) },
        },
        view
      );
      if (collection) {
        result.rows.push({ collection, playedAt });
        continue;
      }
    }
    const title = text(entry.name);
    const singers = Array.isArray(entry.singers)
      ? entry.singers
          .map(record)
          .map((singer) => text(singer.name))
          .filter(Boolean)
          .join(' / ')
      : '';
    if (title)
      result.rows.push({
        title,
        playedAt,
        subtitle: singers || text(entry.singerName) || text(entry.creator),
        coverUrl: cover(entry.cover),
      });
  }
  return result;
}
