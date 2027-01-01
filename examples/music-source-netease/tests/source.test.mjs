import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNeteaseSource } from '../src/netease.ts';

const base = 'http://127.0.0.1:27163';
const item = { id: 7, name: 'Test', ar: [{ name: 'Artist' }], al: { name: 'Album' }, dt: 3000 };

function source(responses, settings = {}, requests = [], secrets = {}) {
  const api = {
    settings: { list: async () => ({ apiBase: base, allowLocalApi: true, ...settings }) },
    network: {
      fetch: async (input) => {
        requests.push(input);
        const { url } = input;
        const value = responses[new URL(url).pathname];
        return { status: value ? 200 : 404, body: value ?? { code: 404 } };
      },
    },
    secrets: {
      get: async (key) => secrets[key] ?? null,
      set: async (key, value) => { secrets[key] = value; },
      delete: async (key) => { delete secrets[key]; },
    },
  };
  return createNeteaseSource(api, new AbortController().signal);
}

const libraryAccount = { 'netease.cookie': 'MUSIC_U=test', 'netease.cookie.origin': 'loopback' };

test('personal daily songs and playlists use independent authenticated endpoints', async () => {
  const calls = [];
  const api = source(
    {
      '/recommend/resource': {
        recommend: [{ id: 17, name: '今天听', picUrl: 'https://a.test/1' }],
      },
      '/recommend/songs': { data: { dailySongs: [item] } },
    },
    {},
    calls,
    libraryAccount
  );
  assert.ok(api.capabilities.includes('recommendations.daily-playlists'));
  const lists = await api.listCollections('daily-playlists');
  assert.deepEqual(
    lists.items.map(({ id, kind }) => [id, kind]),
    [['17', 'playlist']]
  );
  const {
    items: [daily],
  } = await api.listCollections('daily');
  const detail = await api.getCollectionDetail(daily.id, daily.kind);
  assert.equal(detail.items[0].sourceSongId, '7');
  assert.deepEqual(
    calls.map((req) => new URL(req.url).pathname),
    ['/recommend/resource', '/recommend/songs']
  );
  assert.ok(calls.every((req) => req.credential?.secretKey === 'netease.cookie'));
  const guest = source({});
  await assert.rejects(guest.listCollections('daily-playlists'), /auth-required/);
  await assert.rejects(guest.getCollectionDetail('netease-cloud', 'cloud'), /auth-required/);
  await assert.rejects(guest.getCollectionDetail(daily.id, 'daily'), /auth-required/);
});

test('heart mode uses the liked playlist and rotates seeds without changing response order', async () => {
  const calls = [];
  const replies = {
    '/login/status': { profile: { userId: 123 } },
    '/user/playlist': {
      playlist: [
        { id: 99, name: '普通' },
        { id: 42, name: '喜欢', specialType: 5 },
      ],
    },
    '/likelist': { ids: [7, 12] },
    '/playmode/intelligence/list': { data: [{ id: 11 }, { songInfo: item }, { songInfo: item }] },
    '/song/detail': { songs: [{ ...item, id: 11 }] },
  };
  const api = source(replies, {}, calls, libraryAccount);
  const {
    items: [mix],
  } = await api.listCollections('heart');
  for (const id of ['7', '12']) {
    const detail = await api.getCollectionDetail(mix.id, mix.kind);
    const params = calls
      .map((req) => new URL(req.url))
      .filter((url) => url.pathname === '/playmode/intelligence/list')
      .at(-1).searchParams;
    assert.equal(params.get('id'), id);
    assert.equal(params.get('pid'), '42');
    assert.equal(params.get('count'), '30');
    assert.deepEqual(
      detail.items.map((song) => song.sourceSongId),
      ['11', '7']
    );
    assert.equal(detail.hasMore, false);
  }
  replies['/likelist'].ids = [];
  await assert.rejects(api.getCollectionDetail(mix.id, mix.kind), /MUSIC_HEART_NO_FAVORITES/);
});

