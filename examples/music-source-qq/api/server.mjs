import { createServer } from 'node:http';
import { handleRequest } from '@yakult-green-tea/qq-music-api/serverless';
import { createSealedSessionResolver } from './node_modules/@yakult-green-tea/qq-music-api/dist-esm/src/serverless/sealedResolver.js';
import { createSessionMusicuClient } from './node_modules/@yakult-green-tea/qq-music-api/dist-esm/src/services/recommend/sessionMusicu.js';

// The package root starts its own Koa listener on import. The serverless entry
// handles one request at a time and keeps the caller's session out of global state.
const routes = new Map([
  ['/search', ['keyword', 'type', 'page', 'limit']],
  ['/getSongInfo', ['songmid', 'songid']],
  ['/comment/hot', ['id', 'offset', 'limit']],
  ['/comment/new', ['id', 'offset', 'limit', 'cursor']],
  ['/getLyric', ['songmid', 'trans']],
  ['/getMusicPlay', ['songmid', 'quality', 'mediaId', 'preview']],
  ['/getSongListDetail', ['disstid']],
  ['/getAlbumInfo', ['albummid']],
  ['/login/qr/key', ['channel']],
  ['/login/qr/create', ['key']],
  ['/login/qr/check', ['key']],
  ['/login/qr/cancel', ['key']],
  ['/login/status', []],
  ['/logout', []],
  ['/user/playlist', ['favoriteOffset', 'playCount']],
  ['/user/playlist-detail', ['tid', 'dirid', 'offset', 'limit', 'playCount']],
  ['/user/albums', ['offset', 'limit']],
  ['/user/liked-songs', ['offset', 'limit']],
  ['/user/subscription-status', ['type', 'ids']],
  ['/user/recent-plays', ['type']],
  ['/user/listening-report', ['range']],
  ['/user/listening-rank', ['range']],
  ['/user/recent-plays/report', ['songmid', 'songid', 'lastTime', 'listenCnt']],
  ['/user/cloud', ['offset', 'limit']],
  ['/user/daily-songs', []],
  ['/recommend/feed', []],
  ['/recommend/autoplay', ['songids', 'limit']],
  ['/recommend/playlists', ['limit']],
  ['/recommend/new-albums', ['area', 'offset', 'limit']],
  ['/recommend/toplists', []],
  ['/recommend/toplist', ['id', 'period', 'offset', 'limit']],
]);

function credentials(headers) {
  const cookies = new Map();
  for (const item of (headers.cookie ?? '').split(';')) {
    const separator = item.indexOf('=');
    if (separator > 0) {
      cookies.set(item.slice(0, separator).trim(), item.slice(separator + 1).trim());
    }
  }
  const secret = cookies.get('qqmusic_local_key');
  const token =
    cookies.get('qqmusic_session') ?? /^Bearer (\S+)$/i.exec(headers.authorization ?? '')?.[1];
  return { secret, token };
}

function send(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(body));
}

function playbackEntry(entry) {
  if (!entry?.url) return { url: '', error: entry?.error, restriction: entry?.restriction };
  const url = URL.parse(entry.url);
  const allowed =
    url &&
    ['http:', 'https:'].includes(url.protocol) &&
    !url.port &&
    !url.username &&
    !url.password &&
    /^[a-z0-9-]+\.stream\.qqmusic\.qq\.com$/.test(url.hostname) &&
    /\.(mp3|m4a|flac|ape)$/i.test(url.pathname) &&
    entry.error === false &&
    entry.source?.cdn === 'response-sip' &&
    ['full', 'preview'].includes(entry.source.kind);
  return allowed ? entry : { url: '', error: 'Unavailable playback source' };
}

// The upstream CDN selector normally probes media with a Range GET if its
// metadata reply lacks a CDN. This process only resolves playback addresses.
export function metadataFetch(fetcher) {
  return (input, init) => {
    const request = new Request(input, init);
    if (
      request.headers.has('range') ||
      new URL(request.url).hostname.endsWith('.stream.qqmusic.qq.com')
    ) {
      throw new Error('Media fetch blocked');
    }
    return fetcher(request);
  };
}

