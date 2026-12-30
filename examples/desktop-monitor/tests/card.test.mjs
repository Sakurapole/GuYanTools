import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildPlugin, validatePlugin } from '../../../packages/plugin-cli/dist/index.js';
import { createPluginMock, isDesktopCardView } from '../../../packages/plugin-sdk/dist/index.js';

test('samples only on demand, preserves missing readings and honors permission revocation', async (t) => {
  const root = resolve(import.meta.dirname, '..');
  const { outDir } = await buildPlugin(root);
  const manifest = await validatePlugin(root);
  const [card] = manifest.contributes.desktopWidgets;
  assert.equal(card.render, 'card');
  const source = await readFile(resolve(outDir, 'worker.js'));
  const { activate } = await import('data:text/javascript;base64,' + source.toString('base64'));
  let samples = 0;
  const resourceUsage = () => {
    samples++;
    return { sampledAt: 1, cpuPercent: null, memoryPercent: 24 };
  };
  const mock = createPluginMock({
    pluginId: manifest.id,
    permissions: manifest.permissions,
    resourceUsage,
  });
  t.after(() => mock.dispose());
  await activate(mock.api);
  const invoke = async (input = {}) => {
    const { result } = await mock.api.commands.execute(card.dataCommandId, input);
    assert(isDesktopCardView(result));
    return result;
  };
  assert.equal(samples, 0);
  assert.deepEqual(await invoke(), {
    rows: [
      { label: 'CPU', value: '等待采样' },
      { label: '内存', value: '24%', progress: 24 },
    ],
    refreshAfterMs: 2000,
  });
  assert.equal(samples, 1);
  mock.setPermission('system.metrics.read', false);
  const denied = await invoke();
  assert.match(denied.message, /读取系统资源用量/);
  assert.equal(denied.refreshAfterMs, undefined);
  assert.equal(samples, 1);
});