test('cloud tracks use raw offsets, respect the service limit and keep file names', async () => {
  const calls = [];
  const api = source(
    {
      '/user/cloud': {
        count: 210,
        data: [{}, { songId: 71, fileName: '演出.flac' }],
        hasMore: true,
      },
    },
    {},
    calls,
    libraryAccount
  );
  const page = await api.getCollectionDetail('netease-cloud', 'cloud', { offset: 200, limit: 500 });
  const params = new URL(calls[0].url).searchParams;
  assert.equal(params.get('limit'), '200');
  assert.equal(params.get('offset'), '200');
  assert.equal(page.items[0].title, '演出.flac');
  assert.equal(page.nextOffset, 202);
  assert.equal(page.total, 210);
  assert.equal(page.hasMore, true);
  const list = await api.listCollections('cloud');
  assert.equal(list.items[0].itemsNextOffset, 2);
});

test('search, details, provider playback and absolute word timings', async () => {
  const requests = [];
  const api = source({
    '/cloudsearch': { result: { songs: [item], songCount: 1 } },
    '/song/detail': { songs: [item] },
    '/song/url/v1': { data: [{ url: base + '/media/test' }] },
    '/lyric/new': {
      yrc: { lyric: '[1000,1000](1000,500,0)A(1500,500,0)B' },
      tlyric: { lyric: '[00:00.00]x\n[00:01.00]T' },
    },
  }, {}, requests);
  const page = await api.search('Test', { limit: 10, offset: 0 });
  const song = await api.getSong('7');
  assert.deepEqual(page.items[0], song);
  assert.equal((await api.getAudioSource(song, 'high')).url, base + '/media/test');
  const playbackUrl = new URL(requests[2].url);
  assert.equal(playbackUrl.searchParams.get('level'), 'exhigh');
  assert.equal(playbackUrl.searchParams.has('unblock'), false);
  const line = (await api.getLyrics(song)).lines[0];
  assert.equal(line.words[0].startTime, 1);
  assert.equal(line.translation, 'T');
});

test('fallback to LRC, allow http/https media URLs and reject invalid endpoints', async () => {
  const api = source({
    '/lyric': { lrc: { lyric: '[00:01.00][00:02.00]A' } },
    '/song/url/v1': { data: [{ url: 'ftp://untrusted.invalid/audio' }] },
  });
  const song = { sourceSongId: '7' };
  assert.equal((await api.getLyrics(song)).lines.length, 2);
  await assert.rejects(api.getAudioSource(song, 'high'), /invalid-response/);

  const httpMediaApi = source({
    '/song/url/v1': { data: [{ url: 'http://m701.music.126.net/song.mp3', freeTrialInfo: 'null' }] },
  });
  const before = Date.now();
  const descriptor = await httpMediaApi.getAudioSource(song, 'standard');
  assert.equal(descriptor.url, 'http://m701.music.126.net/song.mp3');
  assert.equal(descriptor.preview, false);
  assert.equal(descriptor.quality, 'standard');
  assert.ok(descriptor.expiresAt >= before + 14 * 60 * 1000);

  const requestedLevels = [];
  const downgradeApi = createNeteaseSource(
    {
      settings: { list: async () => ({ apiBase: base, allowLocalApi: true }) },
      network: {
        fetch: async (input) => {
          const level = new URL(input.url).searchParams.get('level');
          requestedLevels.push(level);
          if (level === 'hires') return { status: 200, body: { data: [{ url: null, fee: 1 }] } };
          return {
            status: 200,
            body: { data: [{ url: 'https://m701.music.126.net/song.flac', level: 'lossless', expi: 1200 }] },
          };
        },
      },
      secrets: { get: async () => null, set: async () => {}, delete: async () => {} },
    },
    new AbortController().signal
  );
  const downgraded = await downgradeApi.getAudioSource(song, 'hires');
  assert.deepEqual(requestedLevels, ['hires', 'lossless']);
  assert.equal(downgraded.quality, 'lossless');
  assert.ok(downgraded.expiresAt >= Date.now() + 1100 * 1000);

  await assert.rejects(
    source({}, { allowLocalApi: false }).getSong('7'),
    /NETEASE_API_BASE_INVALID/
  );
  await assert.rejects(source({ '/song/detail': { code: 429 } }).getSong('7'), /rate-limited/);
});