async function defaultReportRecent({ secret, token, songmid, songid, lastTime, listenCnt }) {
  const resolver = createSealedSessionResolver({ secrets: { current: secret } });
  const session = await resolver.resolve(token);
  if (!session) return { status: 401, body: { code: 401 } };
  const client = createSessionMusicuClient(session, { maxRetries: 0 });
  let numericId = songid;
  if (!numericId) {
    const track = await client.execute({
      module: 'music.pf_song_detail_svr',
      method: 'get_song_detail_yqq',
      param: { song_type: 0, song_mid: songmid },
      readOnly: true,
      operation: 'song.identity-lookup',
      decode: (data) => {
        if (!data || typeof data !== 'object' || !data.track_info || typeof data.track_info !== 'object') {
          throw new Error('Invalid song detail response');
        }
        return data.track_info;
      },
    });
    if (typeof track.id !== 'number' || !Number.isSafeInteger(track.id) || track.id <= 0) {
      return { status: 502, body: { code: 502 } };
    }
    numericId = String(track.id);
  }
  const result = await client.execute({
    module: 'music.musicasset.PlayRecentlyWrite',
    method: 'ReportPlayRecentlyInfo',
    param: {
      data: [{ id: numericId, lastTime, listenCnt, type: 2 }],
    },
    readOnly: false,
    operation: 'user.recent-plays.report',
    decode: (data) => {
      if (!data || typeof data !== 'object') throw new Error('Invalid report response');
      if (data.code !== undefined && data.code !== 0) {
        const error = new Error('Upstream rejected recent play report');
        error.code = data.code;
        throw error;
      }
      return data;
    },
  });
  return { status: 200, body: { code: 200, data: result } };
}

async function readMutation(request, route) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') return null;
  let raw = '';
  for await (const chunk of request) {
    if (raw.length + chunk.length > 1024) return null;
    raw += chunk;
  }
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return null;
  }
  const positive = (id) => Number.isSafeInteger(id) && id > 0;
  if (route === '/user/song/like') {
    const song = input?.song;
    if (
      !positive(song?.id) ||
      song.type !== 0 ||
      typeof song.mid !== 'string' ||
      !/^[a-zA-Z0-9]{1,64}$/.test(song.mid) ||
      typeof input.liked !== 'boolean'
    )
      return null;
    return { song: { id: song.id, mid: song.mid, type: 0 }, liked: input.liked };
  }
  const songs = input?.songs;
  if (
    !positive(input?.tid) ||
    input.op !== 'add' ||
    !Array.isArray(songs) ||
    songs.length !== 1 ||
    !positive(songs[0]?.id) ||
    songs[0].type !== 0
  )
    return null;
  return { tid: input.tid, op: 'add', songs: [{ id: songs[0].id, type: 0 }] };
}

// The catalog's offset-only /comment/new handler repeats the first page.
// Retain SeqNo as a string because it exceeds Number.MAX_SAFE_INTEGER.
async function latestComments(params, client = createSessionMusicuClient(null, { maxRetries: 0 })) {
  const limit = Number(params.get('limit') ?? 20);
  const cursor = params.get('cursor') ?? '';
  const data = await client.execute({
    module: 'music.globalComment.CommentRead',
    method: 'GetNewCommentList',
    operation: 'comment.new',
    readOnly: true,
    param: {
      BizType: 1,
      BizId: params.get('id'),
      PageSize: limit,
      PageNum: Math.floor(Number(params.get('offset') ?? 0) / limit),
      LastCommentSeqNo: cursor,
      FromCommentId: '',
      WithHot: 0,
      PicEnable: 1,
    },
    decode: (value) => value,
  });
  const list = data?.CommentList;
  if (!list || (list.Comments != null && !Array.isArray(list.Comments)))
    throw new Error('invalid-response');
  const rows = list.Comments ?? [];
  const nextCursor = rows.at(-1)?.SeqNo;
  return {
    code: 200,
    comments: rows.map((row) => ({
      id: row.CmId,
      content: row.Content,
      nick: row.Nick,
      avatar: row.Avatar,
      praiseCount: row.PraiseNum,
      time: row.PubTime,
      replyCount: row.ReplyCnt,
    })),
    total: list.Total,
    more: Boolean(
      nextCursor && nextCursor !== cursor && (list.HasMore === 1 || list.HasMore === true)
    ),
    nextCursor,
  };
}

