import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activate } from '../dist/worker.js';

const origin = 'http://127.0.0.1:35555';
const track = {
  mid: 'Qq123',
  id: 37,
  title: 'Song',
  interval: 120,
  singer: [{ mid: 'A1', name: 'Artist' }],
  album: { mid: 'Album1', name: 'Album' },
  file: { media_mid: 'Media1' },
};
async function setup(reply, secret = null) {
  const controller = new AbortController();
  const requests = [];
  const lifecycle = [];
  let source;
  const api = {
    process: {
      ensureService: async (id) => {
        lifecycle.push(id);
        return { origin };
      },
      stopService: async (id) => lifecycle.push('stop:' + id),
    },
    music: {
      sources: {
        register: async (definition) => {
          source = definition;
          lifecycle.push('register:' + definition.id);
          return { unregister: async () => lifecycle.push('unregister') };
        },
      },
    },
    lifecycle: { ready: async () => lifecycle.push('ready') },
    secrets: {
      get: async () => secret,
      set: async (_key, value) => {
        secret = value;
      },
      delete: async () => {
        secret = null;
      },
    },
    network: {
      fetch: async (request) => {
        const url = new URL(request.url);
        assert.equal(url.origin, origin);
        assert.equal(request.headers?.Cookie, undefined);
        if (secret) {
          assert.deepEqual(request.credential, {
            secretKey: 'qqmusic.session',
            headerName: 'Cookie',
            allowedOrigins: [origin],
          });
        } else assert.equal(request.credential, undefined);
        requests.push(url);
        const body = reply(url.pathname, url.searchParams, request);
        return { status: body.code === 401 ? 401 : 200, body };
      },
    },
  };
  await activate(api, {}, controller.signal);
  return { source, api, requests, lifecycle, controller, secret: () => secret };
}

test('favorites and owned QQ playlists use separate, authenticated writes', async () => {
  const writes = [];
  const { source } = await setup((path, params, request) => {
    if (path === '/user/playlist')
      return {
        playlist: [
          { tid: 42, dirId: 7, dirName: 'Mine' },
          { tid: 43, dirId: 201, dirName: 'System' },
          { tid: 44, name: 'Subscribed' },
        ],
      };
    if (path === '/user/subscription-status') {
      assert.equal(params.get('ids'), 'Qq123');
      return { items: [{ id: 'Qq123', status: 'subscribed' }] };
    }
    assert.equal(request.method, 'POST');
    writes.push([path, JSON.parse(request.body)]);
    return path === '/user/song/like' ? { liked: false } : { changed: true };
  }, 'qqmusic_local_key=local; qqmusic_session=sealed');
  const song = { sourceId: 'qqmusic', sourceSongId: 'Qq123', publicId: '37' };
  assert.ok(source.capabilities.includes('mutations'));
  assert.deepEqual(
    (await source.listCollections('playlists')).items.filter((x) => x.writable).map((x) => x.id),
    ['owned-7-42']
  );
  assert.equal(await source.getFavoriteState('Qq123'), true);
  await source.mutateCollection(song, { action: 'setFavorite', liked: false });
  await source.mutateCollection(song, { action: 'addToPlaylist', playlistId: 'owned-7-42' });
  await assert.rejects(
    source.mutateCollection(song, { action: 'addToPlaylist', playlistId: 'owned-201-43' }),
    /invalid-response/
  );
  assert.deepEqual(writes, [
    ['/user/song/like', { song: { id: 37, mid: 'Qq123', type: 0 }, liked: false }],
    ['/user/playlist/tracks', { tid: 42, op: 'add', songs: [{ id: 37, type: 0 }] }],
  ]);
  const { source: anon } = await setup();
  await assert.rejects(
    anon.mutateCollection(song, { action: 'setFavorite', liked: true }),
    /auth-required/
  );
});