test('preserves provider refusal for authentication, subscription and unavailable songs', async () => {
  const auth = source({ '/song/url/v1': { data: [{ url: null, code: 403 }] } });
  await assert.rejects(
    auth.getAudioSource({ sourceSongId: '7' }, 'standard'),
    /auth-required/
  );

  const subscription = source({ '/song/url/v1': { data: [{ url: null, code: -110, fee: 1 }] } });
  await assert.rejects(
    subscription.getAudioSource({ sourceSongId: '7' }, 'standard'),
    /subscription-required/
  );

  const unavailable = source({ '/song/url/v1': { data: [{ url: null, code: 404, fee: 0 }] } });
  await assert.rejects(
    unavailable.getAudioSource({ sourceSongId: '7' }, 'standard'),
    /not-playable/
  );
});

test('keeps the optional playback service override', async () => {
  const requests = [];
  const api = source(
    { '/song/url/v1': { data: [{ url: 'https://cdn.example.test/song.mp3' }] } },
    { mediaBase: 'https://media.example.test' },
    requests
  );
  await api.getAudioSource({ sourceSongId: '7' }, 'standard');
  assert.equal(new URL(requests[0].url).origin, 'https://media.example.test');
});

test('forwards a stored cookie only to its matching HTTPS playback origin', async () => {
  const requests = [];
  const api = source(
    { '/song/url/v1': { data: [{ url: 'https://cdn.example.test/song.mp3' }] } },
    { apiBase: 'https://api.example.test', allowLocalApi: false },
    requests,
    {
      'netease.cookie.origin': 'https://api.example.test',
      'netease.cookie': 'MUSIC_U=redacted',
    }
  );
  await api.getAudioSource({ sourceSongId: '7' }, 'standard');
  assert.deepEqual(requests[0].credential, {
    secretKey: 'netease.cookie',
    allowedOrigins: ['https://api.example.test'],
    headerName: 'Cookie',
  });

  const localRequests = [];
  const local = source(
    { '/song/url/v1': { data: [{ url: 'https://cdn.example.test/song.mp3' }] } },
    {},
    localRequests,
    {
      'netease.cookie.origin': 'loopback',
      'netease.cookie': 'MUSIC_U=redacted',
    }
  );
  await local.getAudioSource({ sourceSongId: '7' }, 'standard');
  assert.deepEqual(localRequests[0].credential, {
    secretKey: 'netease.cookie',
    allowedOrigins: [base],
    headerName: 'Cookie',
  });

  const mismatchedLocalRequests = [];
  const mismatchedLocal = source(
    { '/song/url/v1': { data: [{ url: 'https://cdn.example.test/song.mp3' }] } },
    {},
    mismatchedLocalRequests,
    {
      'netease.cookie.origin': 'https://api.example.test',
      'netease.cookie': 'MUSIC_U=redacted',
    }
  );
  await mismatchedLocal.getAudioSource({ sourceSongId: '7' }, 'standard');
  assert.equal(mismatchedLocalRequests[0].credential, undefined);
});

test('returns QR pending state and stores the provider cookie after confirmation', async () => {
  const secrets = {};
  const api = source(
    {
      '/login/qr/key': { data: { unikey: 'qr-key' }, code: 200 },
      '/login/qr/create': {
        data: { qrurl: 'https://music.163.com/login?codekey=qr-key', qrimg: 'data:image/png;base64,AA==' },
        code: 200,
      },
      '/login/qr/check': { code: 803, cookie: 'MUSIC_U=redacted' },
    },
    {},
    [],
    secrets
  );
  const pending = await api.login('qr');
  assert.equal(pending.status, 'checking');
  assert.equal(pending.sessionId, 'qr-key');
  assert.match(pending.qrImage, /^data:image\/png/);
  const signedIn = await api.login('qr:poll:qr-key');
  assert.equal(signedIn.status, 'signed-in');
  assert.equal(secrets['netease.cookie'], 'MUSIC_U=redacted');
  assert.equal(secrets['netease.cookie.origin'], 'loopback');
});

