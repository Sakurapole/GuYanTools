import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

test('MV3 manifest declares service worker and active tab path', async () => {
  const root = path.dirname(fileURLToPath(new URL('../build.mjs', import.meta.url)));
  await execFileAsync(process.execPath, ['build.mjs'], { cwd: root });
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.base.json')));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.service_worker, 'service-worker.js');
  assert.ok(manifest.permissions.includes('activeTab'));
  assert.ok(!manifest.permissions.includes('nativeMessaging'));
  assert.ok(manifest.host_permissions.includes('http://127.0.0.1:32145/*'));
  const serviceWorker = await fs.readFile(path.join(root, 'service-worker.js'), 'utf8');
  assert.match(serviceWorker, /fetch\(LOOPBACK_ENDPOINT/);
  assert.doesNotMatch(serviceWorker, /sendNativeMessage/);
  const popup = await fs.readFile(path.join(root, 'popup.js'), 'utf8');
  assert.match(popup, /Pair browser/);
  assert.match(popup, /Pairing active/);
  assert.match(popup, /Forget pairing/);
  assert.match(popup, /Plugin actions/);
  assert.match(popup, /Download interception/);
  await fs.access(path.join(root, 'dist', 'download-adapter.js'));
});
