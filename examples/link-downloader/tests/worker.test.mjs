import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createPluginMock } from '@guyantools/plugin-sdk';
import { buildPlugin } from '../../../packages/plugin-cli/dist/index.js';

const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(
  await fs.readFile(path.join(root, 'guyantools.plugin.template.json'), 'utf8')
);
const cache = path.join(root, '.cache');
await fs.mkdir(cache, { recursive: true });
const staging = await fs.mkdtemp(path.join(cache, 'worker-'));
let activate;
try {
  const artifact = { path: 'native/test.exe', sha256: '0'.repeat(64) };
  manifest.nativeCore.artifacts = { 'win32-x64-msvc': artifact };
  await fs.writeFile(path.join(staging, 'guyantools.plugin.json'), JSON.stringify(manifest));
  await fs.cp(path.join(root, 'src'), path.join(staging, 'src'), { recursive: true });
  await buildPlugin(staging);
  const code = await fs.readFile(path.join(staging, manifest.entry.worker));
  ({ activate } = await import('data:text/javascript;base64,' + code.toString('base64')));
} finally {
  if (path.dirname(staging) === cache && /^worker-[a-z0-9]{6}$/i.test(path.basename(staging)))
    await fs.rm(staging, { recursive: true, force: true });
}

const flatten = (node) => (node ? [node, ...(node.children ?? []).flatMap(flatten)] : []);
const label = (node) =>
  flatten(node)
    .map((e) => e.text ?? '')
    .join('')
    .trim();
const sessionId = 'link-page';
const choice = { index: 1, title: '1080p' };
const row = {
  id: 'media-1',
  title: '示例视频',
  kind: 'media',
  source: '本机',
  state: 'ok',
  options: [{ index: 0, title: '720p' }, choice],
  selected: 0,
};

async function mount(t, permissions = manifest.permissions) {
  const mock = createPluginMock({ pluginId: manifest.id, permissions });
  const controller = new AbortController();
  const calls = [];
  const routes = [];
  const listeners = new Set();
  const errors = [];
  const data = { results: [], tasks: [] };
  let seq = 0;
  const api = {
    ...mock.api,
    navigation: { openRoute: async (route) => routes.push(route) },
    files: {
      pickDirectoryGrant: async () => ({ id: 'write-grant', rootPath: 'C:/never-forward-this' }),
    },
    nativeCore: {
      onEvent(callback) {
        listeners.add(callback);
        return () => listeners.delete(callback);
      },
      async invoke(method, payload) {
        calls.push([method, payload]);
        assert(manifest.nativeCore.methods.includes(method));
        if (method === 'link.state')
          return structuredClone({
            running: true,
            version: '2.9.9.1',
            pan: 'ready',
            ffmpeg: true,
            directory: '下载',
            tasks: data.tasks.length,
            results: data.results.length,
            held: false,
            pending: false,
            items: data[payload.view ?? 'results'].slice(
              payload.offset ?? 0,
              (payload.offset ?? 0) + 8
            ),
          });
        if (method === 'link.submit') {
          if (payload.text === 'invalid') throw Error('未识别到可用链接');
          data.results = [structuredClone(row)];
          return { total: 1, added: 1 };
        }
        if (method === 'link.result' && payload.action === 'select')
          data.results[0].selected = payload.index;
        if (method === 'link.result' && payload.action === 'download')
          data.tasks = [
            { ...row, state: 'running', total: 2048, done: 1024, progress: 0.5, speed: 512 },
          ];
        if (method === 'link.task')
          data.tasks[0].state = payload.action === 'pause' ? 'paused' : 'running';
        return { accepted: true };
      },
    },
    remoteUI: {
      ...mock.api.remoteUI,
      async send(frame) {
        if (frame.type === 'error') errors.push(frame.message);
        try {
          await mock.api.remoteUI.send(frame);
        } catch (e) {
          errors.push(String(e));
          throw e;
        }
      },
    },
  };
  t.after(() => {
    controller.abort();
    mock.dispose();
    assert.deepEqual(errors, []);
  });
  await activate(api, { ...(await api.getContext()), runtime: 'worker' }, controller.signal);
  mock.dispatchRemote({
    type: 'mount',
    version: 1,
    sessionId,
    instanceId: sessionId,
    widgetId: 'page:main',
    pluginId: manifest.id,
    width: 940,
    height: 660,
    colSpan: 1,
    rowSpan: 1,
    visible: true,
    interactive: true,
    theme: 'light',
    locale: 'zh',
  });
  const nodes = () => flatten(mock.remoteTree(sessionId)?.root);
  const button = (title) => nodes().find((n) => n.tag === 'gt-button' && label(n) === title);
  const control = (tag) => nodes().find((n) => n.tag === tag);
  const text = () => label(mock.remoteTree(sessionId)?.root);
  const wait = async (predicate) => {
    for (let i = 0; i < 180; i++) {
      if (predicate()) return;
      await delay(15);
    }
    assert.fail([String(predicate), text(), ...errors].join('\n'));
  };
  function event(node, name, detail) {
    assert(node?.events?.[name], 'Missing ' + name);
    assert(!node.props?.disabled, 'disabled control');
    mock.dispatchRemote({
      type: 'event',
      sessionId,
      sequence: ++seq,
      nodeId: node.id,
      bindingId: node.events[name],
      name,
      detail,
    });
  }
  const click = (name) => event(button(name), 'gt-click', { disabled: false });
  const input = (value) => event(control('gt-textarea'), 'gt-input', { value });
  const action = (name) => calls.filter(([method]) => method === 'link.' + name).at(-1)?.[1];
  await wait(() => button('解析链接'));
  assert(nodes().some((node) => node.props?.['data-ui-components'] === 'guyantools'));
  return {
    mock,
    api,
    data,
    calls,
    routes,
    listeners,
    nodes,
    button,
    control,
    text,
    wait,
    event,
    click,
    input,
    action,
  };
}