test('keeps QR expiry as a source error state', async () => {
  const api = source({
    '/login/qr/key': { data: { unikey: 'expired-key' }, code: 200 },
    '/login/qr/create': { data: { qrurl: 'https://music.163.com/login?codekey=expired-key' }, code: 200 },
    '/login/qr/check': { code: 800 },
  });
  await api.login('qr');
  const expired = await api.login('qr:poll:expired-key');
  assert.deepEqual(expired, { status: 'error', message: '二维码已过期' });
});

test('reports started scrobble, relay progress, scrobble_v1 settlement, fallback and deduplication', async () => {
  const requests = [];
  const api = source(
    {
      '/relay/play/state/submit': { code: 200 },
      '/scrobble': { code: 200 },
      '/scrobble/v1': { code: 200 },
    },
    {},
    requests,
    { 'netease.cookie': 'MUSIC_U=redacted', 'netease.cookie.origin': 'loopback' }
  );
  const song = {
    sourceId: 'netease',
    sourceSongId: '7',
    title: 'Test',
    artists: [{ name: 'Artist' }],
    album: { id: '99', name: 'Album' },
    durationMs: 180000,
  };
  // started emits /scrobble (time=0) and /relay/play/state/submit once per sessionId.
  await api.reportPlayback({ song, sessionId: 'S1', progress: 0, playedSec: 0, duration: 180, state: 'started' });
  await api.reportPlayback({ song, sessionId: 'S1', progress: 0, playedSec: 0, duration: 180, state: 'started' });
  assert.deepEqual(
    requests.map((r) => new URL(r.url).pathname),
    ['/relay/play/state/submit', '/scrobble', '/relay/play/state/submit']
  );
  assert.equal(new URL(requests[1].url).searchParams.get('sourceid'), '99');
  assert.equal(new URL(requests[1].url).searchParams.get('time'), '0');

  // playing heartbeat only updates relay state.
  requests.length = 0;
  await api.reportPlayback({ song, sessionId: 'S1', progress: 20, playedSec: 20, duration: 180, state: 'playing' });
  assert.deepEqual(requests.map((r) => new URL(r.url).pathname), ['/relay/play/state/submit']);

  // ended with qualified play prefers /scrobble/v1 and deduplicates repeat settlement.
  requests.length = 0;
  await api.reportPlayback({
    song,
    sessionId: 'S1',
    progress: 180,
    playedSec: 175,
    duration: 180,
    quality: 'lossless',
    state: 'ended',
    endReason: 'completed',
  });
  await api.reportPlayback({
    song,
    sessionId: 'S1',
    progress: 180,
    playedSec: 175,
    duration: 180,
    state: 'ended',
    endReason: 'completed',
  });
  assert.deepEqual(
    requests.map((r) => new URL(r.url).pathname),
    ['/relay/play/state/submit', '/scrobble/v1', '/relay/play/state/submit']
  );
  const v1 = new URL(requests[1].url);
  assert.equal(v1.searchParams.get('time'), '175');
  assert.equal(v1.searchParams.get('total'), '180');
  assert.equal(v1.searchParams.get('level'), 'lossless');
  assert.equal(v1.searchParams.get('artist'), 'Artist');

  // Short switched track does not scrobble.
  requests.length = 0;
  await api.reportPlayback({
    song,
    sessionId: 'S2',
    progress: 5,
    playedSec: 5,
    duration: 180,
    state: 'ended',
    endReason: 'switched',
  });
  assert.deepEqual(requests.map((r) => new URL(r.url).pathname), ['/relay/play/state/submit']);

  // Fallback to /scrobble when /scrobble/v1 returns non-200 or fails.
  const fbRequests = [];
  const fbApi = source(
    {
      '/relay/play/state/submit': { code: 200 },
      '/scrobble': { code: 200 },
    },
    {},
    fbRequests,
    { 'netease.cookie': 'MUSIC_U=redacted', 'netease.cookie.origin': 'loopback' }
  );
  await fbApi.reportPlayback({
    song,
    sessionId: 'S3',
    progress: 60,
    playedSec: 60,
    duration: 180,
    state: 'ended',
    endReason: 'switched',
  });
  assert.deepEqual(
    fbRequests.map((r) => new URL(r.url).pathname),
    ['/relay/play/state/submit', '/scrobble/v1', '/scrobble']
  );

  // Signed-out source skips reporting.
  const anonRequests = [];
  const anonApi = source({ '/scrobble': { code: 200 } }, {}, anonRequests);
  await anonApi.reportPlayback({ song, sessionId: 'S4', progress: 0, state: 'started' });
  assert.equal(anonRequests.length, 0);
});

