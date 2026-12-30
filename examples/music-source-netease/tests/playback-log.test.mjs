import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { reportPlaybackLog } from '../api/playback-log.mjs';
import { createNeteaseSource } from '../src/netease.ts';

const start = Date.parse('2026-12-28T00:02:00+08:00');
const song = { sourceId: 'netease', sourceSongId: '7', album: { id: '99' }, durationMs: 240000 };
const report = {
  sessionId: 'S1',
  song,
  state: 'started',
  progress: 0,
  playedSec: 0,
  duration: 240,
};

function setup(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  const abort = new AbortController();
  t.after(() => abort.abort());
  const events = [];
  const requests = [];
  const secrets = { 'netease.cookie': 'MUSIC_U=fixture', 'netease.cookie.origin': 'loopback' };
  let recent = { resourceId: '7', playTime: start };
  const api = {
    settings: { list: async () => ({ apiBase: 'http://127.0.0.1:27163', allowLocalApi: true }) },
    secrets: {
      get: async (key) => secrets[key],
      delete: async (key) => {
        delete secrets[key];
      },
    },
    network: {
      async fetch(input) {
        const url = new URL(input.url);
        requests.push(url);
        if (url.pathname === '/record/recent/song') {
          return { status: 200, body: { code: 200, data: { list: [await recent] } } };
        }
        if (url.pathname === '/scrobble') {
          const params = url.searchParams;
          return reportPlaybackLog(
            {
              id: params.get('id'),
              sourceid: params.get('sourceid'),
              startedAt: Number(params.get('startedAt')),
              time: Number(params.get('time')),
              cookie: { MUSIC_U: 'fixture' },
            },
            async (path, data) => {
              assert.equal(path, '/api/feedback/weblog');
              events.push(...JSON.parse(data.logs));
              return { status: 200, body: { code: 200 } };
            }
          );
        }
        return { status: 200, body: { code: 200 } };
      },
    },
  };
  return {
    source: createNeteaseSource(api, abort.signal),
    requests,
    events,
    abort,
    setRecent(entry) {
      recent = entry;
    },
    async tick(ms) {
      t.mock.timers.tick(ms);
      await flush();
    },
  };
}

test('one start event with wall time, no zero-second playend or extra ranking on heartbeats', async (t) => {
  const { source, requests, events, tick } = setup(t);
  await source.reportPlayback(report);
  await source.reportPlayback(report);
  await tick(15000);
  await source.reportPlayback({ ...report, state: 'playing', progress: 92, playedSec: 15 });
  await tick(30000);
  assert.deepEqual(
    events.map((event) => event.action),
    ['startplay']
  );
  assert.equal(events[0].time, start);
  assert.equal(events[0].json.id, '7');
  assert.equal(events[0].json.sourceId, '99');
  assert.equal(events[0].json.time, undefined);
  assert.equal(requests.filter((url) => url.pathname === '/record/recent/song').length, 1);
  assert.equal(
    requests.findLast((url) => url.pathname.includes('/relay/')).searchParams.get('progress'),
    '92'
  );
  assert.equal(
    requests.some((url) => url.pathname === '/scrobble/v1'),
    false
  );
});

test('a delayed 32-minute rollback while paused gets one start-only correction using the original instant', async (t) => {
  const { source, requests, events, tick, setRecent } = setup(t);
  await source.reportPlayback(report);
  await tick(5000);
  // The host sends no further heartbeat while paused.
  setRecent({ data: { id: 7 }, playTime: start - 32 * 60000 });
  await tick(40000);
  await tick(120000);
  assert.deepEqual(
    events.map((event) => [event.action, event.time]),
    [
      ['startplay', start],
      ['startplay', start],
    ]
  );
  assert.equal(requests.filter((url) => url.pathname.includes('/relay/')).length, 1);
  assert.equal(
    requests.some((url) => url.pathname === '/scrobble/v1'),
    false
  );
  await source.reportPlayback({ ...report, state: 'playing', progress: 16, playedSec: 16 });
  assert.equal(events.length, 2);
});

test('no correction for a fresh second-based date, another device’s song, or a missing time', async (t) => {
  const { source, tick, events, setRecent } = setup(t);
  for (const [i, entry] of [
    { resourceId: 7, playTime: start / 1000 },
    { resourceId: 8, playTime: start - 1800000 },
    { data: { id: 7 } },
    { resourceId: 7, playTime: 0 },
    { resourceId: 7, playTime: 45 },
  ].entries()) {
    setRecent(entry);
    await source.reportPlayback({ ...report, sessionId: 'check-' + i });
    await tick(45000);
    assert.equal(events.length, i + 1);
  }
});

test('logging out while paused drops the pending check', async (t) => {
  const { source, tick, requests } = setup(t);
  await source.reportPlayback(report);
  await source.logout();
  await tick(45000);
  assert.equal(
    requests.some((url) => url.pathname === '/record/recent/song'),
    false
  );
});

test('switch, stop or worker shutdown cancels the pending check', async (t) => {
  const { source, tick, requests, abort } = setup(t);
  await source.reportPlayback(report);
  await source.reportPlayback({ ...report, sessionId: 'S2' });
  await source.reportPlayback({ ...report, sessionId: 'S2', state: 'ended', endReason: 'stopped' });
  await tick(45000);
  await source.reportPlayback({ ...report, sessionId: 'S3' });
  abort.abort();
  await tick(45000);
  assert.equal(
    requests.some((url) => url.pathname === '/record/recent/song'),
    false
  );
});

test('stale readback cannot re-submit the old song after the session has ended', async (t) => {
  const { source, tick, events, setRecent } = setup(t);
  const deferred = Promise.withResolvers();
  setRecent(deferred.promise);
  await source.reportPlayback(report);
  await tick(45000);
  await source.reportPlayback({ ...report, state: 'ended', endReason: 'switched', playedSec: 4 });
  deferred.resolve({ resourceId: 7, playTime: start - 1800000 });
  await flush();
  assert.equal(events.length, 1);
});

test('fallback only submits the real duration and never repeats startplay', async () => {
  const events = [];
  await reportPlaybackLog(
    { id: '7', sourceid: '99', time: 75, cookie: { MUSIC_U: 'fixture' } },
    async (_path, data) => {
      events.push(...JSON.parse(data.logs));
      return { status: 200, body: { code: 200 } };
    }
  );
  assert.deepEqual(
    events.map((event) => event.action),
    ['play']
  );
  assert.equal(events[0].json.time, 75);
  assert.equal(events[0].json.end, 'playend');
  const denied = await reportPlaybackLog({ time: 0 }, () => assert.fail('unexpected write'));
  assert.equal(denied.status, 401);
});
