import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPluginMock } from '@guyantools/plugin-sdk';

test('theme changes and permission denial', async (t) => {
  const manifest = JSON.parse(await readFile('guyantools.plugin.json', 'utf8'));
  const mock = createPluginMock({ pluginId: manifest.id, permissions: manifest.permissions });
  t.after(() => mock.dispose());
  assert.equal((await mock.api.getContext()).pluginId, manifest.id);
  let mode;
  const off = mock.api.events.on('theme.changed', event => { mode = event.data.mode; });
  mock.setTheme('dark');
  assert.equal(mode, 'dark');
  off();
  mock.setPermission('storage.self', false);
  await assert.rejects(mock.api.storage.get('example'), /PLUGIN_PERMISSION_DENIED/);
});
