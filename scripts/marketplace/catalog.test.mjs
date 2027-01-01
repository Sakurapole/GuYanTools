import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { catalogFor, changes, payload, validateSource } from './catalog.mjs';
import { builtinIds, repository, selectProjects } from './projects.mjs';
import { checkSignature } from './signing.mjs';
import { checkWindowsEntry, sha256 } from './package.mjs';

const source = {
  schemaVersion: '1.0',
  marketplaceId: 'sakurapole',
  name: 'Marketplace',
  plugins: [
    {
      id: 'old.plugin',
      version: '0.1.0',
      name: 'Third party',
      repository: 'https://github.com/old/project',
      ref: 'main',
      refType: 'branch',
      resolvedCommit: 'c'.repeat(40),
      permissions: [],
      capabilities: [],
    },
  ],
};
function release(version) {
  const manifest = {
    schemaVersion: '1.1',
    id: 'demo.plugin',
    version,
    name: 'demo',
    displayName: 'Demo',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.2.0',
    runtime: 'worker',
    trustLevel: 'sandboxed',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
    permissions: ['storage.self'],
    capabilities: [],
    contributes: {},
  };
  const text = JSON.stringify(manifest);
  return {
    tag: 'plugins-' + version,
    items: [
      {
        id: manifest.id,
        version,
        archive: 'demo.plugin-' + version + '.zip',
        manifest: text,
        contentSha256: sha256('contents-' + version),
        packageSha256: sha256('zip-' + version),
        manifestSha256: sha256(text),
      },
    ],
  };
}
const newKey = () =>
  generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();

test('only explicitly selected projects can enter a public release', () => {
  assert.equal(selectProjects(['pixi-splash', 'screen-off']).length, 2);
  assert.equal(
    selectProjects(['autohotkey', 'bluetooth-audio-receiver', 'link-downloader']).length,
    3
  );
  assert.throws(() => selectProjects(['../outside']), /Unknown/);
  for (const id of builtinIds)
    assert.throws(() => changes(source, [{ id, version: '1.0.0' }]), /built-in/);
  const item = release('1.0.0').items[0];
  assert.throws(() => changes(source, [item, item]), /duplicate/);
  assert.throws(() => changes(source, [{ ...item, id: 'old.plugin' }]), /Repository conflict/);
});

test('Windows native packages must match the machine type of the shipped executable', () => {
  const [project] = selectProjects(['lyric-island']);
  assert.equal(project.windowsArch, 'arm64');
  const pe = Buffer.alloc(70);
  pe.write('MZ');
  pe.writeUInt32LE(64, 0x3c);
  pe.write('PE', 64);
  pe.writeUInt16LE(0xaa64, 68);
  checkWindowsEntry(pe, ['win32-arm64']);
  assert.throws(() => checkWindowsEntry(pe, ['win32-x64']), /release platform/);
  assert.throws(() => checkWindowsEntry(pe, ['win32-arm64', 'win32-x64']), /release platform/);
  pe.writeUInt16LE(0x8664, 68);
  checkWindowsEntry(pe, ['win32-x64']);
  assert.throws(() => checkWindowsEntry(pe, ['win32-arm64']), /release platform/);
  assert.throws(() => checkWindowsEntry(pe.subarray(0, 65), ['win32-arm64']), /Invalid Windows/);
});

test('a signed upgrade preserves published versions, publisher identity and unrelated entries', async (t) => {
  const previous = process.env.GUYANTOOLS_CATALOG_SIGNING_KEY;
  t.after(() => {
    if (previous === undefined) delete process.env.GUYANTOOLS_CATALOG_SIGNING_KEY;
    else process.env.GUYANTOOLS_CATALOG_SIGNING_KEY = previous;
  });
  process.env.GUYANTOOLS_CATALOG_SIGNING_KEY = newKey();
  const first = await catalogFor(source, release('1.0.0'), 'a'.repeat(40));
  const entry = first.entries[0];
  assert.equal(
    entry.packageUrl,
    repository + '/releases/download/plugins-1.0.0/demo.plugin-1.0.0.zip'
  );
  assert.equal(entry.manifestPath, 'manifests/demo.plugin/1.0.0.json');
  assert.equal(checkSignature(payload(entry), entry.signature), validateSource(first.catalog));
  assert.equal(source.plugins.length, 1);
  const next = { ...release('1.1.0'), signer: first.signer };
  const result = await catalogFor(first.catalog, next, 'b'.repeat(40));
  assert.deepEqual(result.catalog.plugins[0].releases, [entry]);
  assert.deepEqual(result.catalog.plugins[1], source.plugins[0]);
  assert.deepEqual(changes(result.catalog, next.items), []);
  assert.throws(
    () => changes(result.catalog, [{ ...next.items[0], contentSha256: 'f'.repeat(64) }]),
    /Bump/
  );
  assert.throws(() => validateSource({ ...result.catalog, name: 'altered' }), /signature/);
  assert.throws(
    () => checkSignature(payload({ ...entry, version: '2.0.0' }), entry.signature),
    /signature/
  );
  process.env.GUYANTOOLS_CATALOG_SIGNING_KEY = newKey();
  await assert.rejects(catalogFor(first.catalog, next, 'd'.repeat(40)), /publisher/);
});
