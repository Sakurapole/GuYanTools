/* eslint-disable @typescript-eslint/no-require-imports -- Isolated Electron test fixtures. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { checkedRoot, fixture } = require('./pooled-integration/index.cjs');
const { sha256, bundleFor } = require('../pool-fixture/package.cjs');

async function probe(api, context) {
  const changes = [];
  const samples = new Map();
  const off = api.desktop.onChanged((event) => changes.push(event));
  await api.commands.register(context.pluginId + '.sample', async ({ widgetId }) => {
    const count = (samples.get(widgetId) || 0) + 1;
    samples.set(widgetId, count);
    return { message: widgetId + '/' + count };
  });
  await api.commands.register(context.pluginId + '.probe', async ({ op, foreign }) => {
    const desktop = api.desktop;
    if (op === 'setup') {
      const initial = await desktop.list();
      let denied = false;
      try {
        await desktop.get(foreign);
      } catch {
        denied = true;
      }
      const { instanceId } = await desktop.pin('demo');
      await desktop.setBounds(instanceId, { x: 23, y: 33, width: 394, height: 211 });
      await desktop.setAppearance(instanceId, {
        customColor: '#234567',
        opacity: 70,
        radius: 11,
        border: false,
      });
      const hidden = await desktop.setVisible(instanceId, false);
      await desktop.setVisible(instanceId, true);
      await desktop.update(instanceId, { title: '实例测试', clickThrough: true });
      await desktop.publish(instanceId, { message: '独立实例', progress: 65 });
      return {
        count: initial.length,
        denied,
        active: hidden.active,
        instance: await desktop.get(instanceId),
      };
    }
    if (op === 'sample' || op === 'web') return desktop.pin(op);
    if (op === 'refresh') {
      const [own] = await desktop.list();
      await desktop.refresh(own.instanceId);
    }
    if (op === 'web-bounds') {
      const [own] = await desktop.list();
      return desktop.setBounds(own.instanceId, { x: 55, y: 64, width: 385, height: 208 });
    }
    if (op === 'remove') {
      const [own] = await desktop.list();
      await desktop.unpin(own.instanceId);
    }
    if (op === 'done') off();
    return { changes: [...changes], count: (await desktop.list()).length };
  });
}

async function checkWorker({ profile, invoke, installWorker, until, read, windows }, foreign) {
  const pluginId = 'test.desktop-instances';
  const sourceRoot = path.join(checkedRoot(profile), 'worker-probe-source');
  const permissions = ['ui.contribute', 'commands.execute', 'desktop.instances.manage'];
  const command = pluginId + '.probe';
  const { manifest, source } = fixture(pluginId, probe, [], {
    permissions,
    activationEvents: ['onCommand:' + command, 'onCommand:' + pluginId + '.sample'],
    idleTimeoutMs: 60000,
    contributes: {
      commands: [
        { id: command, title: 'Probe', resultType: 'object', timeoutMs: 12000 },
        { id: pluginId + '.sample', title: 'Sample', visibility: 'widget', resultType: 'object' },
      ],
      desktopWidgets: [
        { id: 'demo', render: 'card', title: 'Probe', card: { initial: { value: 'Ready' } } },
        {
          id: 'sample',
          render: 'card',
          title: 'Sample',
          card: {},
          dataCommandId: pluginId + '.sample',
        },
        { id: 'web', render: 'declarative', title: 'Web', dataCommandId: pluginId + '.sample' },
      ],
    },
  });
  fs.mkdirSync(sourceRoot);
  fs.mkdirSync(path.join(sourceRoot, 'dist'));
  fs.writeFileSync(path.join(sourceRoot, 'guyantools.plugin.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(sourceRoot, 'dist/worker.js'), source);
  fs.writeFileSync(
    path.join(sourceRoot, 'dist/worker.bundle.json'),
    JSON.stringify({
      ...bundleFor({ contributes: { widgets: [] } }, sha256(Buffer.from(source))),
      desktopWidgets: {},
    })
  );
  await installWorker(pluginId, sourceRoot, permissions);
  const ask = async (op) =>
    (await invoke('executePluginCommand', pluginId, command, { op, foreign })).result;
  const result = await ask('setup');
  assert.equal(result.count, 0);
  assert.equal(result.denied, true);
  assert.equal(result.active, false);
  const { instance } = result;
  assert.equal(instance.title, '实例测试');
  assert.equal(instance.clickThrough, true);
  assert.equal(instance.active, true);
  assert.equal(instance.appearance.customColor, '#234567');
  assert.equal(instance.appearance.opacity, 70);
  assert(Math.abs(instance.bounds.width - 394) <= 1);
  assert(Math.abs(instance.bounds.height - 211) <= 1);
  const row = (await read()).cards.find((c) => c.card.plugin?.instanceId === instance.instanceId);
  assert.equal(row.extension.view.message, '独立实例');
  assert.equal(row.extension.view.progress, 65);
  const removal = await ask('remove');
  assert.equal(removal.count, 0);
  const events = await until(async () => {
    const { changes } = await ask('inspect');
    return changes.some((e) => e.kind === 'removed') && changes;
  }, 'owned desktop events');
  for (const kind of ['created', 'updated', 'removed'])
    assert(events.some((event) => event.kind === kind));
  assert(
    events.every((event) => event.instanceId === instance.instanceId && event.widgetId === 'demo')
  );
  const sample = await ask('sample');
  const value = async () =>
    (await read()).cards.find((c) => c.card.plugin?.instanceId === sample.instanceId)?.extension
      .view.message;
  await until(async () => (await value()) === 'sample/1', 'first shared card data');
  await ask('refresh');
  await until(async () => (await value()) === 'sample/2', 'api.desktop.refresh shared card');
  assert.equal((await ask('remove')).count, 0);
  const web = await ask('web');
  assert.equal(web.render, 'declarative');
  const contents = async () =>
    windows()[0]?.webContents.executeJavaScript('document.body.innerText');
  await until(async () => (await contents())?.includes('web/1'), 'first Web data');
  await ask('refresh');
  await until(
    async () => (await contents())?.includes('web/2'),
    'api.desktop.refresh Web instance'
  );
  const moved = await ask('web-bounds');
  assert.equal(moved.instanceId, web.instanceId);
  assert(Math.abs(moved.bounds.width - 385) <= 1);
  assert(Math.abs(moved.bounds.height - 208) <= 1);
  assert.equal((await ask('remove')).count, 0);
  await until(() => windows().length === 0, 'API unpin releases Web window');
  await ask('done');
  await invoke('uninstallPlugin', pluginId);
  console.log(
    'DESKTOP_WORKER_API_PASS owner scope, pin, get, list, bounds, appearance, hide, show, update, publish, events, shared and Web refresh and unpin'
  );
}

async function checkRust({ profile, invoke, read, update, until }, executable) {
  const id = 'test.desktop-rust';
  const root = path.join(checkedRoot(profile), id);
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(root, 'bin'));
  fs.copyFileSync(executable, path.join(root, 'bin/desktop-card.exe'));
  const permissions = ['ui.native-window', 'ui.contribute', 'commands.execute'];
  const manifest = {
    schemaVersion: '1.1',
    id,
    name: id,
    version: '1.0.0',
    displayName: 'Test desktop Rust',
    description: 'Isolated desktop tests',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.1.0',
    trustLevel: 'trusted',
    runtime: 'native-ui',
    entry: {},
    permissions,
    capabilities: [],
    contributes: {
      commands: [{ id: id + '.read', title: 'Read', visibility: 'widget', resultType: 'object' }],
      desktopWidgets: [
        {
          id: 'inspect',
          title: '原生实例测试',
          render: 'card',
          windowId: 'inspect',
          card: { initial: { message: '等待点击' }, actions: [{ id: 'read', label: '读取' }] },
          actionId: id + '.read',
        },
      ],
    },
    nativeUi: {
      backend: 'slint',
      protocolVersion: 1,
      tokensVersion: '1.0.0',
      entry: { win32: 'bin/desktop-card.exe' },
      windows: [{ id: 'inspect', role: 'desktop-widget' }],
    },
  };
  fs.writeFileSync(path.join(root, 'guyantools.plugin.json'), JSON.stringify(manifest));
  await invoke('registerLocalPlugin', root, permissions);
  await invoke('enablePlugin', id);
  const key = id + '/inspect';
  await until(async () => (await read()).providers.some((p) => p.key === key), 'Rust provider');
  const panel = await update({ key: 'add-extension', text: key });
  const card = panel.cards.find((row) => row.card.plugin?.key === key).card.id;
  const active = async () =>
    (await invoke('listNativeRuntimes')).some((row) => row.pluginId === id);
  assert(!(await active()));
  await update({ key: 'extension-action', card, text: 'read' });
  await until(async () => {
    const { view, busy } = (await read()).cards.find((row) => row.card.id === card).extension;
    if (!busy && view.message !== '等待点击') {
      assert.equal(view.value, '原生实例测试', JSON.stringify(view));
      assert.equal(view.message, '1 个实例');
      return true;
    }
    return false;
  }, 'Rust response');
  assert(await active());
  await until(async () => !(await active()), 'idle native card release');
  await update({ key: 'remove', card, confirmed: true });
  await invoke('uninstallPlugin', id);
  console.log('DESKTOP_RUST_API_PASS button, typed get/list, shared card result, idle exit');
}
module.exports = { checkWorker, checkRust };
