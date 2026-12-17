import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { buildPlugin, validatePlugin } from '@guyantools/plugin-cli';
import { createPluginMock } from '@guyantools/plugin-sdk';

// Keep dependency resolution inside the example without touching its real dist/.
test('pooled Hello page and declarative cards share storage and commands', async (t) => {
  const root = await mkdtemp(join(process.cwd(), '.hello-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of ['guyantools.plugin.json', 'src', 'tsconfig.json', 'index.html'])
    await cp(name, join(root, name), { recursive: true });
  const { outDir } = await buildPlugin(root);
  const manifest = await validatePlugin(root);
  assert.equal(manifest.workerRuntime, 'pooled');
  assert.equal(manifest.contributes.pages[0].id, 'main');
  assert.deepEqual(manifest.entry, { worker: 'dist/worker.js' });
  assert.deepEqual(
    (await readdir(outDir)).filter((name) => name.endsWith('.js') || name.endsWith('.html')),
    ['worker.js']
  );
  const code = await readFile(join(outDir, 'worker.js'), 'base64');
  const { activate } = await import('data:text/javascript;base64,' + code);
  const mock = createPluginMock({ pluginId: manifest.id, permissions: manifest.permissions });
  const { api } = mock;
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    mock.dispose();
  });
  await activate(
    api,
    { ...(await api.getContext()), runtime: manifest.runtime },
    controller.signal
  );
  assert.equal(mock.calls.filter((call) => call.operation === 'worker.ready').length, 1);

  const [greeting, stats] = manifest.contributes.widgets;
  assert.deepEqual([greeting.id, stats.id], ['greeting', 'stats']);
  const scope = { kind: 'widget', instanceId: 'card' };
  await api.settings.set('greetingStyle', 'formal', scope);
  await api.settings.set('greetingName', '小明', scope);
  await api.settings.set('repeatCount', 2, scope);
  const card = await api.commands.execute(greeting.actionId, {
    widgetId: greeting.id,
    instanceId: 'card',
  });
  assert.equal(card.result.message, '首页第 1 次问候，小明，您好！您好！');
  assert.ok(mock.calls.some((call) => call.operation === 'widgets.refresh'));

  const sessionId = 'hello';
  mock.dispatchRemote({
    type: 'mount',
    version: 1,
    sessionId,
    widgetId: 'page:main',
    instanceId: 'main',
    pluginId: manifest.id,
    width: 800,
    height: 600,
    colSpan: 1,
    rowSpan: 1,
    visible: true,
    interactive: true,
    theme: 'light',
    locale: 'zh',
  });
  const flatten = (node) => (node ? [node, ...(node.children ?? []).flatMap(flatten)] : []);
  const nodes = () => flatten(mock.remoteTree(sessionId)?.root);
  async function waitFor(text) {
    for (let i = 0; i < 100; i++) {
      if (nodes().some((node) => node.text?.includes(text))) return;
      await delay(10);
    }
    assert.fail('Missing Remote UI text: ' + text);
  }
  let sequence = 0;
  function click(key) {
    const button = nodes().find((node) => node.props?.['data-action-key'] === key);
    mock.dispatchRemote({
      type: 'event',
      sessionId,
      name: 'click',
      sequence: ++sequence,
      nodeId: button.id,
      bindingId: button.events.click,
    });
  }
  await waitFor('Mock workspace');
  click('greet');
  await waitFor('第 1 次问候。');
  assert.equal(await api.storage.get('greetingCount'), 1);
  const summary = await api.commands.execute(stats.dataCommandId);
  assert.equal(summary.result.value, 2);
  assert.deepEqual(
    summary.result.rows.map((row) => row.value),
    [1, 1]
  );
  let attempts = 0;
  api.network.fetch = async () =>
    ++attempts === 1
      ? { status: 503 }
      : { status: 200, body: { id: 1, title: 'Offline todo', completed: false } };
  click('load-todo');
  await waitFor('重试请求');
  click('load-todo');
  await waitFor('Offline todo');
  controller.abort();
  mock.clearCalls();
  click('greet');
  await delay(0);
  assert.deepEqual(mock.calls, []);
  assert.equal(await api.storage.get('greetingCount'), 1);
});
