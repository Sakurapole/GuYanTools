import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildPlugin, validatePlugin } from '../../../packages/plugin-cli/dist/index.js';
import { createPluginMock, isDesktopCardView } from '../../../packages/plugin-sdk/dist/index.js';

test('returns local time and schedules the next minute without an interval', async (t) => {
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
  const date = new Date(2026, 11, 30, 0, 7, 46, 200);
  t.mock.timers.enable({ apis: ['Date'], now: date.getTime() });
  assert.deepEqual(await invoke(), {
    value: '00:07',
    message: '2026 年 12 月 30 日',
    refreshAfterMs: 13840,
  });
  t.mock.timers.tick(13799);
  assert.equal((await invoke()).refreshAfterMs, 1000);
});
