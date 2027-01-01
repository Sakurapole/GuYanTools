import type {
  MusicAudioDescriptor,
  MusicComment,
  MusicAudioQuality,
  MusicLyricLine,
  MusicLyricsResult,
  MusicPage,
  MusicPageRequest,
  MusicPlaybackReport,
  MusicSourceCollection,
  MusicSourceCollectionDetail,
  MusicSourceCollectionKind,
  MusicSourceDefinition,
  MusicSourceSection,
  MusicSourceSong,
  PluginRuntimeApi,
} from '@guyantools/plugin-sdk';

import { createNeteaseHistory } from './history.ts';

type Raw = Record<string, unknown>;
const record = (value: unknown): value is Raw =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const numericId = (id: unknown) => (/^(?:[1-9]\d*)$/.test(String(id)) ? String(id) : undefined);
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const httpsUrl = (value: unknown) => {
  const normalized = text(value).replace(/^http:/, 'https:');
  return /^https:\/\/[^/]+/.test(normalized) ? normalized : undefined;
};

const SET_COOKIE_ATTRIBUTES = new Set([
  'max-age',
  'expires',
  'path',
  'domain',
  'samesite',
  'secure',
  'httponly',
  'priority',
  'partitioned',
]);

function sanitizeCookie(raw: string): string {
  const entries = new Map<string, string>();
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key || !value || SET_COOKIE_ATTRIBUTES.has(key.toLowerCase())) continue;
    entries.set(key, value);
  }
  if (entries.has('MUSIC_U')) entries.delete('MUSIC_A');
  return Array.from(entries, ([key, value]) => `${key}=${value}`).join('; ');
}

function failure(code: string): never {
  throw Object.assign(new Error(code), { code });
}

