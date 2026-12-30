import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildPlugin, validatePlugin } from '../../../packages/plugin-cli/dist/index.js';
import { createPluginMock, isDesktopCardView } from '../../../packages/plugin-sdk/dist/index.js';

test("renders each instance's text independently and never writes plugin storage", async (t) => {
  const root = resolve(import.meta.dirname, '..');
  const { outDir } = await buildPlugin(root);
  const manifest = await validatePlugin(root);
  const [card] = manifest.contributes.desktopWidgets;
  assert.equal(card.render, 'card');
  const source = await readFile(resolve(outDir, 'worker.js'));
  const { activate } = await import('data:text/javascript;base64,' + source.toString('base64'));
  const mock = createPluginMock({ pluginId: manifest.id, permissions: manifest.permissions });
  t.after(() => mock.dispose());
  await activate(mock.api);
  const invoke = async (input = {}) => {
    const { result } = await mock.api.commands.execute(card.dataCommandId, input);
    assert(isDesktopCardView(result));
    return result;
  };
  assert.deepEqual(await invoke({ instanceId: 'card-1', text: 'a\nb' }), { body: 'a\nb' });
  assert.deepEqual(await invoke({ instanceId: 'card-2', text: '  ' }), {
    message: '双击此处填写便签',
  });
  assert.deepEqual(await invoke({ instanceId: 'card-1', text: '<b>text</b>' }), {
    body: '<b>text</b>',
  });
  assert(!mock.calls.some((call) => call.operation.startsWith('storage.')));
});
