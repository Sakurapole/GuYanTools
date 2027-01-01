import type {
  MusicHistoryView,
  MusicSourceCollection,
  MusicSourceHistory,
  MusicSourceSong,
} from '@guyantools/plugin-sdk';

type Raw = Record<string, unknown>;
type Request = (path: string, params: Record<string, string | number>) => Promise<{ body: Raw }>;
type Parsers = {
  song: (value: unknown) => MusicSourceSong | null;
  playlist: (value: unknown) => MusicSourceCollection | null;
  album: (value: unknown) => MusicSourceCollection | null;
};
const object = (value: unknown): Raw =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {};
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
function count(value: unknown) {
  if (typeof value !== 'number' && !/^\d+$/.test(text(value))) return;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : undefined;
}
function timestamp(value: unknown) {
  const time = count(value);
  if (!time || time < 1e9) return;
  return time < 1e10 ? time * 1000 : time;
}
function invalid(): never {
  throw Object.assign(new Error('invalid-response'), { code: 'invalid-response' });
}
function duration(data: Raw) {
  const ms = count(data.listenTimeMs ?? data.durationMs ?? data.totalDurationMs);
  if (ms !== undefined) return Math.floor(ms / 1000);
  return count(
    data.listenSeconds ??
      data.listenTimeSec ??
      data.totalListenTime ??
      data.listenTime ??
      data.listenDuration ??
      data.totalDuration ??
      data.duration
  );
}

async function recent(
  request: Request,
  parse: Parsers,
  view: MusicHistoryView
): Promise<MusicSourceHistory> {
  const { body } = await request('/record/recent/' + view, { limit: 100 });
  const list = object(body.data).list ?? body.list;
  if (!Array.isArray(list)) return invalid();
  const rows: MusicSourceHistory['rows'] = [];
  for (const raw of list) {
    const entry = object(raw);
    const data = object(entry.data ?? entry);
    const playedAt = timestamp(entry.playTime);
    if (view === 'song') {
      const song = parse.song(data);
      if (song) rows.push({ song, playedAt, playCount: count(entry.playCount) });
    } else if (view === 'album' || view === 'playlist') {
      const collection = parse[view](data);
      if (collection) rows.push({ collection, playedAt });
    } else {
      const title = text(data.name ?? data.title ?? entry.resourceName);
      const subtitle = text(
        object(data.dj).nickname ?? object(data.radio).name ?? object(data.creator).nickname
      );
      const coverUrl = text(
        data.picUrl ?? data.coverUrl ?? data.coverImgUrl ?? entry.coverUrl
      ).replace(/^http:/, 'https:');
      if (title) rows.push({ title, subtitle, coverUrl, playedAt });
    }
  }
  return { rows };
}

function ranked(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const data = object(value);
  for (const key of [
    'list',
    'songList',
    'songs',
    'rankList',
    'playRankList',
    'songPlayRankList',
    'songPlayRank',
    'songRankList',
    'records',
    'topSongs',
    'songVos',
  ]) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

async function ranking(
  request: Request,
  parse: Parsers,
  list: unknown[],
  result: MusicSourceHistory
) {
  const records = list.slice(0, 300).map((raw) => {
    const item = object(raw);
    const info = object(item.songInfo ?? item.song ?? item.track ?? item.data ?? item);
    const id = count(info.id ?? item.songId ?? item.musicId ?? item.resourceId);
    const name = text(info.name ?? info.songName ?? item.songName);
    const song = parse.song({ ...info, id, name });
    return {
      song,
      id,
      name,
      playCount: count(item.playCount ?? item.listenCount ?? item.count),
      listenSeconds: count(item.listenSeconds ?? item.listenTimeSec),
    };
  });
  const missing = [...new Set(records.filter((row) => !row.song && row.id).map((row) => row.id))];
  const extra = new Map<string, MusicSourceSong>();
  // The rank endpoint may only supply song IDs and counts. Keep its ordering.
  for (let i = 0; i < missing.length; i += 30) {
    try {
      const { body } = await request('/song/detail', { ids: missing.slice(i, i + 30).join(',') });
      for (const raw of Array.isArray(body.songs) ? body.songs : []) {
        const song = parse.song(raw);
        if (song) extra.set(song.sourceSongId, song);
      }
    } catch {
      result.partial = true;
      break;
    }
  }
  for (const item of records) {
    const song = item.song ?? extra.get(String(item.id));
    if (song || item.name)
      result.rows.push({
        song,
        title: item.name,
        playCount: item.playCount,
        listenSeconds: item.listenSeconds,
      });
    else result.partial = true;
  }
}

export function createNeteaseHistory(request: Request, parse: Parsers) {
  return async (view: MusicHistoryView): Promise<MusicSourceHistory> => {
    if (['song', 'album', 'playlist', 'video', 'voice', 'dj'].includes(view))
      return recent(request, parse, view);
    const read = async (action: string, type?: string) => {
      const { body } = await request('/listen/data/' + action, type ? { type } : {});
      return body.data ?? body;
    };
    // Realtime totals and rank access can vary independently with membership.
    const calls =
      view === 'day'
        ? [read('today/song')]
        : view === 'total'
          ? [read('total')]
          : view === 'year'
            ? [read('year/report'), read('report', 'year')]
            : view === 'week' || view === 'month'
              ? [read('realtime/report', view), read('song/play/rank', view), read('report', view)]
              : invalid();
    const replies = await Promise.allSettled(calls);
    const ok = replies.flatMap((reply) => (reply.status === 'fulfilled' ? [reply.value] : []));
    if (!ok.length) throw (replies[0] as PromiseRejectedResult).reason;
    const result: MusicSourceHistory = { rows: [], partial: ok.length !== calls.length };
    const highlights = new Set<string>();
    let list: unknown[] = [];
    for (const value of ok) {
      const raw = object(value);
      const entries = ranked(value);
      if (!list.length && entries.length) list = entries;
      if (view === 'total') result.listenSeconds ??= count(value);
      for (const data of [
        raw,
        object(raw.report),
        object(raw.listenData),
        object(raw.summary),
        object(raw.totalData),
      ]) {
        result.listenSeconds ??= duration(data);
        result.durationText ??=
          text(data.durationText ?? data.listenTimeText ?? data.totalListenTimeStr) || undefined;
        result.listenCount ??= count(
          data.playCount ?? data.listenCount ?? data.totalPlayCount ?? data.songPlayCount
        );
        result.listenDays ??= count(data.listenDays ?? data.totalDays ?? data.days);
        const songCount = count(data.songCount ?? data.listenSongCount ?? data.totalSongCount);
        if (songCount !== undefined) highlights.add('听过 ' + songCount + ' 首歌');
        const artistCount = count(data.artistCount ?? data.singerCount);
        if (artistCount !== undefined) highlights.add('听过 ' + artistCount + ' 位歌手');
      }
    }
    result.highlights = [...highlights];
    await ranking(request, parse, list, result);
    return result;
  };
}