test('worker registers once, stops the service on abort and rejects later requests', async () => {
  const { source, lifecycle, controller } = await setup();
  assert.deepEqual(lifecycle, ['qq-api', 'register:qqmusic', 'ready']);
  controller.abort();
  assert.deepEqual(lifecycle.slice(3), ['unregister', 'stop:qq-api']);
  await assert.rejects(source.search('x', { limit: 5, offset: 0 }), { name: 'AbortError' });
});

test('invalid service origins and registration failures release the service', async () => {
  const { api, lifecycle } = await setup();
  api.process.ensureService = async () => ({ origin: 'https://example.org' });
  await assert.rejects(activate(api, {}, new AbortController().signal), /invalid-response/);
  api.process.ensureService = async () => ({ origin });
  api.music.sources.register = async () => {
    throw new Error('conflict');
  };
  await assert.rejects(activate(api, {}, new AbortController().signal), /conflict/);
  assert.deepEqual(lifecycle.slice(3), ['stop:qq-api', 'stop:qq-api']);
});

test('search preserves offset windows across QQ pages, including non-page-aligned offsets', async () => {
  const { source, requests } = await setup((_path, params) => {
    const page = Number(params.get('page'));
    const limit = Number(params.get('limit'));
    const start = (page - 1) * limit;
    assert.equal(params.get('keyword'), 'A & B');
    assert.ok(limit <= 20);
    const items = Array.from({ length: Math.min(52 - start, limit) }, (_, i) => ({
      ...track,
      mid: 'Q' + (start + i),
    }));
    return { items, more: start + items.length < 52, total: 52 };
  });
  const first = await source.search(' A & B ', { offset: 0, limit: 30 });
  const second = await source.search('A & B', { offset: first.nextOffset, limit: 30 });
  assert.equal(first.hasMore, true);
  assert.equal(second.hasMore, false);
  assert.equal(second.nextOffset, 52);
  assert.deepEqual(
    [...first.items, ...second.items].map((song) => song.sourceSongId),
    Array.from({ length: 52 }, (_, i) => 'Q' + i)
  );
  assert.deepEqual(
    requests.map((url) => url.searchParams.get('page')),
    ['1', '2', '2', '3']
  );
  const song = first.items[0];
  assert.equal(song.sourceId, 'qqmusic');
  assert.equal(song.ref, undefined);
  assert.equal(song.publicId, '37');
  assert.equal(song.durationMs, 120000);
  assert.equal(song.sourceData.mediaMid, 'Media1');
  assert.deepEqual(song.artists, [{ name: 'Artist', id: 'A1' }]);
  assert.match(song.coverUrl, /Album1\.jpg$/);
});

test('single song lookup checks mid and rejects malformed IDs', async () => {
  const { source, requests } = await setup(() => ({
    response: { songinfo: { data: { track_info: track } } },
  }));
  assert.equal((await source.getSong('Qq123')).title, 'Song');
  assert.equal(await source.getSong('different'), null);
  assert.equal(await source.getSong('../../x'), null);
  assert.equal(requests.length, 2);
});

test('lyrics align translations to timestamps, including offsets and repeated tags', async () => {
  const { source } = await setup(() => ({
    response: {
      lyric: '[offset:10]\n[00:01.00][00:05.5]Line\n[00:03.00]Other',
      trans: Buffer.from('[00:01.010]译文').toString('base64'),
    },
  }));
  const lyrics = await source.getLyrics({ sourceId: 'qqmusic', sourceSongId: 'Qq123' });
  assert.deepEqual(lyrics.lines, [
    { startTime: 1010, fullText: 'Line', translation: '译文' },
    { startTime: 3010, fullText: 'Other' },
    { startTime: 5510, fullText: 'Line' },
  ]);
});

