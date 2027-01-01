import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createPluginMock } from '@guyantools/plugin-sdk';

const root = new URL(
  '../build/win32-' + process.arch + '/bluetooth-audio-receiver/',
  import.meta.url
);
const manifest = JSON.parse(await readFile(new URL('guyantools.plugin.json', root), 'utf8'));
const bundle = await readFile(new URL(manifest.entry.worker, root));
const { activate } = await import('data:text/javascript;base64,' + bundle.toString('base64'));

const devices = [
  { id: '1:1', name: '手机' },
  { id: '1:2', name: '平板' },
];
const idle = { generation: 1, revision: 1, devices, active: null, issue: null };
const connecting = {
  ...idle,
  revision: 2,
  active: { sessionId: '1:2', device: devices[0], connected: false },
};
const connected = { ...idle, revision: 3, active: { ...connecting.active, connected: true } };
const flatten = (node) => (node ? [node, ...(node.children ?? []).flatMap(flatten)] : []);
const text = (node) =>
  flatten(node)
    .map((child) => child.text ?? '')
    .join('')
    .trim();

async function page(t, { allowed = true, visible = true, reply = () => idle } = {}) {
  const permissions = manifest.permissions.filter(
    (permission) => allowed || permission !== 'native.execute'
  );
  const mock = createPluginMock({ pluginId: manifest.id, permissions });
  const controller = new AbortController();
  const sessionId = 'audio';
  const calls = [];
  const listeners = new Set();
  const errors = [];
  const routes = [];
  const invocations = [];
  const api = {
    ...mock.api,
    navigation: { openRoute: async (route) => routes.push(route) },
    nativeCore: {
      onEvent: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      invoke: async (method, payload) => {
        calls.push({ method, payload });
        return structuredClone(await reply(method, payload));
      },
    },
    remoteUI: {
      ...mock.api.remoteUI,
      async send(frame) {
        if (frame.type === 'error') errors.push(frame.message);
        if (frame.type === 'patch')
          invocations.push(...frame.operations.filter((op) => op.op === 'invoke'));
        try {
          await mock.api.remoteUI.send(frame);
        } catch (error) {
          errors.push(String(error));
          throw error;
        }
      },
    },
  };
  t.after(() => {
    controller.abort();
    mock.dispose();
    assert.deepEqual(errors, []);
    assert.equal(listeners.size, 0);
    assert(calls.every((c) => manifest.nativeCore.methods.includes(c.method)));
  });
  await activate(api, await api.getContext(), controller.signal);
  const dispatch = (message) => mock.dispatchRemote({ ...message, sessionId });
  dispatch({
    type: 'mount',
    version: 1,
    widgetId: 'page:main',
    pluginId: manifest.id,
    instanceId: sessionId,
    width: 830,
    height: 610,
    colSpan: 1,
    rowSpan: 1,
    visible,
    interactive: visible,
    theme: 'light',
    locale: 'zh',
  });
  const tree = () => mock.remoteTree(sessionId)?.root;
  const button = (label) =>
    flatten(tree()).find(
      (n) => n.tag === 'gt-button' && (text(n) === label || n.props?.['aria-label'] === label)
    );
  let sequence = 0;
  function click(label) {
    const target = button(label);
    assert(target?.events?.['gt-click'], 'Missing ' + label);
    assert(!target.props?.disabled, label + ' disabled');
    dispatch({
      type: 'event',
      sequence: ++sequence,
      name: 'gt-click',
      detail: { disabled: false },
      nodeId: target.id,
      bindingId: target.events['gt-click'],
    });
  }
  async function wait(predicate) {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (predicate(text(tree()))) return;
      if (errors.length) break;
      await delay(12);
    }
    assert.fail([String(predicate), text(tree()), ...errors].join('\n'));
  }
  function emit(payload, channel = 'receiver.changed') {
    for (const listener of listeners) listener({ channel, payload });
  }
  return { api, routes, dispatch, button, click, wait, emit, calls, listeners, invocations };
}

test('the native binary matches the package digest and has a short relative path', async () => {
  const key = 'win32-' + process.arch + '-msvc';
  const artifact = manifest.nativeCore.artifacts[key];
  assert(artifact.path.length < 40);
  const binary = await readFile(new URL(artifact.path, root));
  assert.equal(createHash('sha256').update(binary).digest('hex'), artifact.sha256);
  assert.equal(
    binary.readUInt16LE(binary.readUInt32LE(0x3c) + 4),
    process.arch === 'x64' ? 0x8664 : 0xaa64
  );
  assert.deepEqual(manifest.permissions.sort(), [
    'commands.execute',
    'native.execute',
    'navigation.open',
    'ui.contribute',
  ]);
});

test('opening the page without native permission shows guidance without starting a process', async (t) => {
  const p = await page(t, { allowed: false });
  await p.wait((body) => body.includes('运行插件原生核心'));
  await p.api.commands.execute(manifest.contributes.commands[0].id);
  assert.deepEqual(p.routes, [manifest.contributes.pages[0].routePath]);
  assert.equal(p.calls.length, 0);
  assert.equal(p.listeners.size, 0);
  assert(!p.button('连接'));
});

