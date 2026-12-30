import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
test('browser notes declares its selection permission and matching entry', async () => {
  const manifest = JSON.parse(
    await fs.readFile(new URL('../guyantools.plugin.json', import.meta.url))
  );
  assert.ok(manifest.permissions.includes('browser.selection.read'));
  assert.equal(manifest.contributes.browser[0].commandId, manifest.contributes.commands[0].id);
});
