import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildPlugin, validatePlugin } from '../../../packages/plugin-cli/dist/index.js';
import { createPluginMock } from '../../../packages/plugin-sdk/dist/index.js';

let activate, manifest;
before(async () => {
  const root = resolve(import.meta.dirname, '..');
  const { outDir } = await buildPlugin(root);
  manifest = await validatePlugin(root);
  const code = await readFile(resolve(outDir, 'worker.js'));
  ({ activate } = await import('data:text/javascript;base64,' + code.toString('base64')));
});

async function open(t, resourceUsage, permissions = manifest.permissions) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const mock = createPluginMock({ pluginId: manifest.id, permissions, resourceUsage });
  const life = new AbortController();
  t.after(() => {
    life.abort();
    mock.dispose();
  });
  await activate(mock.api, await mock.api.getContext(), life.signal);
  const widget = manifest.contributes.desktopWidgets[0];
  const send = mock.dispatchRemote;
  const mount = (sessionId, visible = true) =>
    send({
      type: 'mount',
      version: 1,
      sessionId,
      pluginId: manifest.id,
      widgetId: widget.id,
      instanceId: 'desktop-' + sessionId,
      theme: 'light',
      locale: 'zh',
      visible,
      interactive: true,
      width: 300,
      height: 140,
      ...widget.size,
    });
  const show = (sessionId, visible) =>
    send({ type: 'visibility', sessionId, visible, interactive: visible });
  const tick = async () => {
    t.mock.timers.tick(1200);
    await settle();
  };
  const text = (id) =>
    mock.remoteTree(id).root.children.map((node) => node.text ?? node.children[1].text);
  return { mock, life, send, mount, show, tick, text };
}

test('one sample feeds all visible sessions, patches values and releases its timer', async (t) => {
  let reads = 0;
  const f = await open(t, () => ({
    sampledAt: ++reads * 1200,
    cpuPercent: reads === 1 ? null : 25,
    memoryPercent: 40 + reads,
  }));
  f.mount('a');
  f.mount('b');
  await settle();
  assert.equal(reads, 1);
  assert.deepEqual(f.text('a'), ['—', '41%', '等待下一次 CPU 采样']);
  f.show('b', false);
  await f.tick();
  assert.deepEqual(f.text('a'), ['25%', '42%', '最近 2 次采样']);
  assert.equal(f.text('b')[1], '41%');
  f.show('b', true);
  await settle();
  assert.deepEqual(f.text('b'), f.text('a'));
  const revision = f.mock.remoteTree('b').revision;
  f.send({ type: 'resync', sessionId: 'b', revision });
  await settle();
  assert.equal(f.mock.remoteTree('b').revision, revision + 1);
  f.send({ type: 'dispose', sessionId: 'a' });
  f.show('b', false);
  await f.tick();
  assert.equal(reads, 2);
  f.show('b', true);
  await settle();
  assert.equal(reads, 3);
  assert.equal(f.text('b')[2], '最近 1 次采样');
  for (let i = 0; i < 26; i++) await f.tick();
  assert.equal(f.text('b')[2], '最近 24 次采样');
  assert.equal(f.mock.remoteTree('b').root.children[0].children[2].children.length, 24);
  f.life.abort();
  await f.tick();
  assert.equal(reads, 29);
});

test('hidden widgets never read and an in-flight sample cannot update a replacement', async (t) => {
  let done;
  let calls = 0;
  const f = await open(t, () => {
    calls++;
    if (calls === 1)
      return new Promise((resolveSample) => {
        done = resolveSample;
      });
    return { sampledAt: 2000, cpuPercent: 1, memoryPercent: 50 };
  });
  f.mount('a', false);
  await f.tick();
  assert.equal(calls, 0);
  f.show('a', true);
  await settle();
  f.send({ type: 'dispose', sessionId: 'a' });
  f.mount('b');
  assert.equal(calls, 1);
  done({ sampledAt: 1000, cpuPercent: 99, memoryPercent: 99 });
  await settle();
  assert.deepEqual(f.text('b'), ['1%', '50%', '最近 1 次采样']);
  f.send({ type: 'dispose', sessionId: 'b' });
  await f.tick();
  assert.equal(calls, 2);
});

test('missing or revoked grants show a useful message with no polling loop', async (t) => {
  const f = await open(t, () => ({ sampledAt: 100, cpuPercent: 14, memoryPercent: 8 }));
  f.mount('one');
  await settle();
  f.mock.setPermission('system.metrics.read', false);
  await f.tick();
  assert.match(f.text('one')[2], /读取已停止/);
  const count = f.mock.calls.length;
  await f.tick();
  assert.equal(f.mock.calls.length, count);
});

test('UI permission alone does not invoke the sampler', async (t) => {
  const f = await open(t, () => assert.fail('unexpected read'), ['ui.contribute']);
  f.mount('one');
  await f.tick();
  assert.match(f.text('one')[2], /插件权限/);
  assert.ok(!f.mock.calls.some((c) => c.operation === 'system.get-resource-usage'));
});