test('login uses a short opaque polling id, saves only the sealed session and clears it on logout', async () => {
  const qrKey = 'private-key'.repeat(12);
  let checks = 0;
  const { source, secret, requests } = await setup((path, params) => {
    if (path === '/login/qr/key') return { data: { unikey: qrKey } };
    if (path === '/login/qr/create') return { data: { qrimg: 'data:image/png;base64,AA==' } };
    if (path === '/login/qr/check') {
      assert.equal(params.get('key'), qrKey);
      return ++checks === 1 ? { code: 801 } : { code: 803, cookie: 'qqmusic_session=sealed' };
    }
    if (path === '/login/status')
      return { data: { profile: { str_musicid: '42', nickname: 'User' } } };
    return { code: 200 };
  });
  assert.equal((await source.getAuthState()).status, 'signed-out');
  const qr = await source.login('qr');
  assert.equal(qr.status, 'checking');
  assert.match(qr.message, /手机 QQ/);
  assert.ok(qr.sessionId.length <= 56);
  assert.equal(JSON.stringify(qr).includes(qrKey), false);
  assert.equal((await source.login('qr:poll:invalid')).status, 'error');
  const poll = 'qr:poll:' + qr.sessionId;
  assert.equal((await source.login(poll)).status, 'checking');
  assert.equal((await source.login(poll)).status, 'signed-in');
  assert.match(secret(), /^qqmusic_local_key=[0-9a-f]{64}; qqmusic_session=sealed$/);
  assert.equal((await source.getAuthState()).accountId, '42');
  await source.logout();
  assert.equal(secret(), null);
  assert.equal(requests.at(-1).pathname, '/logout');
});

test('an expired account is removed, and anonymous playback requests login', async () => {
  const { source, secret } = await setup(
    () => ({ code: 401 }),
    'qqmusic_local_key=local; qqmusic_session=old'
  );
  assert.equal((await source.getAuthState()).status, 'signed-out');
  assert.equal(secret(), null);
  await assert.rejects(
    source.getAudioSource({ sourceId: 'qqmusic', sourceSongId: 'Qq123' }, 'standard'),
    { code: 'auth-required' }
  );
});

test('playback picks the requested mid, falls back by quality and marks authorized previews', async () => {
  const url = 'https://dl.stream.qqmusic.qq.com/example.mp3';
  const { source, requests } = await setup((_path, params) => ({
    data: { playUrl: { Qq123: { url: params.get('preview') ? url : '' }, other: { url } } },
  }));
  const song = { sourceId: 'qqmusic', sourceSongId: 'Qq123', sourceData: { mediaMid: 'Media1' } };
  const before = Date.now();
  const result = await source.getAudioSource(song, 'lossless');
  assert.equal(result.url, url);
  assert.equal(result.quality, 'standard');
  assert.equal(result.preview, true);
  assert.ok(result.expiresAt >= before + 14 * 60 * 1000);
  assert.deepEqual(
    requests.map((r) => r.searchParams.get('quality')),
    ['flac', '320', '128', '128']
  );
  assert.ok(requests.every((r) => r.searchParams.get('mediaId') === 'Media1'));
  assert.equal(requests.at(-1).searchParams.get('preview'), '1');

  const calibrated = await setup(() => ({
    data: { playUrl: { Qq123: { url: 'https://dl.stream.qqmusic.qq.com/M800Qq123Media1.mp3' } } },
  }));
  const high = await calibrated.source.getAudioSource(song, 'lossless');
  assert.equal(high.quality, 'high');
  assert.ok(high.expiresAt >= before + 14 * 60 * 1000);
});

test('empty and untrusted playback links do not reach the host', async () => {
  const song = { sourceId: 'qqmusic', sourceSongId: 'Qq123' };
  const empty = await setup(() => ({ data: { playUrl: { Qq123: { url: '' } } } }));
  await assert.rejects(empty.source.getAudioSource(song, 'standard'), /not-playable/);
  const untrusted = await setup(() => ({
    data: { playUrl: { Qq123: { url: 'https://qq.com.example.org/a' } } },
  }));
  await assert.rejects(untrusted.source.getAudioSource(song, 'standard'), /invalid-response/);
});

