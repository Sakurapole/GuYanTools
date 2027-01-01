import type {
  MusicComment,
  MusicSourceDefinition,
  MusicSourceAuthState,
  MusicSourceSong,
  MusicAudioQuality,
  MusicPlaybackReport,
  PluginRuntimeApi,
} from '@guyantools/plugin-sdk';
import { createCollections } from './collections.ts';
import { qqHistory } from './history.ts';
import { parseLyrics } from './lyrics.ts';
import {
  array,
  count,
  cover,
  mid,
  normalizeSong,
  record,
  songs,
  sourceId,
  text,
  SourceError,
  type Raw,
} from './metadata.ts';

const secretKey = 'qqmusic.session';
const qualityLevels = { standard: '128', high: '320', lossless: 'flac', hires: 'flac' } as const;
const defaultAudioTtlMs = 15 * 60 * 1000;

function detectQuality(url: string, fallback: MusicAudioQuality): MusicAudioQuality {
  try {
    const pathname = new URL(url).pathname;
    if (/\.flac$/i.test(pathname) || /\/F000/i.test(pathname)) return 'lossless';
    if (/\/M800/i.test(pathname)) return 'high';
    if (/\/(?:M500|C400|RS02)/i.test(pathname)) return 'standard';
  } catch {
    // Fall back to the requested tier if the validated URL cannot be parsed.
  }
  return fallback;
}
export type Request = (
  path: string,
  params?: Record<string, string | number>,
  body?: Raw
) => Promise<Raw>;

function randomId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

function playbackUrl(value: unknown) {
  const raw = text(value);
  if (!raw) return;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SourceError('invalid-response');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    !url.hostname.endsWith('.qq.com')
  )
    throw new SourceError('invalid-response');
  return url.href;
}

