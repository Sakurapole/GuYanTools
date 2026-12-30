import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildPlugin, validatePlugin } from '../../../packages/plugin-cli/dist/index.js';
import { createPluginMock } from '../../../packages/plugin-sdk/dist/index.js';

test('one pooled worker serves both desktop contributions, coalesces clicks and disposes cleanly', async (t) => {
  const root = resolve(import.meta.dirname, '..');
  const { outDir } = await buildPlugin(root);
  const manifest = await validatePlugin(root);
  const [remote, card] = manifest.contributes.desktopWidgets;
  assert.equal(remote.entry, manifest.entry.worker);
  const bytes = await readFile(resolve(outDir, 'worker.js'));
  const { activate } = await import('data:text/javascript;base64,' + bytes.toString('base64'));
  const mock = createPluginMock({ pluginId: manifest.id, permissions: manifest.permissions });
  t.after(() => mock.dispose());
  const lifetime = new AbortController();
  await activate(mock.api, await mock.api.getContext(), lifetime.signal);
  const sessionId = 'isolated';
  const send = mock.dispatchRemote;
  send({
    type: 'mount',
    version: 1,
    sessionId,
    pluginId: manifest.id,
    widgetId: remote.id,
    instanceId: 'desktop-test',
    theme: 'light',
    locale: 'zh',
    visible: true,
    interactive: true,
    width: 330,
    height: 166,
    ...remote.size,
  });
  await settle();
  const count = () => mock.remoteTree(sessionId).root.children[0].children[0].text;
  const click = (sequence) =>
    send({ sessionId, type: 'event', name: 'click', bindingId: 1, nodeId: 4, sequence });
  assert.equal(count(), '0 / 8');
  click(1);
  click(1);
  click(2);
  await settle();
  assert.equal(count(), '2 / 8');
  assert.equal(mock.calls.filter((call) => call.operation === 'widgets.refresh').length, 2);
  send({ sessionId, type: 'visibility', visible: false, interactive: false });
  await mock.api.commands.execute(card.actionId);
  await settle();
  assert.equal(count(), '2 / 8');
  send({ sessionId, type: 'visibility', visible: true, interactive: true });
  await settle();
  assert.equal(count(), '3 / 8');
  const result = await mock.api.commands.execute(card.dataCommandId);
  assert.equal(result.result.progress, 37.5);
  send({ sessionId, type: 'dispose' });
  lifetime.abort();
  assert.equal(mock.remoteTree(sessionId), undefined);
});