function baseUrl(input: unknown, allowLocal: boolean) {
  let url: URL;
  try {
    url = new URL(text(input));
  } catch {
    return failure('NETEASE_API_BASE_INVALID');
  }
  const local = url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port && allowLocal;
  if (
    (!local && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return failure('NETEASE_API_BASE_INVALID');
  return url.href.replace(/\/+$/, '');
}

function normalizeSong(raw: unknown): MusicSourceSong | null {
  if (!record(raw)) return null;
  const id = numericId(raw.id);
  const title = text(raw.name);
  if (!id || !title) return null;
  const people = raw.ar ?? raw.artists;
  const artists = Array.isArray(people)
    ? people
        .filter(record)
        .filter((artist) => text(artist.name))
        .map((artist) => ({ id: numericId(artist.id), name: text(artist.name) }))
    : [];
  const album = raw.al ?? raw.album;
  const duration = Number(raw.dt ?? raw.duration);
  const coverUrl = record(album) ? httpsUrl(album.picUrl) : httpsUrl(raw.picUrl);
  const removed = Number(raw.status) < 0 || (record(raw.privilege) && Number(raw.privilege.st) < 0);
  return {
    sourceId: 'netease',
    sourceSongId: id,
    title,
    artists,
    ...(coverUrl ? { coverUrl } : {}),
    ...(record(album) && text(album.name)
      ? {
          album: {
            id: numericId(album.id),
            name: text(album.name),
            ...(coverUrl ? { coverUrl } : {}),
          },
        }
      : {}),
    ...(Number.isFinite(duration) && duration > 0 ? { durationMs: duration } : {}),
    availability: removed ? 'unavailable' : 'unknown',
    ...(removed ? { availabilityReason: 'taken-down' } : {}),
  };
}

function normalizeCloudSong(raw: unknown): MusicSourceSong | null {
  if (!record(raw)) return null;
  const simple = normalizeSong(raw.simpleSong);
  const id = simple?.sourceSongId ?? numericId(raw.songId);
  const title = text(raw.songName) || simple?.title || text(raw.fileName);
  if (!id || !title) return null;
  const artistName = text(raw.artist);
  const artists =
    simple?.artists.length
      ? simple.artists
      : artistName
        ? [{ name: artistName }]
        : [];
  const albumName = text(raw.album) || simple?.album?.name || '';
  const coverUrl = simple?.coverUrl ?? httpsUrl(raw.coverUrl);
  return {
    sourceId: 'netease',
    sourceSongId: id,
    title,
    artists,
    ...(coverUrl ? { coverUrl } : {}),
    ...(albumName
      ? { album: { id: simple?.album?.id, name: albumName, ...(coverUrl ? { coverUrl } : {}) } }
      : {}),
    ...(simple?.durationMs ? { durationMs: simple.durationMs } : {}),
    availability: 'unknown',
  };
}

function normalizePlaylist(
  raw: unknown,
  fallbackKind: MusicSourceCollectionKind = 'playlist',
  creatorFallback?: string,
  accountId?: string
): MusicSourceCollection | null {
  if (!record(raw)) return null;
  const id = numericId(raw.id);
  const title = text(raw.name);
  if (!id || !title) return null;
  const creatorObj = record(raw.creator) ? raw.creator : undefined;
  const creator = text(creatorObj?.nickname) || creatorFallback;
  const specialType = Number(raw.specialType);
  const kind: MusicSourceCollectionKind =
    specialType === 5 && fallbackKind === 'playlist' ? 'favorites' : fallbackKind;
  const count = Number(raw.trackCount ?? raw.playCount);
  const trackCount = Number.isFinite(Number(raw.trackCount)) ? Number(raw.trackCount) : undefined;
  const coverUrl = httpsUrl(raw.coverImgUrl ?? raw.picUrl);
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map(text).filter(Boolean).slice(0, 8)
    : [];
  return {
    id,
    sourceId: 'netease',
    kind,
    title,
    ...(accountId &&
    kind === 'playlist' &&
    raw.subscribed !== true &&
    numericId(raw.userId ?? creatorObj?.userId) === accountId
      ? { writable: true }
      : {}),
    ...(creator
      ? { subtitle: creator, creator }
      : Number.isFinite(count)
        ? { subtitle: '网易云' }
        : {}),
    ...(text(raw.description ?? raw.copywriter)
      ? { description: text(raw.description ?? raw.copywriter) }
      : {}),
    ...(coverUrl ? { coverUrl } : {}),
    ...(trackCount !== undefined ? { trackCount } : {}),
    ...(tags.length ? { tags } : {}),
  };
}

function normalizeAlbum(raw: unknown): MusicSourceCollection | null {
  if (!record(raw)) return null;
  const id = numericId(raw.id);
  const title = text(raw.name);
  if (!id || !title) return null;
  const artists = Array.isArray(raw.artists)
    ? raw.artists.filter(record).map((artist) => text(artist.name)).filter(Boolean)
    : [];
  const artistName = record(raw.artist) ? text(raw.artist.name) : '';
  const creator = artists.join(' / ') || artistName || '网易云专辑';
  const coverUrl = httpsUrl(raw.picUrl ?? raw.blurPicUrl);
  const trackCount = Number.isFinite(Number(raw.size)) ? Number(raw.size) : undefined;
  return {
    id,
    sourceId: 'netease',
    kind: 'album',
    title,
    subtitle: creator,
    creator,
    ...(coverUrl ? { coverUrl } : {}),
    ...(trackCount !== undefined ? { trackCount } : {}),
    tags: ['专辑'],
  };
}

function parseLrc(value: string): MusicLyricLine[] {
  return value
    .split(/\r?\n/)
    .flatMap((line) => {
      const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      const fullText = line.slice(line.lastIndexOf(']') + 1).trim();
      return fullText
        ? stamps.map((stamp) => ({
            startTime: Number(stamp[1]) * 60 + Number(stamp[2]),
            fullText,
          }))
        : [];
    })
    .sort((a, b) => a.startTime - b.startTime);
}

function parseYrc(value: string): MusicLyricLine[] {
  return value
    .split(/\r?\n/)
    .flatMap((raw) => {
      const line = /^\[(\d+),(\d+)\](.*)$/.exec(raw);
      if (!line) return [];
      const start = Number(line[1]);
      const end = start + Number(line[2]);
      const segments = [...line[3].matchAll(/\((\d+),(\d+),\d+\)(.*?)(?=\(\d+,\d+,\d+\)|$)/g)];
      // NetEase word timestamps are absolute. Some relays rebase every line at zero.
      const offset = Number(segments[0]?.[1]) < start ? start : 0;
      const words = segments.flatMap((segment) => {
        const from = offset + Number(segment[1]);
        const to = Math.min(end, from + Number(segment[2]));
        if (!segment[3] || from < start || from >= to) return [];
        return [{ text: segment[3], startTime: from / 1000, endTime: to / 1000 }];
      });
      const fullText = words.map((word) => word.text).join('');
      return fullText.trim()
        ? [{ startTime: start / 1000, endTime: end / 1000, words, fullText }]
        : [];
    })
    .sort((a, b) => a.startTime - b.startTime);
}

function lyrics(body: Raw): MusicLyricsResult | null {
  const field = (key: string) => {
    const part = body[key];
    return record(part) ? text(part.lyric) : '';
  };
  if (body.pureMusic || body.nolyric) return { lines: [], isPureMusic: true };
  const words = parseYrc(field('yrc'));
  const lines = words.length ? words : parseLrc(field('lrc'));
  if (!lines.length) return null;
  for (const [key, value] of [
    ['translation', field('ytlrc') || field('tlyric')],
    ['romanization', field('yromalrc') || field('romalrc')],
  ] as const) {
    const timed = parseLrc(value);
    let i = 0;
    for (const line of lines) {
      while (i < timed.length && timed[i].startTime < line.startTime - 0.35) i++;
      if (timed[i] && Math.abs(timed[i].startTime - line.startTime) <= 0.35)
        line[key] = timed[i++].fullText;
    }
  }
  return { format: words.length ? 'yrc' : 'lrc', lines };
}

function extractAccount(body: Raw): { accountId?: string; nickname?: string; avatarUrl?: string } {
  const root = record(body.data) ? body.data : body;
  const profile = record(root.profile) ? root.profile : undefined;
  const account = record(root.account) ? root.account : undefined;
  const accountId = numericId(account?.id ?? profile?.userId ?? root.id);
  const nickname = text(profile?.nickname ?? root.nickname);
  const avatarUrl = httpsUrl(profile?.avatarUrl ?? root.avatarUrl);
  return {
    ...(accountId ? { accountId } : {}),
    ...(nickname ? { nickname } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
  };
}

export function createNeteaseSource(
  api: PluginRuntimeApi,
  signal: AbortSignal
): MusicSourceDefinition {
  let cachedAccountId: string | undefined;
  const reportedSessions = new Map<string, { started?: boolean; scrobbled?: boolean }>();

  let currentSessionId: string | undefined;
  let recentCheck: ReturnType<typeof setTimeout> | undefined;

  function cancelRecentCheck() {
    currentSessionId = undefined;
    clearTimeout(recentCheck);
    recentCheck = undefined;
  }
  signal.addEventListener('abort', cancelRecentCheck, { once: true });

  function getSessionRecord(sessionId: string) {
    let record = reportedSessions.get(sessionId);
    if (!record) {
      if (reportedSessions.size >= 200) {
        const oldest = reportedSessions.keys().next().value;
        if (oldest !== undefined) reportedSessions.delete(oldest);
      }
      record = {};
      reportedSessions.set(sessionId, record);
    }
    return record;
  }

  async function request(
    path: string,
    params: Record<string, string | number>,
    payload?: Record<string, string | number>
  ): Promise<{ body: Raw; origin: string }> {
    signal.throwIfAborted();
    const settings = await api.settings.list();
    const local = settings.allowLocalApi === true;
    const base = baseUrl(settings.apiBase, local);
    const media = path === '/song/url/v1';
    const server = media && text(settings.mediaBase) ? baseUrl(settings.mediaBase, local) : base;
    const url = new URL(server + path);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
    const savedOrigin = await api.secrets.get('netease.cookie.origin');
    const savedCookie = await api.secrets.get('netease.cookie');
    const isLoopback = url.protocol === 'http:' && url.hostname === '127.0.0.1' && local;
    const savedLoopback =
      savedOrigin === 'loopback' ||
      (typeof savedOrigin === 'string' && savedOrigin.startsWith('http://127.0.0.1:'));
    const allowCredential =
      Boolean(savedCookie) &&
      ((url.protocol === 'https:' && savedOrigin === url.origin) || (isLoopback && savedLoopback));
    const write = !!payload || path === '/like' || path === '/playlist/tracks';
    const personal =
      path.startsWith('/record/recent/') ||
      path.startsWith('/listen/data/') ||
      [
        '/user/cloud',
        '/recommend/songs',
        '/recommend/resource',
        '/playmode/intelligence/list',
      ].includes(path);
    if ((write || personal) && !allowCredential) return failure('auth-required');
    signal.throwIfAborted();
    const reply = await api.network
      .fetch({
        url: url.href,
        ...(write && { method: 'POST' as const }),
        ...(payload && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
        responseType: 'json',
        timeoutMs: 9000,
        maxBytes: 6 * 1024 * 1024,
        ...(allowCredential
          ? {
              credential: {
                secretKey: 'netease.cookie',
                allowedOrigins: [url.origin],
                headerName: 'Cookie' as const,
              },
            }
          : {}),
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        return failure(message.includes('PRIVATE_DENIED') ? 'MUSIC_API_PRIVATE_DENIED' : 'network');
      });
    signal.throwIfAborted();
    const body = reply.body;
    const code = reply.status === 200 && record(body) ? Number(body.code ?? 200) : reply.status;
    const authPath =
      path.startsWith('/login/') || path === '/user/account' || path === '/logout';
    if (authPath) {
      if (!record(body)) return failure('invalid-response');
      return { body, origin: url.origin };
    }
    if (code === 429) return failure('rate-limited');
    if ([301, 401, 403].includes(code)) return failure('auth-required');
    if (write && (code !== 200 || (payload && (!record(body) || body.code !== 200))))
      return failure('MUSIC_SOURCE_WRITE_FAILED');
    if (code === 404 && path === '/lyric/new') return request('/lyric', params);
    if (code >= 500) return failure('network');
    if (code !== 200 || !record(body)) return failure('invalid-response');
    return { body, origin: url.origin };
  }

  // A delayed cloud refresh can replace a fresh record with the previous listen.
  // Check once even if paused. Never retry a ranking report or move another song down.
  async function checkRecentPlay(sessionId: string, id: string, sourceid: string, startedAt: number) {
    if (currentSessionId !== sessionId || signal.aborted) return;
    const { body } = await request('/record/recent/song', { limit: 1 });
    if (currentSessionId !== sessionId || signal.aborted) return;
    const data = record(body.data) ? body.data : body;
    const first = Array.isArray(data.list) ? data.list[0] : undefined;
    if (!record(first)) return;
    const songId = numericId(first.resourceId ?? (record(first.data) ? first.data.id : undefined));
    const playTime = Number(first.playTime);
    if (songId !== id || !Number.isSafeInteger(playTime)) return;
    // Accept Unix timestamps only. A missing value or a progress counter is not a date.
    const playedAt = playTime >= 1e9 && playTime < 1e10 ? playTime * 1000 : playTime;
    if (playedAt < 1e12) return;
    if (playedAt < startedAt - 60_000) {
      await request('/scrobble', { id, sourceid, startedAt, time: 0 });
    }
  }

  async function reportStart(sessionId: string, id: string, sourceid: string, startedAt: number) {
    const { body } = await request('/scrobble', { id, sourceid, startedAt, time: 0 });
    // Older or third-party APIs may send playend too. Never replay those requests.
    if (body.startOnly !== true || currentSessionId !== sessionId || signal.aborted) return;
    recentCheck = setTimeout(() => {
      recentCheck = undefined;
      void checkRecentPlay(sessionId, id, sourceid, startedAt).catch(() => undefined);
    }, 45_000);
  }

  async function resolveCurrentAccountId(): Promise<string> {
    if (cachedAccountId) return cachedAccountId;
    const cookie = await api.secrets.get('netease.cookie');
    if (!cookie) return failure('auth-required');
    const statusReply = await request('/login/status', {});
    let info = extractAccount(statusReply.body);
    if (!info.accountId) {
      const accountReply = await request('/user/account', {});
      info = extractAccount(accountReply.body);
    }
    if (!info.accountId) return failure('auth-required');
    cachedAccountId = info.accountId;
    return info.accountId;
  }

  const getHistory = createNeteaseHistory(request, {
    song: normalizeSong,
    playlist: normalizePlaylist,
    album: normalizeAlbum,
  });

  async function fetchRecentSongs(): Promise<MusicSourceSong[]> {
    const { rows } = await getHistory('song');
    return rows.flatMap((row) => (row.song ? [row.song] : []));
  }

  async function fetchCloudSongs(
    limit: number,
    offset: number
  ): Promise<MusicSourceCollectionDetail> {
    const { body } = await request('/user/cloud', { limit: Math.min(200, limit), offset });
    if (!Array.isArray(body.data)) return failure('invalid-response');
    const items = body.data
      .map(normalizeCloudSong)
      .filter((song): song is MusicSourceSong => !!song);
    const nextOffset = offset + body.data.length;
    const count = Number(body.count);
    const total = Number.isSafeInteger(count) && count >= nextOffset ? count : undefined;
    return {
      collection: {
        id: 'netease-cloud',
        sourceId: 'netease',
        kind: 'cloud',
        title: '音乐云盘',
        subtitle: '网易云音乐',
        tags: ['云盘'],
        coverUrl: items.find((song) => song.coverUrl)?.coverUrl,
        trackCount: total,
      },
      items,
      total,
      nextOffset,
      hasMore:
        nextOffset > offset &&
        (body.hasMore === true ||
          body.more === true ||
          (total !== undefined && nextOffset < total)),
    };
  }

  async function fetchDailySongs(): Promise<MusicSourceSong[]> {
    const { body } = await request('/recommend/songs', {});
    const data = record(body.data) ? body.data : body;
    const rows = data.dailySongs ?? body.recommend;
    if (!Array.isArray(rows)) return failure('invalid-response');
    return rows.map(normalizeSong).filter((song): song is MusicSourceSong => Boolean(song));
  }

  function personalCollection(kind: 'daily' | 'heart'): MusicSourceCollection {
    return {
      id: 'netease-' + kind,
      sourceId: 'netease',
      kind,
      title: kind === 'heart' ? '心动模式' : '日推歌曲',
      subtitle: kind === 'heart' ? '网易云音乐 · 我喜欢的音乐' : '网易云音乐 · 每日推荐',
    };
  }

  let nextSeed = 0;
  async function heartSongs(limit: number) {
    const uid = await resolveCurrentAccountId();
    const { body: library } = await request('/user/playlist', { uid, limit: 50, offset: 0 });
    if (!Array.isArray(library.playlist)) return failure('invalid-response');
    const favorite = library.playlist.find((row) => record(row) && Number(row.specialType) === 5);
    const pid = numericId(favorite?.id);
    if (!pid) return failure('MUSIC_HEART_NO_FAVORITES');
    const { body: likes } = await request('/likelist', { uid });
    if (!Array.isArray(likes.ids)) return failure('invalid-response');
    const seeds = likes.ids.map(numericId).filter((id): id is string => !!id);
    if (!seeds.length) return failure('MUSIC_HEART_NO_FAVORITES');
    const id = seeds[nextSeed++ % seeds.length];
    const count = Math.min(30, limit);
    const { body } = await request('/playmode/intelligence/list', { id, pid, sid: id, count });
    if (!Array.isArray(body.data)) return failure('invalid-response');
    const tracks = new Map<string, MusicSourceSong | null>();
    for (const row of body.data) {
      if (!record(row)) continue;
      const song = normalizeSong(row.songInfo ?? row.song ?? row);
      const key = song?.sourceSongId ?? numericId(row.id);
      if (key && (!tracks.has(key) || song)) tracks.set(key, song);
      if (tracks.size === count) break;
    }
    const missing = [...tracks].filter(([, song]) => !song).map(([key]) => key);
    if (missing.length) {
      const { body: details } = await request('/song/detail', { ids: missing.join(',') });
      if (!Array.isArray(details.songs)) return failure('invalid-response');
      for (const raw of details.songs) {
        const song = normalizeSong(raw);
        if (song && tracks.has(song.sourceSongId)) tracks.set(song.sourceSongId, song);
      }
    }
    const songs = [...tracks.values()].filter((song): song is MusicSourceSong => !!song);
    if (!songs.length && body.data.length) return failure('invalid-response');
    return songs;
  }

  return {
    id: 'netease',
    displayName: '网易云音乐',
    shortName: '网易云',
    capabilities: [
      'search',
      'songs',
      'playback.audio',
      'lyrics',
      'covers',
      'auth',
      'reports',
      'mutations',
      'comments',
      'comments.replies',
      'comments.write',
      'comments.like',
      'library',
      'catalog',
      'recommendations',
      'recommendations.daily',
      'recommendations.daily-playlists',
      'recommendations.heart',
      'history.day',
      'history.week',
      'history.month',
      'history.year',
      'history.song',
      'history.playlist',
      'history.album',
      'history.total',
      'history.video',
      'history.voice',
      'history.dj',
    ],
    getHistory,
    async search(query: string, page: MusicPageRequest): Promise<MusicPage<MusicSourceSong>> {
      const { body } = await request('/cloudsearch', {
        keywords: query,
        limit: page.limit,
        offset: page.offset,
      });
      const result = body.result;
      if (!record(result)) return failure('invalid-response');
      const total = Number(result.songCount);
      if (!Array.isArray(result.songs) && total !== 0) return failure('invalid-response');
      const rows: unknown[] = Array.isArray(result.songs) ? result.songs : [];
      const items = rows.map(normalizeSong).filter((song): song is MusicSourceSong => !!song);
      if (rows.length && !items.length) return failure('invalid-response');
      const nextOffset = page.offset + rows.length;
      return {
        items,
        nextOffset,
        hasMore:
          !!rows.length &&
          (Number.isFinite(total) ? nextOffset < total : rows.length === page.limit),
        ...(Number.isFinite(total) ? { total } : {}),
      };
    },
    async listComments(song, { sort, offset, limit, cursor, parentId }) {
      const id = numericId(song.sourceSongId);
      if (!id || song.sourceId !== 'netease' || (parentId && !numericId(parentId)))
        return failure('invalid-response');
      const { body } = parentId
        ? await request('/comment/floor', {
            id,
            type: 0,
            parentCommentId: parentId,
            limit,
            time: cursor ?? '-1',
          })
        : await request('/comment/new', {
            id,
            type: 0,
            sortType: sort === 'hot' ? 2 : 3,
            pageSize: limit,
            pageNo: 1 + Math.floor(offset / limit),
            ...(cursor && { cursor }),
          });
      const data = record(body.data) ? body.data : body;
      const rows = data.comments;
      if (!Array.isArray(rows)) return failure('invalid-response');
      const items: MusicComment[] = [];
      for (const row of rows) {
        if (!record(row)) continue;
        const commentId = numericId(row.commentId);
        const content = text(row.content);
        if (!commentId || !content) continue;
        const user = record(row.user) ? row.user : {};
        const quoted = Array.isArray(row.beReplied) ? row.beReplied[0] : undefined;
        const floor = record(row.showFloorComment) ? row.showFloorComment : {};
        items.push({
          id: commentId,
          content,
          author: text(user.nickname) || '音乐听众',
          avatarUrl: httpsUrl(user.avatarUrl),
          createdAt: Number(row.time) || undefined,
          likeCount: Number(row.likedCount) || 0,
          liked: row.liked === true,
          replyCount: Number(floor.replyCount ?? row.replyCount) || 0,
          ...(record(quoted) &&
            record(quoted.user) &&
            text(quoted.content) && {
              replyTo: { author: text(quoted.user.nickname), content: text(quoted.content) },
            }),
        });
      }
      if (rows.length && !items.length) return failure('invalid-response');
      const total = Number(data.totalCount ?? data.total);
      const nextCursor = parentId
        ? numericId(rows.at(-1)?.time)
        : sort === 'latest'
          ? String(data.cursor ?? rows.at(-1)?.time ?? '')
          : undefined;
      return {
        items,
        ...(Number.isSafeInteger(total) && total >= 0 && { total }),
        hasMore:
          items.length > 0 &&
          (data.hasMore === true || data.more === true) &&
          ((!parentId && sort === 'hot') || (!!nextCursor && nextCursor !== cursor)),
        nextOffset: offset + limit,
        ...(nextCursor && { nextCursor }),
      };
    },
    async mutateComment(song, change) {
      const id = numericId(song.sourceSongId);
      if (!id || song.sourceId !== 'netease') return failure('invalid-response');
      if (change.action === 'setLike') {
        if (!numericId(change.commentId)) return failure('invalid-response');
        await request(
          '/comment/like',
          {},
          { type: 0, id, cid: change.commentId, t: change.liked ? 1 : 0 }
        );
      } else {
        if (change.replyToId && !numericId(change.replyToId)) return failure('invalid-response');
        await request(
          '/comment',
          {},
          {
            type: 0,
            id,
            t: change.replyToId ? 2 : 1,
            content: change.content,
            ...(change.replyToId && { commentId: change.replyToId }),
          }
        );
      }
    },
    async getFavoriteState(sourceSongId) {
      const id = numericId(sourceSongId);
      if (!id) return failure('invalid-response');
      const uid = await resolveCurrentAccountId();
      const { body } = await request('/likelist', { uid });
      if (!Array.isArray(body.ids)) return failure('invalid-response');
      return body.ids.some((value) => String(value) === id);
    },
    async mutateCollection(song, change) {
      const id = numericId(song.sourceSongId);
      if (!id || song.sourceId !== 'netease') return failure('invalid-response');
      await resolveCurrentAccountId();
      if (change.action === 'setFavorite') {
        const { body } = await request('/like', { id, like: String(change.liked) });
        if (body.code !== 200) return failure('invalid-response');
        return;
      }
      const pid = numericId(change.playlistId);
      if (!pid) return failure('invalid-response');
      const { body } = await request('/playlist/tracks', { op: 'add', pid, tracks: id });
      const result = record(body.body) ? body.body : body;
      if (result.code !== 200) return failure('MUSIC_SOURCE_WRITE_FAILED');
    },
    async listCollections(
      section: MusicSourceSection,
      page: MusicPageRequest = { limit: 50, offset: 0 }
    ): Promise<MusicPage<MusicSourceCollection>> {
      const limit = Math.min(100, Math.max(1, page.limit));
      const offset = Math.max(0, page.offset);

      if (section === 'playlists' || section === 'favorites') {
        const uid = await resolveCurrentAccountId();
        const { body } = await request('/user/playlist', { uid, limit, offset });
        const rows = Array.isArray(body.playlist) ? body.playlist : [];
        const playlists = rows
          .map((row) => normalizePlaylist(row, 'playlist', undefined, uid))
          .filter((entry): entry is MusicSourceCollection => Boolean(entry));
        if (section === 'favorites') {
          const liked = playlists.find((entry) => entry.kind === 'favorites') ?? playlists[0];
          return { items: liked ? [liked] : [], hasMore: false };
        }
        return {
          items: playlists,
          hasMore: body.more === true,
          nextOffset: offset + rows.length,
        };
      }

      if (section === 'recent') {
        const songs = await fetchRecentSongs();
        return {
          items: [
            {
              id: 'netease-recent',
              sourceId: 'netease',
              kind: 'recent',
              title: '最近播放',
              subtitle: `网易云 · ${songs.length} 首`,
              coverUrl: songs.find((song) => song.coverUrl)?.coverUrl,
              trackCount: songs.length,
              items: songs,
              tags: ['最近'],
            },
          ],
          hasMore: false,
        };
      }

      if (section === 'cloud') {
        const { collection, items, nextOffset, hasMore } = await fetchCloudSongs(limit, offset);
        return {
          items: [{ ...collection, items, itemsNextOffset: hasMore ? nextOffset : null }],
          hasMore: false,
        };
      }

      if (section === 'daily' || section === 'heart') {
        return { items: offset ? [] : [personalCollection(section)], hasMore: false };
      }

      if (section === 'daily-playlists') {
        const { body } = await request('/recommend/resource', {});
        if (!Array.isArray(body.recommend)) return failure('invalid-response');
        const playlists = body.recommend
          .map((row) => normalizePlaylist(row, 'playlist', '每日推荐'))
          .filter((entry): entry is MusicSourceCollection => entry?.kind === 'playlist');
        const items = playlists.slice(offset, offset + limit);
        const nextOffset = offset + items.length;
        return {
          items,
          nextOffset,
          total: playlists.length,
          hasMore: nextOffset < playlists.length,
        };
      }

      if (section === 'recommend') {
        const items: MusicSourceCollection[] = [];
        const cookie = await api.secrets.get('netease.cookie');
        if (cookie) {
          try {
            const dailySongs = await fetchDailySongs();
            if (dailySongs.length) {
              items.push({
                id: 'netease-daily',
                sourceId: 'netease',
                kind: 'daily',
                title: '每日推荐',
                subtitle: `网易云 · ${dailySongs.length} 首`,
                coverUrl: dailySongs.find((song) => song.coverUrl)?.coverUrl,
                trackCount: dailySongs.length,
                items: dailySongs,
                tags: ['每日推荐'],
              });
            }
          } catch {
            // Fall back to public recommendations if daily endpoint fails.
          }
          try {
            const { body } = await request('/recommend/resource', {});
            const rows = Array.isArray(body.recommend) ? body.recommend : [];
            for (const row of rows) {
              const mapped = normalizePlaylist(row, 'playlist', '每日推荐');
              if (mapped) items.push(mapped);
            }
          } catch {
            // Public personalized list supplements below when empty.
          }
        }
        if (!items.length) {
          const { body } = await request('/personalized', { limit: Math.min(limit, 30) });
          const rows = Array.isArray(body.result) ? body.result : [];
          for (const row of rows) {
            const mapped = normalizePlaylist(row, 'playlist', '精选推荐');
            if (mapped) items.push(mapped);
          }
        }
        return { items, hasMore: false };
      }

      if (section === 'explore') {
        const { body } = await request('/top/playlist', {
          cat: '全部',
          order: 'hot',
          limit,
          offset,
        });
        const rows = Array.isArray(body.playlists) ? body.playlists : [];
        const items = rows
          .map((row) => normalizePlaylist(row, 'playlist'))
          .filter((entry): entry is MusicSourceCollection => Boolean(entry));
        const total = Number(body.total);
        return {
          items,
          hasMore: body.more === true,
          nextOffset: offset + items.length,
          ...(Number.isFinite(total) ? { total } : {}),
        };
      }

      // section === 'albums'
      const items: MusicSourceCollection[] = [];
      const seen = new Set<string>();
      const cookie = await api.secrets.get('netease.cookie');
      if (cookie) {
        try {
          const { body } = await request('/album/sublist', { limit, offset });
          const rows = Array.isArray(body.data) ? body.data : [];
          for (const row of rows) {
            const mapped = normalizeAlbum(row);
            if (mapped && !seen.has(mapped.id)) {
              seen.add(mapped.id);
              items.push(mapped);
            }
          }
        } catch {
          // Supplement with newest albums below.
        }
      }
      try {
        const { body } = await request('/album/newest', {});
        const rows = Array.isArray(body.albums) ? body.albums : [];
        for (const row of rows) {
          const mapped = normalizeAlbum(row);
          if (mapped && !seen.has(mapped.id)) {
            seen.add(mapped.id);
            items.push(mapped);
          }
        }
      } catch {
        if (!items.length) throw failure('network');
      }
      return { items, hasMore: false };
    },
    async getCollectionDetail(
      collectionId: string,
      kind: MusicSourceCollectionKind,
      page: MusicPageRequest = { limit: 200, offset: 0 }
    ): Promise<MusicSourceCollectionDetail | null> {
      const limit = Math.min(1000, Math.max(1, page.limit));
      const offset = Math.max(0, page.offset);

      if (kind === 'recent') {
        const songs = await fetchRecentSongs();
        return {
          collection: {
            id: 'netease-recent',
            sourceId: 'netease',
            kind: 'recent',
            title: '最近播放',
            subtitle: '网易云听歌记录',
            coverUrl: songs.find((song) => song.coverUrl)?.coverUrl,
            trackCount: songs.length,
            tags: ['最近'],
          },
          items: songs,
          total: songs.length,
          hasMore: false,
        };
      }

      if (kind === 'cloud') return fetchCloudSongs(limit, offset);

      if (kind === 'daily' || kind === 'heart') {
        const collection = personalCollection(kind);
        if (kind === 'heart' && offset > 0) return { collection, items: [], hasMore: false };
        const songs = kind === 'heart' ? await heartSongs(limit) : await fetchDailySongs();
        return {
          collection: {
            ...collection,
            coverUrl: songs.find((song) => song.coverUrl)?.coverUrl,
            trackCount: songs.length,
          },
          items: songs.slice(offset, offset + limit),
          total: songs.length,
          hasMore: offset + limit < songs.length,
        };
      }

      if (kind === 'album') {
        const id = numericId(collectionId) ?? failure('invalid-response');
        const { body } = await request('/album', { id });
        const album = normalizeAlbum(body.album);
        const rows = Array.isArray(body.songs) ? body.songs : [];
        const items = rows.map(normalizeSong).filter((song): song is MusicSourceSong => Boolean(song));
        if (!album) return null;
        return {
          collection: album,
          items,
          total: items.length,
          hasMore: false,
        };
      }

      const id = numericId(collectionId) ?? failure('invalid-response');
      const detailReply = await request('/playlist/detail', { id });
      const rawPlaylist = detailReply.body.playlist;
      const collection = normalizePlaylist(rawPlaylist, kind);
      if (!collection) return null;

      let items: MusicSourceSong[] = [];
      try {
        const tracksReply = await request('/playlist/track/all', { id, limit, offset });
        const rows = Array.isArray(tracksReply.body.songs) ? tracksReply.body.songs : [];
        items = rows.map(normalizeSong).filter((song): song is MusicSourceSong => Boolean(song));
      } catch {
        const fallbackTracks =
          record(rawPlaylist) && Array.isArray(rawPlaylist.tracks) ? rawPlaylist.tracks : [];
        items = fallbackTracks
          .slice(offset, offset + limit)
          .map(normalizeSong)
          .filter((song): song is MusicSourceSong => Boolean(song));
      }

      const total = collection.trackCount ?? items.length;
      return {
        collection,
        items,
        total,
        hasMore: offset + items.length < total,
      };
    },
    async getSong(sourceSongId: string) {
      const { body } = await request('/song/detail', {
        ids: numericId(sourceSongId) ?? failure('invalid-response'),
      });
      if (!Array.isArray(body.songs)) return failure('invalid-response');
      return normalizeSong(body.songs[0]);
    },
    async getAudioSource(song, quality: MusicAudioQuality): Promise<MusicAudioDescriptor> {
      const fallbacks: Record<
        MusicAudioQuality,
        readonly ('hires' | 'lossless' | 'exhigh' | 'standard')[]
      > = {
        hires: ['hires', 'lossless', 'exhigh', 'standard'],
        lossless: ['lossless', 'exhigh', 'standard'],
        high: ['exhigh', 'standard'],
        standard: ['standard'],
      };
      const resolveQuality = (
        item: Raw,
        fallback: 'jymaster' | 'hires' | 'lossless' | 'exhigh' | 'standard'
      ): MusicAudioQuality => {
        const raw = typeof item.level === 'string' ? item.level.toLowerCase().trim() : '';
        if (['hires', 'jymaster', 'sky', 'jyeffect', 'vivid', 'dolby'].includes(raw))
          return 'hires';
        if (raw === 'lossless') return 'lossless';
        if (raw === 'exhigh') return 'high';
        if (raw === 'standard' || raw === 'higher') return 'standard';
        const ext = typeof item.type === 'string' ? item.type.toLowerCase().trim() : '';
        const br = Number(item.br);
        if (ext === 'flac' || (Number.isFinite(br) && br >= 500_000)) {
          return Number.isFinite(br) && br >= 1_200_000 ? 'hires' : 'lossless';
        }
        if (Number.isFinite(br) && br >= 256_000) return 'high';
        if (fallback === 'jymaster') return 'hires';
        return fallback === 'exhigh' ? 'high' : fallback;
      };
      const toDescriptor = (
        item: Raw,
        fallback: 'jymaster' | 'hires' | 'lossless' | 'exhigh' | 'standard'
      ): MusicAudioDescriptor => {
        let url: URL;
        try {
          url = new URL(String(item.url));
        } catch {
          return failure('invalid-response');
        }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash)
          return failure('invalid-response');
        const ttl = Number(item.expi);
        const expiresAt =
          ttl > 0 && Number.isFinite(ttl) ? Date.now() + ttl * 1000 : Date.now() + 15 * 60 * 1000;
        return {
          url: url.href,
          quality: resolveQuality(item, fallback),
          preview: Boolean(item.freeTrialInfo && item.freeTrialInfo !== 'null'),
          expiresAt,
        };
      };
      let failureReason: 'subscription-required' | 'not-playable' = 'not-playable';
      for (const level of fallbacks[quality] ?? ['standard']) {
        const { body } = await request('/song/url/v1', { id: song.sourceSongId, level });
        const item: unknown = Array.isArray(body.data) ? body.data[0] : null;
        if (!record(item)) return failure('invalid-response');
        if (!item.url) {
          const code = Number(item.code);
          if ([301, 401, 403].includes(code)) return failure('auth-required');
          if (code === 451) return failure('region-restricted');
          if (code === 429) return failure('rate-limited');
          if (Number(item.fee) > 0) failureReason = 'subscription-required';
          continue;
        }
        const descriptor = toDescriptor(item, level);
        // When Hi-Res is requested on an authenticated SVIP account and `hires` downgrades,
        // probe `jymaster` (master FLAC) for tracks that offer master quality without `hr`.
        if (
          quality === 'hires' &&
          level === 'hires' &&
          descriptor.quality !== 'hires' &&
          !descriptor.preview &&
          Boolean(await api.secrets.get('netease.cookie'))
        ) {
          try {
            const masterReply = await request('/song/url/v1', {
              id: song.sourceSongId,
              level: 'jymaster',
            });
            const masterItem: unknown = Array.isArray(masterReply.body.data)
              ? masterReply.body.data[0]
              : null;
            if (record(masterItem) && masterItem.url) {
              const masterDescriptor = toDescriptor(masterItem, 'jymaster');
              if (!masterDescriptor.preview && masterDescriptor.quality === 'hires') {
                return masterDescriptor;
              }
            }
          } catch {
            // Keep the already-resolved descriptor when the upstream rejects `jymaster`.
          }
        }
        return descriptor;
      }
      return failure(failureReason);
    },
    async getLyrics(song) {
      const { body } = await request('/lyric/new', { id: song.sourceSongId });
      return lyrics(body);
    },
    async reportPlayback(report: MusicPlaybackReport) {
      const id = numericId(report.song.sourceSongId);
      if (!id || report.song.sourceId !== 'netease' || signal.aborted) return;
      const startedAt = Date.now();
      if (report.state === 'started' && currentSessionId !== report.sessionId) {
        cancelRecentCheck();
        currentSessionId = report.sessionId;
      } else if (report.state === 'ended' && currentSessionId === report.sessionId) {
        cancelRecentCheck();
      }
      const cookie = await api.secrets.get('netease.cookie');
      if (!cookie || signal.aborted) return;
      if (report.state === 'started' && currentSessionId !== report.sessionId) return;
      const sourceid =
        numericId(report.sourceContextId) ?? numericId(report.song.album?.id) ?? id;
      const session = getSessionRecord(report.sessionId);
      const relay = () =>
        request('/relay/play/state/submit', {
          id,
          sessionId: report.sessionId,
          progress: Math.floor(Math.max(0, report.progress)),
          playMode: 'list_loop',
          type: 'song',
        });

      if (report.state === 'started') {
        const tasks: Array<Promise<unknown>> = [relay().catch(() => undefined)];
        if (!session.started) {
          session.started = true;
          tasks.push(
            reportStart(report.sessionId, id, sourceid, startedAt).catch(() => undefined)
          );
        }
        await Promise.all(tasks);
        return;
      }

      if (report.state === 'playing') {
        await relay().catch(() => undefined);
        return;
      }

      if (report.state === 'ended') {
        const played = Math.floor(Math.max(0, report.playedSec ?? report.progress));
        const total = Math.floor(
          Math.max(played, report.duration ?? (report.song.durationMs ?? 0) / 1000)
        );
        const qualified =
          report.endReason === 'completed' || played >= 15 || (total > 0 && played >= total * 0.5);
        const tasks: Array<Promise<unknown>> = [relay().catch(() => undefined)];
        if (qualified && !session.scrobbled) {
          session.scrobbled = true;
          const levelMap: Record<MusicAudioQuality, string> = {
            standard: 'standard',
            high: 'exhigh',
            lossless: 'lossless',
            hires: 'hires',
          };
          const time = Math.max(1, played);
          const safeTotal = Math.max(time, total);
          const artist = (report.song.artists ?? [])
            .map((a) => a.name)
            .filter(Boolean)
            .join(', ')
            .slice(0, 256);
          tasks.push(
            request('/scrobble/v1', {
              id,
              sourceid,
              time,
              total: safeTotal,
              name: (report.song.title ?? '').slice(0, 256),
              artist,
              level: report.quality ? levelMap[report.quality] : 'exhigh',
            })
              .then(({ body }) => {
                if (Number(body.code ?? 0) !== 200) throw new Error('scrobble-v1-failed');
              })
              .catch(() => request('/scrobble', { id, sourceid, time }).catch(() => undefined))
          );
        }
        await Promise.all(tasks);
      }
    },
    async getAuthState() {
      const cookie = await api.secrets.get('netease.cookie');
      if (!cookie) {
        cachedAccountId = undefined;
        return { status: 'signed-out' as const };
      }
      // Clean previously stored raw Set-Cookie strings so xeapi/API headers stay valid.
      const cleaned = sanitizeCookie(cookie);
      if (cleaned && cleaned !== cookie) {
        await api.secrets.set('netease.cookie', cleaned);
      }
      try {
        const { body } = await request('/login/status', {});
        if (Number(body.code ?? 200) !== 200) {
          cachedAccountId = undefined;
          return { status: 'signed-out' as const, message: '网易云登录已失效，请重新授权。' };
        }
        let info = extractAccount(body);
        if (!info.accountId) {
          const accountReply = await request('/user/account', {});
          info = extractAccount(accountReply.body);
        }
        if (!info.accountId) {
          cachedAccountId = undefined;
          return { status: 'signed-out' as const, message: '网易云登录已失效，请重新授权。' };
        }
        cachedAccountId = info.accountId;
        return {
          status: 'signed-in' as const,
          ...info,
        };
      } catch (error) {
        return {
          status: 'error' as const,
          message: error instanceof Error ? error.message : '登录状态检查失败',
        };
      }
    },
    async login(method = 'qr') {
      if (!method.startsWith('qr'))
        return { status: 'error' as const, message: '不支持的登录方式' };
      const pollKey = method.startsWith('qr:poll:') ? method.slice('qr:poll:'.length) : '';
      if (pollKey) {
        const { body } = await request('/login/qr/check', { key: pollKey });
        const code = Number(body.code ?? (record(body.data) ? body.data.code : undefined));
        if (code === 803) {
          const rawCookie = text(body.authCookie ?? body.cookie);
          const cookie = sanitizeCookie(rawCookie) || rawCookie;
          if (cookie) {
            cancelRecentCheck();
            cachedAccountId = undefined;
            await api.secrets.set('netease.cookie', cookie);
            const settings = await api.settings.list();
            const origin = text(settings.apiBase);
            if (origin && origin.startsWith('https://')) {
              await api.secrets.set('netease.cookie.origin', new URL(origin).origin);
            } else if (origin && origin.startsWith('http://127.0.0.1:')) {
              await api.secrets.set('netease.cookie.origin', 'loopback');
            } else {
              await api.secrets.delete('netease.cookie.origin');
            }
          }
          return { status: 'signed-in' as const };
        }
        if (code === 800) return { status: 'error' as const, message: '二维码已过期' };
        return { status: 'checking' as const, sessionId: pollKey, pollAfterMs: 2000 };
      }
      const keyReply = await request('/login/qr/key', {});
      const key = text(
        keyReply.body.unikey ?? (record(keyReply.body.data) ? keyReply.body.data.unikey : undefined)
      );
      if (!key) return { status: 'error' as const, message: '获取登录二维码失败' };
      const qrReply = await request('/login/qr/create', { key, qrimg: 1 });
      const qr = record(qrReply.body.data) ? qrReply.body.data : qrReply.body;
      const image = text(qr.qrimg);
      return {
        status: 'checking' as const,
        sessionId: key,
        qrUrl: text(qr.qrurl),
        ...(image.length <= 2_000_000 && image.startsWith('data:image/') ? { qrImage: image } : {}),
        pollAfterMs: 2000,
        expiresAt: Date.now() + 180000,
      };
    },
    async logout() {
      cancelRecentCheck();
      cachedAccountId = undefined;
      await api.secrets.delete('netease.cookie');
      await api.secrets.delete('netease.cookie.origin');
    },
  };
}
