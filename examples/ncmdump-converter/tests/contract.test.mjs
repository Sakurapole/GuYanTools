import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('declares a sandboxed bundled ncmdump process and explicit approval permission', async () => {
  const manifest = JSON.parse(await readFile(path.join(root, 'guyantools.plugin.json'), 'utf8'));
  assert.equal(manifest.trustLevel, 'sandboxed');
  assert.equal(manifest.runtime, 'worker');
  assert.equal(
    manifest.bundledProcesses.ncmdump.platforms['win32-x64'],
    'bin/win32-x64/ncmdump.exe'
  );
  assert.ok(manifest.permissions.includes('process.execute'));
  assert.equal(manifest.permissions.includes('ui.native-window'), false);
});

test('does not ship a third-party executable in source checkout', async () => {
  const bin = path.join(root, 'bin', 'win32-x64', 'ncmdump.exe');
  await assert.rejects(readFile(bin));
});