export function createQqSource(
  api: PluginRuntimeApi,
  origin: string,
  signal: AbortSignal
): MusicSourceDefinition {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin))
    throw new SourceError('invalid-response');
  let pending: { key: string; id: string; expiresAt: number; image: string } | undefined;
  const reportedSessions = new Set<string>();

  function markReported(sessionId: string) {
    if (reportedSessions.has(sessionId)) return false;
    if (reportedSessions.size >= 200) {
      const oldest = reportedSessions.values().next().value;
      if (oldest !== undefined) reportedSessions.delete(oldest);
    }
    reportedSessions.add(sessionId);
    return true;
  }

  const request: Request = async (path, params = {}, payload) => {
    signal.throwIfAborted();
    const url = new URL(path, origin);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));
    // The upstream comment catalog is public and does not use the account session.
    const cookie = path.startsWith('/comment/') ? null : await api.secrets.get(secretKey);
    if (payload && !cookie?.includes('qqmusic_session=')) throw new SourceError('auth-required');
    signal.throwIfAborted();
    const reply = await api.network
      .fetch({
        url: url.href,
        ...(payload && {
          method: 'POST' as const,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
        responseType: 'json',
        timeoutMs: 13000,
        maxBytes: 6 * 1024 * 1024,
        ...(cookie && {
          credential: { secretKey, allowedOrigins: [origin], headerName: 'Cookie' as const },
        }),
      })
      .catch((error: unknown) => {
        signal.throwIfAborted();
        throw new SourceError(
          error instanceof Error && error.message.includes('JSON_INVALID')
            ? 'invalid-response'
            : 'network'
        );
      });
    signal.throwIfAborted();
    const body = record(reply.body);
    if (reply.status === 401 || body.code === 401) {
      if (cookie?.includes('qqmusic_session=') && (await api.secrets.get(secretKey)) === cookie) {
        await api.secrets.delete(secretKey);
      }
      throw new SourceError('auth-required');
    }
    if (
      path.startsWith('/comment/') &&
      reply.status === 422 &&
      body.errorKey === 'resource.not-found'
    )
      return { comments: [], more: false };
    if (reply.status === 422 && body.errorKey === 'resource.not-found') {
      if (path === '/recommend/feed') return { shelves: [] };
      if (path === '/user/daily-songs' || path === '/user/liked-songs') return { songs: [] };
    }
    if (reply.status === 429) throw new SourceError('rate-limited');
    if (reply.status >= 500) throw new SourceError('network');
    if (
      reply.status !== 200 ||
      !Object.keys(body).length ||
      (body.code !== undefined &&
        body.code !== 200 &&
        ![800, 801, 802, 803].includes(Number(body.code)))
    ) {
      throw new SourceError('invalid-response');
    }
    return body;
  };

  async function getSong(sourceSongId: string) {
    const songmid = mid(sourceSongId);
    if (!songmid) return null;
    const body = await request('/getSongInfo', { songmid });
    const song = normalizeSong(record(record(record(body.response).songinfo).data).track_info);
    return song?.sourceSongId === songmid ? song : null;
  }

  async function getAuthState(): Promise<MusicSourceAuthState> {
    if (!(await api.secrets.get(secretKey))?.includes('qqmusic_session='))
      return { status: 'signed-out' };
    const body = await request('/login/status').catch((error: unknown) => {
      if (error instanceof Error && error.message === 'auth-required') return null;
      throw error;
    });
    if (!body) return { status: 'signed-out' };
    const profile = record(record(body.data).profile);
    if (!Object.keys(profile).length) {
      await api.secrets.delete(secretKey);
      return { status: 'signed-out' };
    }
    const info = record(profile.info);
    const accountId = count(profile.str_musicid ?? profile.musicid ?? profile.uin ?? info.uin);
    return {
      status: 'signed-in',
      ...(accountId && { accountId: String(accountId) }),
      nickname: text(profile.nickname ?? profile.nick ?? info.nick ?? info.nickname),
      avatarUrl: cover(profile.avatarUrl ?? info.logo),
    };
  }

  async function cancelQr() {
    const previous = pending;
    pending = undefined;
    if (previous) await request('/login/qr/cancel', { key: previous.key }).catch(() => undefined);
  }

  async function login(method = 'qr'): Promise<MusicSourceAuthState> {
    if (method === 'qr') {
      await cancelQr();
      await api.secrets.set(secretKey, 'qqmusic_local_key=' + randomId());
      const start = await request('/login/qr/key', { channel: 'qq' });
      const key = text(record(start.data).unikey);
      if (!key) throw new SourceError('invalid-response');
      const result = await request('/login/qr/create', { key });
      const image = text(record(result.data).qrimg);
      if (!/^data:image\/(?:png|jpe?g|gif);base64,[A-Za-z0-9+/]+=*$/i.test(image))
        throw new SourceError('invalid-response');
      // Keep the upstream key in the worker. The host limits the login method to 64 characters.
      pending = { key, image, id: randomId().slice(0, 32), expiresAt: Date.now() + 120000 };
    } else {
      const current = pending;
      if (!current || method !== 'qr:poll:' + current.id || Date.now() >= current.expiresAt) {
        return { status: 'error', message: '二维码已过期，请重新登录。' };
      }
      const result = await request('/login/qr/check', { key: current.key });
      if (pending !== current) return { status: 'signed-out' };
      if (result.code === 803) {
        pending = undefined;
        const cookie = text(result.cookie);
        const secret = (await api.secrets.get(secretKey))?.split(';')[0];
        if (!secret || !/^qqmusic_session=[^\s;,]+$/.test(cookie))
          throw new SourceError('invalid-response');
        await api.secrets.set(secretKey, secret + '; ' + cookie);
        return { status: 'signed-in' };
      }
      if (result.code !== 801 && result.code !== 802) {
        pending = undefined;
        return { status: 'error', message: '二维码已过期或登录失败，请重新扫码。' };
      }
    }
    return {
      status: 'checking',
      sessionId: pending.id,
      qrImage: pending.image,
      expiresAt: pending.expiresAt,
      pollAfterMs: 2000,
      message: '请使用手机 QQ 扫码并确认登录。',
    };
  }

  async function getAudioSource(song: MusicSourceSong, quality: MusicAudioQuality) {
    const songmid = mid(song.sourceSongId);
    if (!songmid || song.sourceId !== sourceId || song.availability === 'unavailable')
      throw new SourceError('not-playable');
    const mediaId = mid(song.sourceData?.mediaMid);
    const requested = qualityLevels[quality] ?? '128';
    const levels =
      requested === 'flac'
        ? ['flac', '320', '128']
        : requested === '320'
          ? ['320', '128']
          : ['128'];
    let reason = 'not-playable';
    for (const level of [...levels, 'preview']) {
      const preview = level === 'preview';
      const body = await request('/getMusicPlay', {
        songmid,
        ...(mediaId && { mediaId }),
        quality: preview ? '128' : level,
        ...(preview && { preview: 1 }),
      });
      const entry = record(record(record(body.data).playUrl)[songmid]);
      if (typeof entry.url !== 'string') throw new SourceError('invalid-response');
      const hint = record(record(entry.restriction).hint).key;
      if (hint === 'playback.maybe-region-restricted') reason = 'region-restricted';
      if (hint === 'playback.maybe-membership' || hint === 'playback.maybe-music-pack')
        reason = 'subscription-required';
      const url = playbackUrl(entry.url);
      if (url) {
        const fallback = (
          level === 'flac' ? 'lossless' : level === '320' ? 'high' : 'standard'
        ) as MusicAudioQuality;
        const entryExpiresAt = Number(entry.expiresAt);
        const expiresAt =
          Number.isFinite(entryExpiresAt) && entryExpiresAt > Date.now()
            ? entryExpiresAt
            : Date.now() + defaultAudioTtlMs;
        return {
          url,
          quality: detectQuality(url, fallback),
          preview: preview || entry.preview === true,
          expiresAt,
        };
      }
    }
    throw new SourceError(reason);
  }

  return {
    id: sourceId,
    displayName: 'QQ音乐',
    shortName: 'QQ音乐',
    capabilities: [
      'search',
      'songs',
      'playback.audio',
      'lyrics',
      'covers',
      'auth',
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
      'history.radio',
      'history.mv',
      'reports',
      'mutations',
      'comments',
    ],
    getHistory: (view) => qqHistory(request, view),
    async search(query, { limit, offset }) {
      const keyword = query.trim();
      if (!keyword) return { items: [], hasMore: false, total: 0 };
      if (keyword.length > 60) throw new SourceError('MUSIC_SOURCE_QUERY_TOO_LONG');
      // QQ uses 1-based pages of at most 20 songs. The host requests offset windows of 30.
      const size = Math.min(20, limit);
      const first = Math.floor(offset / size);
      const last = Math.floor((offset + limit - 1) / size);
      const rows: unknown[] = [];
      let total: number | undefined;
      let more = false;
      for (let index = first; index <= last; index++) {
        const body = await request('/search', {
          keyword,
          type: 'song',
          page: index + 1,
          limit: size,
        });
        const items = array(body.items);
        rows.push(...items);
        total = count(body.total);
        more = body.more === true && items.length > 0;
        if (!more) break;
      }
      const start = offset - first * size;
      const result = rows.slice(start, start + limit);
      const nextOffset = offset + result.length;
      return {
        items: songs(result),
        total,
        hasMore: result.length > 0 && (more || rows.length > start + limit),
        nextOffset,
      };
    },
    getSong,
    async listComments(song, { sort, offset, limit, parentId, cursor }) {
      const songmid = mid(song.sourceSongId);
      if (parentId || song.sourceId !== sourceId || !songmid)
        throw new SourceError('invalid-response');
      const id = count(song.publicId) || count((await getSong(songmid))?.publicId);
      if (!id) throw new SourceError('invalid-response');
      const body = await request(sort === 'hot' ? '/comment/hot' : '/comment/new', {
        id,
        offset,
        limit,
        ...(sort === 'latest' && cursor && { cursor }),
      });
      const rows = array(body.comments);
      const items: MusicComment[] = [];
      for (const raw of rows) {
        const entry = record(raw);
        const id = text(entry.id);
        const content = text(entry.content);
        if (!id || !content) continue;
        const time = count(entry.time);
        items.push({
          id,
          content,
          author: text(entry.nick) || '音乐听众',
          avatarUrl: cover(entry.avatar),
          createdAt: time && time < 1e12 ? time * 1000 : time,
          likeCount: count(entry.praiseCount),
          replyCount: count(entry.replyCount),
        });
      }
      if (rows.length && !items.length) throw new SourceError('invalid-response');
      return {
        items,
        total: count(body.total),
        hasMore: body.more === true && items.length > 0,
        nextOffset: offset + limit,
        ...(text(body.nextCursor) && { nextCursor: text(body.nextCursor) }),
      };
    },
    async getFavoriteState(sourceSongId) {
      const songmid = mid(sourceSongId);
      if (!songmid) throw new SourceError('invalid-response');
      const body = await request('/user/subscription-status', { type: 'song', ids: songmid });
      const item = record(array(body.items)[0]);
      if (item.id !== songmid || !['subscribed', 'not-subscribed'].includes(text(item.status)))
        throw new SourceError('invalid-response');
      return item.status === 'subscribed';
    },
    async mutateCollection(song, change) {
      const songmid = mid(song.sourceSongId);
      if (song.sourceId !== sourceId || !songmid) throw new SourceError('invalid-response');
      const id = count(song.publicId) || count((await getSong(songmid))?.publicId);
      if (!id) throw new SourceError('invalid-response');
      if (change.action === 'setFavorite') {
        const result = await request(
          '/user/song/like',
          {},
          {
            song: { id, mid: songmid, type: 0 },
            liked: change.liked,
          }
        );
        if (result.liked !== change.liked) throw new SourceError('MUSIC_SOURCE_WRITE_FAILED');
        return;
      }
      const owned = /^owned-([1-9]\d{0,2})-([1-9]\d{0,14})$/.exec(change.playlistId);
      if (!owned || Number(owned[1]) >= 200) throw new SourceError('invalid-response');
      const result = await request(
        '/user/playlist/tracks',
        {},
        {
          tid: Number(owned[2]),
          op: 'add',
          songs: [{ id, type: 0 }],
        }
      );
      if (result.changed !== true && record(result.verification).status !== 'present')
        throw new SourceError('MUSIC_SOURCE_WRITE_FAILED');
    },
    getAudioSource,
    async reportPlayback(report: MusicPlaybackReport) {
      const cookie = await api.secrets.get(secretKey);
      if (!cookie?.includes('qqmusic_session=')) return;
      const songmid = mid(report.song.sourceSongId);
      if (!songmid || report.song.sourceId !== sourceId) return;
      const played = Math.floor(Math.max(0, report.playedSec ?? report.progress));
      const total = Math.floor(
        Math.max(played, report.duration ?? (report.song.durationMs ?? 0) / 1000)
      );
      const shouldReport =
        report.state === 'started' ||
        (report.state === 'ended' &&
          (report.endReason === 'completed' || played >= 15 || (total > 0 && played >= total * 0.5)));
      if (!shouldReport || !markReported(report.sessionId)) return;
      const songid =
        typeof report.song.publicId === 'string' && /^\d{1,15}$/.test(report.song.publicId)
          ? report.song.publicId
          : undefined;
      await request('/user/recent-plays/report', {
        songmid,
        ...(songid ? { songid } : {}),
        lastTime: Math.floor(Date.now() / 1000),
        listenCnt: 1,
      }).catch(() => undefined);
    },
    async getLyrics(song) {
      const songmid = mid(song.sourceSongId);
      if (!songmid || song.sourceId !== sourceId) return null;
      const body = await request('/getLyric', { songmid, trans: 1 });
      const response = record(body.response);
      return parseLyrics(response.lyric, response.trans);
    },
    getAuthState,
    login,
    async logout() {
      try {
        await cancelQr();
        if ((await api.secrets.get(secretKey))?.includes('qqmusic_session='))
          await request('/logout');
      } finally {
        await api.secrets.delete(secretKey);
      }
    },
    ...createCollections(request),
  };
}
