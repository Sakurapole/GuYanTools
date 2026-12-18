import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { buildPlugin, validatePlugin } from '../../../packages/plugin-cli/dist/index.js';
import {
  createPluginMock,
  validateActivationPolicy,
  validateRemoteWidgetRuntime,
} from '../../../packages/plugin-sdk/dist/index.js';
import poolFixture from '../../../desktop/test/plugin-platform/pool-fixture/package.cjs';

const example = resolve(import.meta.dirname, '..');
async function sandbox(t) {
  const root = await mkdtemp(join(example, '.dashboard-test-'));
  t.after(async () => {
    assert.equal(dirname(root), example);
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

// Exercise what the broker loads, rather than directly importing the TypeScript view.
test('pooled dashboard: Home cards, workspace page, disposal and cold restore', async (t) => {
  const root = await sandbox(t);
  for (const name of ['guyantools.plugin.json', 'tsconfig.json', 'src/worker.ts', 'widgets'])
    await cp(join(example, name), join(root, name), { recursive: true });
  const { outDir } = await buildPlugin(root);
  const manifest = await validatePlugin(root);
  assert.equal(manifest.workerRuntime, 'pooled');
  assert.equal(manifest.executionApiVersion, 1);
  assert.deepEqual(manifest.entry, { worker: 'dist/worker.js' });
  assert.deepEqual((await readdir(outDir)).sort(), [
    'guyantools.plugin.json',
    'worker.bundle.json',
    'worker.js',
  ]);
  const bytes = await readFile(join(outDir, 'worker.js'));
  const index = JSON.parse(await readFile(join(outDir, 'worker.bundle.json'), 'utf8'));
  assert.equal(index.workerSha256, createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(index.widgets, { panel: manifest.contributes.widgets[0].entry });
  const { activate } = await import('data:text/javascript;base64,' + bytes.toString('base64'));
  const pluginId = manifest.id;
  const mock = createPluginMock({
    pluginId,
    permissions: manifest.permissions,
    workspaceKey: 'first',
  });
  t.after(() => mock.dispose());
  const start = async () => {
    const controller = new AbortController();
    await activate(mock.api, await mock.api.getContext(), controller.signal);
    return controller;
  };
  const send = mock.dispatchRemote;
  function mount(sessionId, instanceId, widgetId = 'panel') {
    send({
      type: 'mount',
      version: 1,
      sessionId,
      instanceId,
      pluginId,
      widgetId,
      visible: true,
      interactive: true,
      width: 360,
      height: 165,
      colSpan: 3,
      rowSpan: 2,
      theme: 'dark',
      locale: 'en',
    });
  }
  const nodes = (node) => [node, ...(node.children ?? []).flatMap(nodes)];
  const tree = (id) => mock.remoteTree(id);
  const texts = (id) => nodes(tree(id).root).map((n) => n.text);
  function click(sessionId, sequence, action = 'finish:review') {
    const control = nodes(tree(sessionId).root).find(
      (n) => n.props?.['data-action-key'] === action
    );
    assert(control);
    send({
      type: 'event',
      name: 'click',
      sessionId,
      sequence,
      nodeId: control.id,
      bindingId: control.events.click,
    });
  }
  const first = await start();
  mount('left', 'one');
  mount('right', 'two');
  mount('main', 'generated-1', 'page:main');
  await settle();
  assert.equal(tree('main').root.tag, 'main');
  assert.equal(tree('left').root.props['data-restorable'], true);
  assert.equal(tree('left').root.props['data-update-mode'], 'static');
  assert.deepEqual(
    nodes(tree('left').root)
      .filter((n) => n.events?.click)
      .map((n) => n.props['data-action-key']),
    ['finish:review', 'finish:follow-up', 'finish:plan']
  );
  click('left', 1);
  click('left', 1); // same delivery sequence
  click('left', 2, 'finish:plan');
  click('main', 1, 'finish:follow-up');
  await settle();
  assert(texts('left').includes('Completed: 2'));
  assert(texts('right').includes('Completed: 0'));
  assert(texts('main').includes('Completed: 3'));
  send({ type: 'visibility', sessionId: 'main', visible: false, interactive: false });
  click('right', 1);
  await settle();
  assert(texts('main').includes('Completed: 3'));
  send({ type: 'visibility', sessionId: 'main', visible: true, interactive: true });
  assert(texts('main').includes('Completed: 4'));
  const revision = tree('left').revision;
  send({ type: 'resync', sessionId: 'left', revision });
  assert.equal(tree('left').revision, revision + 1);
  send({ type: 'dispose', sessionId: 'right' });
  assert.equal(tree('right'), undefined);
  first.abort();
  click('left', 3);
  await settle();
  assert(texts('left').includes('Completed: 2'));
  const second = await start();
  mount('fresh', 'one');
  mount('page', 'generated-2', 'page:main');
  await settle();
  assert(texts('fresh').includes('Completed: 2'));
  assert(texts('page').includes('Completed: 4'));
  second.abort();
  mock.setPermission('storage.self', false);
  const ephemeral = await start();
  mount('temporary', 'one');
  await settle();
  assert.equal(tree('temporary').root.props['data-restorable'], false);
  assert(texts('temporary').includes('Session only'));
  click('temporary', 1);
  await settle();
  assert(texts('temporary').includes('Completed: 1'));
  ephemeral.abort();
  assert(mock.calls.every((call) => call.outcome === 'ok'));
});

test('legacy browser package is rejected while pooled benchmark remains valid', async (t) => {
  const root = await sandbox(t);
  const directory = join(root, 'legacy');
  await mkdir(join(directory, 'dist'), { recursive: true });
  const legacy = JSON.parse(await readFile(join(example, 'guyantools.plugin.json'), 'utf8'));
  legacy.runtime = 'hybrid';
  delete legacy.workerRuntime;
  delete legacy.executionApiVersion;
  legacy.entry = { ui: 'dist/index.html', worker: 'dist/worker.html' };
  legacy.contributes.widgets[0].render = 'custom';
  legacy.contributes.widgets[0].entry = 'dist/panel.html';
  await writeFile(join(directory, 'guyantools.plugin.json'), JSON.stringify(legacy));
  await writeFile(join(directory, 'dist', 'worker.html'), '<!doctype html>');
  await assert.rejects(() => validatePlugin(directory), /PLUGIN_RUNTIME_INCOMPATIBLE/);

  const fixture = poolFixture.manifestFor(1);
  validateActivationPolicy(fixture);
  validateRemoteWidgetRuntime(fixture);
  assert.equal(fixture.contributes.widgets[0].id, 'panel');
  const source = poolFixture.workerSource();
  const { activate } = await import(
    'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  );
  const mock = createPluginMock({ pluginId: fixture.id, permissions: fixture.permissions });
  const signal = new AbortController();
  t.after(() => {
    signal.abort();
    mock.dispose();
  });
  await activate(mock.api, await mock.api.getContext(), signal.signal);
  mock.dispatchRemote({
    type: 'mount',
    version: 1,
    sessionId: 'session',
    pluginId: fixture.id,
    instanceId: 'bench-1',
    widgetId: 'panel',
    visible: true,
    interactive: true,
    width: 320,
    height: 180,
    colSpan: 3,
    rowSpan: 2,
    theme: 'light',
    locale: 'en',
  });
  mock.dispatchRemote({
    type: 'event',
    sessionId: 'session',
    nodeId: 4,
    bindingId: 1,
    name: 'click',
    sequence: 1,
  });
  await settle();
  assert.equal(mock.remoteTree('session').root.children[0].children[0].text, 'Completed: 1');
});