async function serve(request, response, nonce, upstream, reportRecent, commentClient) {
  const origin = 'http://127.0.0.1:' + request.socket.localPort;
  if (
    request.headers.host !== origin.slice(7) ||
    request.headers.origin ||
    request.headers['x-qq-session']
  ) {
    return send(response, 403, { code: 403 });
  }

  const url = new URL(request.url, origin);
  if (url.origin !== origin) return send(response, 403, { code: 403 });
  const write =
    request.method === 'POST' &&
    ['/user/song/like', '/user/playlist/tracks'].includes(url.pathname);
  if (!write && request.method !== 'GET') return send(response, 405, { code: 405 });
  if (url.pathname === '/health') {
    if (nonce) response.setHeader('X-GuYan-Service', nonce);
    return send(response, 200, { ok: true });
  }

  const parameters = write ? [] : routes.get(url.pathname);
  if (!parameters) return send(response, 404, { code: 404 });
  for (const name of url.searchParams.keys()) {
    if (!parameters.includes(name) || url.searchParams.getAll(name).length !== 1) {
      return send(response, 400, { code: 400 });
    }
  }

  const { secret, token } = credentials(request.headers);
  const qr = url.pathname.startsWith('/login/qr/');
  const requiresSession =
    url.pathname.startsWith('/user/') ||
    url.pathname === '/recommend/feed' ||
    url.pathname === '/recommend/autoplay' ||
    url.pathname === '/getMusicPlay' ||
    url.pathname === '/logout';
  if ((qr || token) && !/^[a-zA-Z0-9_-]{32,256}$/.test(secret ?? '')) {
    return send(response, 401, { code: 401, message: 'Missing or invalid session key' });
  }
  if (requiresSession && !token) return send(response, 401, { code: 401 });
  if (url.pathname === '/login/status' && !token)
    return send(response, 200, { code: 200, data: {} });
  if (url.pathname === '/login/qr/key' && !url.searchParams.has('channel')) {
    url.searchParams.set('channel', 'qq');
  }

  const route = url.pathname;
  if (
    (['/user/listening-report', '/user/listening-rank'].includes(route) &&
      !['day', 'week', 'month', 'year'].includes(url.searchParams.get('range'))) ||
    (route === '/user/recent-plays' &&
      !['song', 'playlist', 'album', 'radio', 'mv'].includes(
        url.searchParams.get('type') ?? 'song'
      ))
  )
    return send(response, 400, { code: 400 });
  if (route.startsWith('/comment/')) {
    if (
      !/^[1-9]\d{0,14}$/.test(url.searchParams.get('id') ?? '') ||
      !/^\d{1,9}$/.test(url.searchParams.get('offset') ?? '0') ||
      !/^([1-9]|[1-4]\d|50)$/.test(url.searchParams.get('limit') ?? '20')
    )
      return send(response, 400, { code: 400 });
    if (route === '/comment/new') {
      const cursor = url.searchParams.get('cursor');
      if (
        (cursor !== null && !/^\d{1,64}$/.test(cursor)) ||
        (Number(url.searchParams.get('offset')) > 0 && !cursor)
      )
        return send(response, 400, { code: 400 });
      return send(response, 200, await latestComments(url.searchParams, commentClient));
    }
    const result = await upstream(new Request(url), {});
    return send(response, result.status, await result.json());
  }
  const mid = url.searchParams.get('songmid');
  if (
    ['/getMusicPlay', '/getSongInfo', '/user/recent-plays/report'].includes(route) &&
    !/^[a-zA-Z0-9]{1,64}$/.test(mid ?? '')
  ) {
    return send(response, 400, { code: 400 });
  }
  if (route === '/recommend/autoplay') {
    const ids = url.searchParams.get('songids') ?? '';
    const limit = url.searchParams.get('limit') ?? '50';
    if (!/^[1-9]\d{0,14}(,[1-9]\d{0,14}){0,4}$/.test(ids) || !/^([1-9]|[1-4]\d|50)$/.test(limit))
      return send(response, 400, { code: 400 });
  }
  if (route === '/user/recent-plays/report') {
    const rawSongId = url.searchParams.get('songid');
    if (rawSongId !== null && !/^\d{1,15}$/.test(rawSongId)) {
      return send(response, 400, { code: 400 });
    }
    const rawLastTime = url.searchParams.get('lastTime');
    const lastTime =
      rawLastTime === null ? Math.floor(Date.now() / 1000) : Number(rawLastTime);
    if (!Number.isSafeInteger(lastTime) || lastTime <= 0) {
      return send(response, 400, { code: 400 });
    }
    const rawListenCnt = url.searchParams.get('listenCnt');
    const listenCnt = rawListenCnt === null ? 1 : Number(rawListenCnt);
    if (!Number.isInteger(listenCnt) || listenCnt < 1 || listenCnt > 100) {
      return send(response, 400, { code: 400 });
    }
    const reported = await reportRecent({
      secret,
      token,
      songmid: mid,
      songid: rawSongId,
      lastTime,
      listenCnt,
    });
    return send(response, reported.status, reported.body);
  }
  // These legacy operations require path parameters in the serverless router.
  if (route === '/getSongInfo') {
    const id = url.searchParams.get('songid');
    if (id && !/^\d+$/.test(id)) return send(response, 400, { code: 400 });
    url.pathname += '/' + mid + (id ? '/' + id : '');
    url.search = '';
  }
  if (route === '/getSongListDetail') {
    const id = url.searchParams.get('disstid');
    if (!/^\d+$/.test(id ?? '')) return send(response, 400, { code: 400 });
    url.pathname += '/' + id;
    url.search = '';
  }

  const headers = token && !qr ? { 'x-qq-session': token } : {};
  const init = { headers };
  if (write) {
    const payload = await readMutation(request, route);
    if (!payload) return send(response, 400, { code: 400 });
    init.method = 'POST';
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(payload);
  }
  const result = await upstream(new Request(url, init), { QQ_SESSION_SECRET: secret });
  const body = await result.json();
  if (url.pathname === '/login/qr/check' && body.code === 803) {
    if (!/^qqmusic_session=[^\s;,]+$/.test(body.cookie ?? '')) {
      return send(response, 502, { code: 502 });
    }
    return send(response, result.status, { code: 803, cookie: body.cookie });
  }

  // Never forward upstream headers, raw cookies or unrequested playback entries.
  delete body.cookie;
  if (route === '/getMusicPlay' && result.ok) {
    const entry = body.data?.playUrl?.[mid];
    if (!entry || typeof entry.url !== 'string') return send(response, 502, { code: 502 });
    return send(response, 200, { data: { playUrl: { [mid]: playbackEntry(entry) } } });
  }
  return send(response, result.status, body);
}

export function createQqServer({
  nonce,
  upstream = handleRequest,
  reportRecent = defaultReportRecent,
  commentClient,
} = {}) {
  return createServer((request, response) => {
    serve(request, response, nonce, upstream, reportRecent, commentClient).catch(() =>
      send(response, 502, { code: 502 })
    );
  });
}

if (process.parentPort || /(?:^|[\\/])(?:server\.mjs|qq-api\.cjs)$/.test(process.argv[1])) {
  const nonce = process.env.GUYANTOOLS_SERVICE_NONCE;
  if (process.parentPort && !nonce) throw new Error('Missing GUYANTOOLS_SERVICE_NONCE');
  globalThis.fetch = metadataFetch(globalThis.fetch);
  const server = createQqServer({ nonce });
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    if (process.parentPort) process.parentPort.postMessage({ port });
    else console.log('QQ API listening on 127.0.0.1:' + port);
  });
}