test('only owned playlists are writable and favorite writes preserve the account origin', async () => {
  const calls = [];
  const secrets = { 'netease.cookie': 'MUSIC_U=redacted', 'netease.cookie.origin': 'loopback' };
  const responses = {
    '/login/status': { data: { account: { id: 1001 } } },
    '/user/playlist': {
      playlist: [
        { id: 4, name: 'Favorites', specialType: 5, userId: 1001 },
        { id: 5, name: 'Mine', creator: { userId: 1001 } },
        { id: 6, name: 'Subscribed', userId: 99, subscribed: true },
      ],
    },
    '/likelist': { ids: [7] },
    '/like': { code: 200 },
    '/playlist/tracks': { body: { code: 200 } },
  };
  const api = source(responses, {}, calls, secrets);
  const track = { sourceId: 'netease', sourceSongId: '7' };
  assert.ok(api.capabilities.includes('mutations'));
  assert.deepEqual(
    (await api.listCollections('playlists')).items.filter((x) => x.writable).map((x) => x.id),
    ['5']
  );
  assert.equal(await api.getFavoriteState('7'), true);
  await api.mutateCollection(track, { action: 'setFavorite', liked: false });
  await api.mutateCollection(track, { action: 'addToPlaylist', playlistId: '5' });
  const writes = calls.filter((input) => input.method === 'POST');
  assert.deepEqual(
    writes.map((input) => input.url),
    [base + '/like?id=7&like=false', base + '/playlist/tracks?op=add&pid=5&tracks=7']
  );
  assert.ok(writes.every((input) => input.credential.secretKey === 'netease.cookie'));
  responses['/playlist/tracks'] = { body: { code: 502 } };
  await assert.rejects(
    api.mutateCollection(track, { action: 'addToPlaylist', playlistId: '5' }),
    /MUSIC_SOURCE_WRITE_FAILED/
  );
  secrets['netease.cookie.origin'] = 'https://other.example';
  await assert.rejects(
    api.mutateCollection(track, { action: 'setFavorite', liked: true }),
    /auth-required/
  );
});

test('loads authenticated account avatar, playlists, recent, cloud, and collection detail', async () => {
  const api = source(
    {
      '/login/status': {
        code: 200,
        data: {
          account: { id: 1001 },
          profile: { nickname: '故燕南离', avatarUrl: 'http://p1.music.126.net/avatar.jpg' },
        },
      },
      '/user/playlist': {
        code: 200,
        more: false,
        playlist: [
          {
            id: 5001,
            name: '我喜欢的音乐',
            specialType: 5,
            trackCount: 12,
            coverImgUrl: 'http://p1.music.126.net/fav.jpg',
            creator: { nickname: '故燕南离' },
          },
          {
            id: 5002,
            name: '十年精选',
            specialType: 0,
            trackCount: 2,
            coverImgUrl: 'https://p1.music.126.net/mix.jpg',
            creator: { nickname: '故燕南离' },
          },
        ],
      },
      '/record/recent/song': {
        code: 200,
        data: { list: [{ data: item }] },
      },
      '/user/cloud': {
        code: 200,
        data: [{ songId: 9, songName: 'Cloud Song', artist: 'Cloud Artist', album: 'Cloud Album' }],
      },
      '/playlist/detail': {
        code: 200,
        playlist: {
          id: 5002,
          name: '十年精选',
          trackCount: 1,
          creator: { nickname: '故燕南离' },
        },
      },
      '/playlist/track/all': {
        code: 200,
        songs: [item],
      },
    },
    {},
    [],
    {
      'netease.cookie': 'MUSIC_U=redacted',
      'netease.cookie.origin': 'loopback',
    }
  );

  const auth = await api.getAuthState();
  assert.equal(auth.status, 'signed-in');
  assert.equal(auth.nickname, '故燕南离');
  assert.equal(auth.avatarUrl, 'https://p1.music.126.net/avatar.jpg');

  const playlists = await api.listCollections('playlists');
  assert.equal(playlists.items.length, 2);
  assert.equal(playlists.items[0].kind, 'favorites');
  assert.equal(playlists.items[0].coverUrl, 'https://p1.music.126.net/fav.jpg');

  const recent = await api.listCollections('recent');
  assert.equal(recent.items[0].items?.length, 1);

  const cloud = await api.listCollections('cloud');
  assert.equal(cloud.items[0].items?.[0].title, 'Cloud Song');

  const detail = await api.getCollectionDetail('5002', 'playlist');
  assert.equal(detail?.collection.title, '十年精选');
  assert.equal(detail?.items.length, 1);
  assert.equal(detail?.items[0].title, 'Test');
});

