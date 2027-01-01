import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNeteaseSource } from '../src/netease.ts';
import { historyRequest } from '../api/history.mjs';

const base = 'http://127.0.0.1:27480';
const song = { id: 45, name: '归程', ar: [{ name: '原野' }] };
function setup(data, loggedIn = true) {
  const calls = [];
  const source = createNeteaseSource(
    {
      settings: { list: async () => ({ apiBase: base, allowLocalApi: true }) },
      secrets: {
        get: async (key) =>
          loggedIn ? (key === 'netease.cookie' ? 'MUSIC_U=test' : 'loopback') : undefined,
      },
      network: {
        fetch: async (req) => {
          assert.equal(req.credential?.secretKey, 'netease.cookie');
          const url = new URL(req.url);
          calls.push(url);
          const body = data[url.pathname];
          return body ? { status: 200, body } : { status: 503, body: { code: 503 } };
        },
      },
    },
    new AbortController().signal
  );
  return { source, calls };
}

test('listening summary, realtime and rankings are requested separately and keep play counts', async () => {
  const { source, calls } = setup({
    '/listen/data/report': { data: { listenDays: 3, songCount: 4 } },
    '/listen/data/realtime/report': { data: { listenTime: 900 } },
    '/listen/data/song/play/rank': {
      data: {
        list: [
          { songId: 45, playCount: 12 },
          { songInfo: { ...song, id: 46 }, playCount: 6 },
        ],
      },
    },
    '/song/detail': { songs: [song] },
  });
  const result = await source.getHistory('week');
  assert.equal(result.listenSeconds, 900);
  assert.equal(result.listenDays, 3);
  assert.equal(result.rows[0].song.sourceSongId, '45');
  assert.equal(result.rows[0].playCount, 12);
  assert.equal(result.rows[1].playCount, 6);
  assert.equal(result.partial, false);
  assert.ok(calls.slice(0, 3).every((url) => url.searchParams.get('type') === 'week'));
  assert.equal(calls.at(-1).searchParams.get('ids'), '45');
});

test('incomplete reports, annual data and total access return only available metrics', async () => {
  const { source } = setup({
    '/listen/data/year/report': { data: { totalListenTime: 36000 } },
    '/listen/data/total': { data: 72000 },
    '/listen/data/today/song': { data: [{ song, playCount: 3 }] },
    '/listen/data/song/play/rank': { data: [{ song, playCount: 2 }] },
  });
  assert.equal((await source.getHistory('total')).listenSeconds, 72000);
  assert.equal((await source.getHistory('day')).rows[0].playCount, 3);
  assert.equal((await source.getHistory('year')).listenSeconds, 36000);
  const month = await source.getHistory('month');
  assert.ok(month.partial);
  assert.equal(month.rows[0].playCount, 2);
  const guest = setup({}, false);
  await assert.rejects(guest.source.getHistory('month'), /auth-required/);
  await assert.rejects(guest.source.getHistory('song'), /auth-required/);
  assert.equal(guest.calls.length, 0);
});

test('recent records retain timestamps and album and playlist IDs, empty history never falls back to rank', async () => {
  const data = {
    '/record/recent/song': { data: { list: [] } },
    '/record/recent/album': {
      data: { list: [{ playTime: 1700000000, data: { id: 44, name: '唱片' } }] },
    },
    '/record/recent/playlist': { data: { list: [{ data: { id: 45, name: '夜晚' } }] } },
    '/record/recent/voice': { data: { list: [{ data: { name: '声音' } }] } },
  };
  const { source, calls } = setup(data);
  assert.deepEqual((await source.getCollectionDetail('netease-recent', 'recent')).items, []);
  assert.deepEqual(
    calls.map((x) => x.pathname),
    ['/record/recent/song']
  );
  data['/record/recent/song'].data.list.push({ data: song, playTime: 1700000000123 });
  assert.equal((await source.getHistory('song')).rows[0].playedAt, 1700000000123);
  const album = (await source.getHistory('album')).rows[0];
  assert.equal(album.playedAt, 1700000000000);
  assert.equal(album.collection.id, '44');
  assert.equal((await source.getHistory('playlist')).rows[0].collection.kind, 'playlist');
  assert.equal((await source.getHistory('voice')).rows[0].title, '声音');
});

test('managed history routes are signed-in GET reads with strict type and limit boundaries', async () => {
  const run = (path, auth = { cookie: { MUSIC_U: 'test' } }) =>
    historyRequest(new URL(path, base), auth, async (route, params) => ({ route, params }));
  assert.equal(run('/listen/data/total', {}).status, 401);
  assert.equal(run('/listen/data/song/play/rank?type=year').status, 400);
  assert.equal(run('/listen/data/report?type=week&uid=1').status, 400);
  assert.equal(run('/record/recent/song?limit=301').status, 400);
  assert.equal(run('/record/recent/unknown').status, 404);
  assert.equal((await run('/listen/data/realtime/report?type=week')).params.type, 'week');
  assert.equal((await run('/listen/data/report?type=year')).params.type, 'year');
  for (const type of ['song', 'playlist', 'album', 'video', 'voice', 'dj'])
    assert.equal((await run('/record/recent/' + type)).params.limit, 100);
});