test('remote sections use their own IDs and normalize QQ playlist, album and cloud entries', async () => {
  const { source } = await setup(
    (path) =>
      ({
        '/user/playlist': { playlist: [{ tid: 42, dirId: 7, dirName: 'My list' }] },
        '/user/playlist-detail': { songs: [track], total: 1 },
        '/user/albums': { code: 401 },
        '/recommend/new-albums': { albums: [{ mid: 'Album1', name: 'Album' }] },
        '/getAlbumInfo': {
          response: {
            data: {
              name: 'Album',
              list: [{ songmid: 'Qq123', songname: 'Song', albummid: 'Album1' }],
            },
          },
        },
        '/user/liked-songs': { songs: [track], total: 2, more: true },
        '/user/cloud': { data: [{ song: track, playable: false }], count: 1 },
        '/user/recent-plays': { items: [{ song: track }] },
      })[path]
  );
  for (const section of ['playlists', 'albums', 'favorites', 'cloud', 'recent']) {
    const {
      items: [collection],
    } = await source.listCollections(section);
    const detail = await source.getCollectionDetail(collection.id, collection.kind, {
      limit: 1,
      offset: 0,
    });
    assert.equal(detail.collection.id, collection.id);
    assert.equal(detail.items[0].sourceSongId, 'Qq123');
    if (section === 'cloud') assert.equal(detail.items[0].availability, 'unavailable');
    if (section === 'favorites') assert.equal(detail.hasMore, true);
  }
});

test('large account playlists combine consecutive provider pages without truncating the requested window', async () => {
  const { source, requests } = await setup((_path, params) => {
    const offset = Number(params.get('offset'));
    const limit = Number(params.get('limit'));
    const items = Array.from({ length: limit }, (_, i) => ({ ...track, mid: 'Q' + (offset + i) }));
    return { songs: items, total: 300, more: true };
  });
  const page = await source.getCollectionDetail('owned-7-42', 'playlist', {
    limit: 150,
    offset: 10,
  });
  assert.equal(page.items.length, 150);
  assert.equal(page.items[149].sourceSongId, 'Q159');
  assert.equal(page.hasMore, true);
  assert.deepEqual(
    requests.map((r) => r.searchParams.get('offset')),
    ['10', '110']
  );
});

test('reports playback to QQ cloud recent plays once per session when signed in', async () => {
  const song = {
    sourceId: 'qqmusic',
    sourceSongId: 'Qq123',
    publicId: '37',
    title: 'Song',
    artists: [{ name: 'Artist' }],
    durationMs: 180000,
  };
  const anon = await setup(() => ({ code: 200 }), null);
  await anon.source.reportPlayback({ song, sessionId: 'S0', progress: 0, state: 'started' });
  assert.equal(anon.requests.length, 0);

  const authed = await setup(
    () => ({ code: 200 }),
    'qqmusic_local_key=local; qqmusic_session=sealed'
  );
  await authed.source.reportPlayback({ song, sessionId: 'S1', progress: 0, state: 'started' });
  await authed.source.reportPlayback({ song, sessionId: 'S1', progress: 20, state: 'playing' });
  await authed.source.reportPlayback({
    song,
    sessionId: 'S1',
    progress: 180,
    playedSec: 180,
    state: 'ended',
    endReason: 'completed',
  });
  assert.equal(authed.requests.length, 1);
  assert.equal(authed.requests[0].pathname, '/user/recent-plays/report');
  assert.equal(authed.requests[0].searchParams.get('songmid'), 'Qq123');
  assert.equal(authed.requests[0].searchParams.get('songid'), '37');
  assert.equal(authed.requests[0].searchParams.get('listenCnt'), '1');

  // Ended fallback reports when started was skipped and listening is qualified.
  await authed.source.reportPlayback({
    song,
    sessionId: 'S2',
    progress: 30,
    playedSec: 30,
    duration: 180,
    state: 'ended',
    endReason: 'switched',
  });
  assert.equal(authed.requests.length, 2);
});
