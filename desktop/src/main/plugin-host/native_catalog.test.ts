import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { PluginManifestResolver, validatePluginManifest } from './manifest_resolver';
import { BuiltinNativePlugins, BUILTIN_NATIVE_PLUGIN_IDS } from './builtin_native_plugins';
import source from '../../../resources/native-plugins/guyantools.text-editor/guyantools.plugin.json';
import catalog from '../../../resources/native-plugins/catalog.json';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function stage(packaged: boolean) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'guyantools-native-catalog-'));
  roots.push(root);
  const directory = path.join(root, source.id);
  const binary = path.join(directory, source.nativeUi.entry.win32);
  await mkdir(path.dirname(binary), { recursive: true });
  const digest = (value: string) => createHash('sha256').update(value).digest('hex');
  const manifest = path.join(directory, 'guyantools.plugin.json');
  await writeFile(manifest, JSON.stringify(source));
  await writeFile(binary, 'test executable');
  await writeFile(
    path.join(directory, 'bin/integrity.json'),
    JSON.stringify({ manifest: digest(JSON.stringify(source)), binary: digest('test executable') })
  );
  const plugins = new BuiltinNativePlugins(root, packaged, new PluginManifestResolver());
  const info = (await plugins.register(source.id))!;
  const record: InstalledPluginRecord = {
    manifest: info.manifest,
    resolvedEntryPaths: info.resolvedEntryPaths,
    installSource: { type: 'builtin', value: directory },
    enabled: true,
    status: 'enabled',
    approvedPermissions: info.manifest.permissions,
    installedAt: '',
    updatedAt: '',
  };
  return { plugins, record, manifest, binary };
}

describe('native app registration', () => {
  it('checks every bundled declaration against the current manifest contract', async () => {
    expect(BUILTIN_NATIVE_PLUGIN_IDS).toEqual(catalog.plugins.map((item) => item.id));
    for (const app of catalog.plugins) {
      const manifest = JSON.parse(
        await readFile(
          path.resolve('resources/native-plugins', app.id, 'guyantools.plugin.json'),
          'utf8'
        )
      );
      expect(() => validatePluginManifest(manifest)).toThrow('PLUGIN_NATIVE_UI_INVALID');
      validatePluginManifest(manifest, { allowTrustedNative: true });
      expect(manifest).toMatchObject({
        id: app.id,
        runtime: app.runtime,
        nativeUi: { backend: app.backend },
      });
    }
  });
  it('requires an HTML worker for a native hybrid', async () => {
    const { record } = await stage(false);
    const hybrid = { ...record.manifest, runtime: 'native-hybrid' as const };
    expect(() => validatePluginManifest(hybrid, { allowTrustedNative: true })).toThrow(
      'PLUGIN_ENTRY_INVALID'
    );
    validatePluginManifest(
      { ...hybrid, entry: { worker: 'worker.html' } },
      { allowTrustedNative: true }
    );
  });
  it('requires current approved builtin identity, permissions and path', async () => {
    const { plugins, record } = await stage(false);
    await plugins.verifyLaunch(record);
    const updates: Partial<InstalledPluginRecord>[] = [
      { installSource: { ...record.installSource, type: 'local' as const } },
      { approvedPermissions: [] },
      { localPath: 'elsewhere' },
      { resolvedEntryPaths: { native: { win32: 'elsewhere' } } },
      { manifest: { ...record.manifest, permissions: [] } },
    ];
    for (const changed of updates) {
      await expect(plugins.verifyLaunch({ ...record, ...changed })).rejects.toThrow(
        'PERMISSION_DENIED'
      );
    }
  });
  it('rejects a modified executable between registration and launch even in development', async () => {
    const { plugins, record, binary } = await stage(false);
    await writeFile(binary, 'changed');
    await expect(plugins.verifyLaunch(record)).rejects.toThrow('BUILTIN_NATIVE_CHANGED');
    await rm(binary);
    expect(await plugins.register(source.id)).toBeNull();
    expect(() => plugins.assertTrusted(record)).toThrow('PERMISSION_DENIED');
  });
  it.each(['manifest', 'binary'] as const)('checks packaged %s hashes', async (file) => {
    const staged = await stage(true);
    await writeFile(staged[file], file === 'binary' ? 'wrong' : JSON.stringify(source, null, 2));
    await expect(staged.plugins.verifyLaunch(staged.record)).rejects.toThrow('INTEGRITY_INVALID');
  });
  it('rejects a backend different from the bundled catalog', async () => {
    const { plugins, manifest } = await stage(false);
    await writeFile(
      manifest,
      JSON.stringify({ ...source, nativeUi: { ...source.nativeUi, backend: 'slint' } })
    );
    await expect(plugins.register(source.id)).rejects.toThrow('BUILTIN_NATIVE_PLUGIN_INVALID');
  });
});