test('sanitizes Set-Cookie attributes on QR login and upgrades hires via jymaster when available', async () => {
  const secrets = {};
  const qrApi = source(
    {
      '/login/qr/key': { data: { unikey: 'qr-clean' }, code: 200 },
      '/login/qr/create': {
        data: { qrurl: 'https://music.163.com/login?codekey=qr-clean' },
        code: 200,
      },
      '/login/qr/check': {
        code: 803,
        cookie:
          'MUSIC_U=svip_token; Max-Age=2592000; Expires=Wed, 27 Jan 2027 00:00:00 GMT; Path=/; HTTPOnly;MUSIC_A=; Max-Age=0; Path=/;__csrf=csrf123; Path=/',
      },
    },
    {},
    [],
    secrets
  );
  await qrApi.login('qr');
  const signedIn = await qrApi.login('qr:poll:qr-clean');
  assert.equal(signedIn.status, 'signed-in');
  assert.equal(secrets['netease.cookie'], 'MUSIC_U=svip_token; __csrf=csrf123');
  assert.equal(secrets['netease.cookie.origin'], 'loopback');

  // Legacy loopback origin still forwards credential on dynamic loopback ports.
  const legacyRequests = [];
  const legacyApi = source(
    { '/song/url/v1': { data: [{ url: 'https://cdn.example.test/song.flac', type: 'flac', br: 999000 }] } },
    {},
    legacyRequests,
    {
      'netease.cookie.origin': 'http://127.0.0.1:19999',
      'netease.cookie': 'MUSIC_U=svip_token',
    }
  );
  const inferred = await legacyApi.getAudioSource({ sourceSongId: '7' }, 'lossless');
  assert.equal(inferred.quality, 'lossless');
  assert.equal(legacyRequests[0].credential?.secretKey, 'netease.cookie');

  // Authenticated hires request probes jymaster when hires downgrades to lossless.
  const probedLevels = [];
  const svipApi = createNeteaseSource(
    {
      settings: { list: async () => ({ apiBase: base, allowLocalApi: true }) },
      network: {
        fetch: async (input) => {
          const level = new URL(input.url).searchParams.get('level');
          probedLevels.push(level);
          if (level === 'hires') {
            return {
              status: 200,
              body: {
                data: [{ url: 'https://m701.music.126.net/song.flac', level: 'lossless', expi: 1200 }],
              },
            };
          }
          return {
            status: 200,
            body: {
              data: [{ url: 'https://m701.music.126.net/master.flac', level: 'jymaster', expi: 1200 }],
            },
          };
        },
      },
      secrets: {
        get: async (key) =>
          key === 'netease.cookie'
            ? 'MUSIC_U=svip_token'
            : key === 'netease.cookie.origin'
              ? 'loopback'
              : null,
        set: async () => {},
        delete: async () => {},
      },
    },
    new AbortController().signal
  );
  const master = await svipApi.getAudioSource({ sourceSongId: '7' }, 'hires');
  assert.deepEqual(probedLevels, ['hires', 'jymaster']);
  assert.equal(master.quality, 'hires');
  assert.equal(master.url, 'https://m701.music.126.net/master.flac');
});