test('only explicit actions connect or cancel, using the selected device and current session', async (t) => {
  const p = await page(t, {
    reply(method) {
      if (method === 'receiver.connect') return connecting;
      if (method === 'receiver.disconnect') return { ...idle, revision: 3 };
      if (method === 'receiver.settings') return null;
      return idle;
    },
  });
  await p.wait(() => p.button('连接 手机'));
  assert.deepEqual(
    p.calls.map((c) => c.method),
    ['receiver.refresh']
  );
  p.click('蓝牙设置');
  await p.wait(() => p.calls.length === 2);
  // The mock records the request before its async reply releases the busy guard.
  await new Promise(setImmediate);
  assert.deepEqual(p.calls[1], { method: 'receiver.settings', payload: undefined });
  p.click('连接 手机');
  await p.wait((body) => body.includes('正在连接 手机'));
  assert(p.invocations.some((op) => op.name === 'scrollToPosition' && op.args.top === 0));
  assert(p.button('连接 平板').props.disabled);
  assert(p.button('刷新').props.disabled);
  p.click('取消连接');
  await p.wait(() => p.button('连接 手机'));
  assert.deepEqual(p.calls.slice(2), [
    { method: 'receiver.connect', payload: { deviceId: '1:1' } },
    { method: 'receiver.disconnect', payload: { sessionId: '1:2' } },
  ]);
});

test('the page ignores stale replies, tracks remote disconnection and releases its listener', async (t) => {
  let complete;
  const p = await page(t, {
    reply: () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  });
  await p.wait(() => complete);
  p.emit(connected);
  complete(idle);
  await p.wait((body) => body.includes('已连接 手机') && !p.button('断开连接')?.props.disabled);
  p.emit({ ...idle, revision: 4, issue: 'disconnected' });
  await p.wait((body) => body.includes('音频连接已断开'));
  assert(!p.button('断开连接'));
  p.dispatch({ type: 'dispose' });
  assert.equal(p.listeners.size, 0);
  assert.equal(p.calls.length, 1);
});

test('remounting an active stream without a listed source keeps the disconnect control', async (t) => {
  const p = await page(t, {
    reply: (method) =>
      method === 'receiver.refresh' ? { ...connected, devices: [] } : { ...idle, revision: 4 },
  });
  await p.wait(() => p.button('断开连接'));
  p.click('断开连接');
  await p.wait((body) => body.includes('选择音频来源'));
  assert.deepEqual(p.calls[1].payload, { sessionId: '1:2' });
});

test('errors, Bluetooth off, empty discovery and native restart all allow recovery', async (t) => {
  let response = { ...idle, devices: [], issue: 'radioOff' };
  const p = await page(t, { reply: () => response });
  await p.wait((body) => body.includes('蓝牙已关闭'));
  response = { ...idle, revision: 2, devices: [] };
  p.click('刷新');
  await p.wait((body) => body.includes('还没有可用的音频设备'));
  p.emit({ ...idle, revision: 3, issue: 'timeout' });
  await p.wait((body) => body.includes('连接超时'));
  p.emit({ code: 'NATIVE_CORE_EXITED' }, 'core.failed');
  await p.wait((body) => body.includes('接收器已退出'));
  response = { ...idle, generation: 2 };
  p.click('刷新');
  await p.wait((body) => body.includes('选择音频来源'));
  p.emit(connected);
  await delay(60);
  assert(!p.button('断开连接'));
});

test('hidden pages wait until visible before querying Bluetooth', async (t) => {
  const p = await page(t, { visible: false });
  await p.wait(() => p.listeners.size === 1);
  assert.equal(p.calls.length, 0);
  p.dispatch({ type: 'visibility', visible: true, interactive: true });
  await p.wait((body) => body.includes('选择音频来源'));
  assert.equal(p.calls.length, 1);
});

test('refresh never blocks disconnect or revives an older session', async (t) => {
  let complete;
  let scans = 0;
  const p = await page(t, {
    reply(method) {
      if (method === 'receiver.disconnect') return { ...idle, revision: 5 };
      if (scans++ === 0) return connected;
      return new Promise((resolve) => {
        complete = resolve;
      });
    },
  });
  await p.wait(() => p.button('断开连接'));
  p.click('刷新');
  await p.wait((body) => body.includes('刷新中'));
  p.click('断开连接');
  await p.wait((body) => body.includes('选择音频来源'));
  complete({ ...connected, revision: 4 });
  await p.wait(() => p.button('刷新') && !p.button('刷新').props.disabled);
  assert(!p.button('断开连接'));
  assert.deepEqual(p.calls[2].payload, { sessionId: '1:2' });
});

test('native failures expose recovery steps without leaking OS error data', async (t) => {
  let failure = 'NATIVE_CORE_HASH_MISMATCH';
  const p = await page(t, {
    reply() {
      if (failure) throw Error(failure + ' private-path');
      return idle;
    },
  });
  await p.wait((body) => body.includes('原生核心校验失败') && !body.includes('private-path'));
  failure = 'NATIVE_CORE_PERMISSION_DENIED';
  p.click('刷新');
  await p.wait((body) => body.includes('运行插件原生核心') && !body.includes('private-path'));
  failure = '';
  p.click('刷新');
  await p.wait((body) => body.includes('选择音频来源'));
  p.emit({ ...idle, revision: 2, issue: 'denied' });
  await p.wait((body) => body.includes('Windows 拒绝了连接'));
});