test('sends the original share text, selects a real format and controls one queue', async (t) => {
  const page = await mount(t);
  const text = '分享 https://example.org/a 提取码 abcd\nBV1xx411c7mD';
  page.input(text);
  await page.wait(() => !page.button('解析链接')?.props?.disabled);
  page.click('解析链接');
  await page.wait(() => page.button('下载'));
  assert.equal(page.action('submit').text, text);
  assert.equal(page.control('gt-textarea').props.value, '');
  page.event(page.control('gt-select'), 'gt-change', { value: 1 });
  await page.wait(() => page.control('gt-select').props.value === 1);
  page.click('下载');
  await page.wait(() => page.button('暂停'));
  assert.deepEqual(page.action('result'), { action: 'download', id: row.id, ...choice });
  assert(page.text().includes('512 B/s'));
  page.click('暂停');
  await page.wait(() => page.button('继续'));
  page.click('继续');
  await page.wait(() => page.button('暂停'));
  page.click('取消');
  await page.wait(() => page.button('确认取消'));
  assert.equal(page.action('task').action, 'resume');
  page.click('确认取消');
  await page.wait(() => page.action('task')?.action === 'cancel');
});

test('only a directory grant crosses the host boundary and import tools reach their targets', async (t) => {
  const page = await mount(t);
  await page.wait(() => page.button('保存到 下载'));
  page.click('保存到 下载');
  await page.wait(() => page.action('directory'));
  assert.deepEqual(page.action('directory'), { directoryGrantId: 'write-grant' });
  for (const [label, target] of [
    ['文本文件', 'text'],
    ['二维码', 'qr'],
    ['BT 种子', 'torrent'],
    ['Telegram', 'telegram'],
    ['网页嗅探', 'sniff'],
    ['网盘账号', 'accounts'],
    ['设置', 'settings'],
    ['历史记录', 'history'],
    ['收藏夹', 'favorites'],
    ['完整窗口', 'main'],
  ]) {
    await page.wait(() => page.button(label) && !page.button(label).props?.disabled);
    page.click(label);
    await page.wait(() => page.action('open')?.target === target);
  }
});

test('rejects credential-bearing or non-web browser input and preserves drafts after an error', async (t) => {
  const page = await mount(t);
  const command = manifest.id + '.browser';
  for (const url of [
    'javascript:alert(1)',
    'file:///secret',
    'https://user:pass@example.org/',
    'https://a.org/ https://b.org/',
  ])
    await assert.rejects(page.api.commands.execute(command, { linkUrl: url }));
  assert.equal(page.action('submit'), undefined);
  await page.api.commands.execute(command, {
    linkUrl: 'https://example.org/test',
    cookie: 'ignored',
  });
  assert.deepEqual(page.action('submit'), { text: 'https://example.org/test' });
  assert.deepEqual(page.routes, [manifest.contributes.pages[0].routePath]);
  page.input('invalid');
  await page.wait(() => !page.button('解析链接').props.disabled);
  page.click('解析链接');
  await page.wait(() => page.text().includes('未识别到'));
  assert.equal(page.control('gt-textarea').props.value, 'invalid');
});

test('permission denial does not start native code', async (t) => {
  const page = await mount(
    t,
    manifest.permissions.filter((p) => p !== 'network.unrestricted')
  );
  assert(page.text().includes('管理权限'));
  assert(page.button('完整窗口').props.disabled);
  await assert.rejects(
    page.api.commands.execute(manifest.id + '.browser', { linkUrl: 'https://example.org/' })
  );
  assert.equal(page.calls.length, 0);
});

test('pagination, opaque share IDs, visibility and disposal', async (t) => {
  const page = await mount(t);
  page.data.results = Array.from({ length: 9 }, (_, i) => ({
    id: String(i),
    kind: 'pan',
    title: '文件 ' + i,
    source: '网盘',
    state: 'list',
    options: [],
  }));
  for (const cb of page.listeners) cb({ channel: 'link.changed' });
  await page.wait(() => page.button('下一页'));
  page.click('下一页');
  await page.wait(() => page.text().includes('文件 8'));
  page.click('选择内容');
  await page.wait(() => page.action('result'));
  assert.deepEqual(page.action('result'), { action: 'details', id: '8' });
  page.mock.dispatchRemote({ type: 'visibility', sessionId, visible: false, interactive: false });
  const before = page.calls.length;
  for (const cb of page.listeners) cb({ channel: 'link.changed' });
  await delay(1650);
  assert.equal(page.calls.length, before);
  page.mock.dispatchRemote({ type: 'dispose', sessionId });
  assert.equal(page.listeners.size, 0);
});
