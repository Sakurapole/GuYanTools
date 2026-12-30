import { test } from 'node:test';
import assert from 'node:assert/strict';

test('activation starts the managed service, persists its origin, and stops it on abort', async () => {
  const { activate } = await import('../dist/worker.js');
  const writes = [];
  let unregister = 0;
  let stopped = 0;
  const controller = new AbortController();
  const api = {
    settings: {
      list: async () => ({ apiBase: '', apiManaged: true }),
      set: async (key, value) => writes.push([key, value]),
    },
    process: {
      ensureService: async (id) => { assert.equal(id, 'netease-api'); return { origin: 'http://127.0.0.1:35555' }; },
      stopService: async (id) => { assert.equal(id, 'netease-api'); stopped++; },
    },
    music: { sources: { register: async () => ({ unregister: async () => { unregister++; } }) } },
    network: { fetch: async () => ({ status: 200, body: { code: 200 } }) },
    secrets: { get: async () => null, delete: async () => {} },
    lifecycle: { ready: async () => {} },
  };
  await activate(api, {}, controller.signal);
  assert.deepEqual(writes, [
    ['apiBase', 'http://127.0.0.1:35555'],
    ['allowLocalApi', true],
    ['apiManaged', true],
    ['apiStatus', '本机 API 已自动启动'],
  ]);
  controller.abort();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(unregister, 1);
  assert.equal(stopped, 1);
});
