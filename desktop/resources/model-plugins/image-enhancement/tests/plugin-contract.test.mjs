import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

const root = path.resolve('.');
const manifest = JSON.parse(await readFile(path.join(root, 'guyantools.plugin.json'), 'utf8'));

async function exists(file) {
  try { await access(file); return true; } catch { return false; }
}

test('uses the pooled worker contract without a legacy UI entry', async () => {
  assert.equal(manifest.runtime, 'worker');
  assert.equal(manifest.workerRuntime, 'pooled');
  assert.equal(manifest.executionApiVersion, 1);
  assert.deepEqual(manifest.entry, { worker: 'dist/worker.js' });
  assert.equal(manifest.entry['ui'], undefined);
  assert.ok(manifest.contributes.pages.some((page) => page.id === 'main'));
  assert.ok(manifest.contributes.widgets.some((widget) => widget.id === 'home' && widget.render === 'remote' && widget.remoteUiVersion === 1));
  assert.ok(manifest.permissions.includes('ui.contribute'));
});

test('worker is a real SDK-only activation surface', async () => {
  const worker = await readFile(path.join(root, 'src/worker.ts'), 'utf8');
  const runtime = await readFile(path.join(root, 'src/runtime.ts'), 'utf8');
  assert.match(worker, /export async function activate\s*\(/);
  assert.match(worker, /AbortSignal/);
  for (const api of ['storage', 'settings', 'commands', 'models', 'jobs']) assert.match(runtime, new RegExp('\\.' + api + '\\b'));
  for (const forbidden of ['window.' + 'pluginAPI', 'doc' + 'ument.', '<' + 'iframe', 'Web' + 'ContentsView']) {
    assert.equal(worker.includes(forbidden) || runtime.includes(forbidden), false, forbidden);
  }
});

test('legacy HTML UI was not carried forward and model resources remain available', async () => {
  assert.equal(await exists(path.join(root, 'ui')), false);
  assert.equal(await exists(path.join(root, 'python', 'runner.py')), true);
  const files = await readdir(root, { withFileTypes: true });
  assert.equal(files.some((entry) => entry.isFile() && /\.html?$/i.test(entry.name)), false);
});


test('pooled build emits one worker and a matching bundle index', async () => {
  const workerPath = path.join(root, 'dist', 'worker.js');
  const indexPath = path.join(root, 'dist', 'worker.bundle.json');
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  assert.equal(await exists(workerPath), true);
  assert.equal(index.executionApiVersion, 1);
  assert.deepEqual(index.widgets, { home: 'dist/widgets/home.js' });
  assert.equal(index.assets && typeof index.assets === 'object', true);
  assert.equal((await readdir(path.join(root, 'dist'))).some((name) => /\.html?$/i.test(name)), false);
});
