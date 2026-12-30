import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { supportsStandaloneWindow, type InstalledPluginRecord } from '@/contracts/plugin_host';
import { PluginManifestResolver, validatePluginManifest } from './manifest_resolver';
import source from '../../../../native_apps/apps/text-editor/guyantools.plugin.json';
import island from '../../../../native_apps/apps/lyric-island/guyantools.plugin.json';
import widgets from '../../../../native_apps/apps/desktop-widgets/guyantools.plugin.json';
import { PluginContributionAssembler } from './contribution_assembler';
import { resolveNativePluginExecutable } from './native_plugin_security';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function stage() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'guyantools-native-local-'));
  roots.push(root);
  const directory = path.join(root, source.id);
  const binary = path.join(directory, source.nativeUi.entry.win32);
  await mkdir(path.dirname(binary), { recursive: true });
  const manifest = path.join(directory, 'guyantools.plugin.json');
  await writeFile(manifest, JSON.stringify(source));
  await writeFile(binary, 'test executable');
  const info = await new PluginManifestResolver().resolveFromDirectory(directory, {
    allowTrustedNative: true,
  });
  const record: InstalledPluginRecord = {
    manifest: info.manifest,
    resolvedEntryPaths: info.resolvedEntryPaths,
    installSource: { type: 'local', value: directory },
    enabled: true,
    status: 'enabled',
    approvedPermissions: info.manifest.permissions,
    installedAt: '',
    updatedAt: '',
  };
  return { record, manifest, binary, directory, root };
}

describe('native app registration', () => {
  it.each([island, widgets])('offers $id settings only when enabled and approved', (app) => {
    const manifest: unknown = app;
    validatePluginManifest(manifest, { allowTrustedNative: true });
    const record: InstalledPluginRecord = {
      manifest,
      resolvedEntryPaths: {},
      installSource: { type: 'local', value: app.id },
      enabled: true,
      status: 'enabled',
      approvedPermissions: manifest.permissions,
      installedAt: '',
      updatedAt: '',
    };
    const assembler = new PluginContributionAssembler();
    const cards = assembler.listWidgets([record]);
    expect(cards).toHaveLength(1);
    expect(cards[0].contribution).toMatchObject({
      target: 'home',
      id: 'settings',
      actionId: app.id + '.open',
      actionLabel: '打开设置',
    });
    expect(cards[0].contribution.dataCommandId).toBeUndefined();
    expect(assembler.listWidgets([{ ...record, enabled: false }])).toEqual([]);
    for (const permission of ['commands.execute', 'ui.contribute']) {
      const approvedPermissions = manifest.permissions.filter((p) => p !== permission);
      expect(assembler.listWidgets([{ ...record, approvedPermissions }])).toEqual([]);
    }
  });

  it('checks the example Rust manifests without a host catalog', async () => {
    const apps = path.resolve(__dirname, '../../../../native_apps/apps');
    for (const name of await readdir(apps)) {
      const json = await readFile(path.join(apps, name, 'guyantools.plugin.json'), 'utf8').catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        }
      );
      if (!json) continue;
      const manifest = JSON.parse(json);
      expect(() => validatePluginManifest(manifest)).toThrow('PLUGIN_NATIVE_UI_INVALID');
      validatePluginManifest(manifest, { allowTrustedNative: true });
    }
  });
  it('accepts installed tools and rejects missing approvals, unknown roots and substituted paths', async () => {
    const { record, binary, directory } = await stage();
    expect(supportsStandaloneWindow(record)).toBe(true);
    expect(supportsStandaloneWindow({ ...record, approvedPermissions: [] })).toBe(false);
    const platform = process.platform;
    record.manifest.nativeUi!.entry[platform] = source.nativeUi.entry.win32;
    record.resolvedEntryPaths.native![platform] = binary;
    await expect(resolveNativePluginExecutable(record)).resolves.toMatchObject({ platform });
    const fromZip: InstalledPluginRecord = {
      ...record,
      localPath: directory,
      installSource: { type: 'zip', value: path.join(path.dirname(directory), 'plugin.zip') },
    };
    await expect(resolveNativePluginExecutable(fromZip)).resolves.toMatchObject({ platform });
    await expect(
      resolveNativePluginExecutable({
        ...record,
        installSource: { type: 'builtin', value: directory },
      })
    ).rejects.toThrow('SOURCE_INVALID');
    await expect(
      resolveNativePluginExecutable({ ...record, approvedPermissions: [] })
    ).rejects.toThrow('PERMISSION_DENIED');
    await expect(
      resolveNativePluginExecutable({
        ...record,
        resolvedEntryPaths: { native: { [platform]: path.join(directory, 'other.exe') } },
      })
    ).rejects.toThrow('PATH_INVALID');
    const session = {
      nativeEntry: source.nativeUi.entry.win32,
      rootPath: directory,
      pluginId: record.manifest.id,
      host: '127.0.0.1' as const,
      sessionToken: 'a'.repeat(32),
      startedAt: new Date().toISOString(),
    };
    await expect(resolveNativePluginExecutable(record, session)).resolves.toMatchObject({
      platform,
    });
    await expect(resolveNativePluginExecutable(fromZip, session)).rejects.toThrow('SOURCE_MISMATCH');
    await expect(
      resolveNativePluginExecutable(record, { ...session, rootPath: path.dirname(directory) })
    ).rejects.toThrow('SOURCE_MISMATCH');
    await expect(
      resolveNativePluginExecutable(record, { ...session, nativeEntry: '../outside.exe' })
    ).rejects.toThrow('SOURCE_MISMATCH');
    await expect(
      resolveNativePluginExecutable(record, { ...session, nativeEntry: 'nonexistent.exe' })
    ).rejects.toThrow();
  });

  it('rejects runtime directory escapes including a swapped bin junction', async () => {
    const { record, root, directory } = await stage();
    const platform = process.platform;
    record.manifest.nativeUi!.entry[platform] = source.nativeUi.entry.win32;
    record.resolvedEntryPaths.native![platform] = path.join(directory, source.nativeUi.entry.win32);
    const outside = path.join(root, 'other');
    await mkdir(outside);
    await writeFile(path.join(outside, 'text-editor.exe'), 'outside');
    await rm(path.join(directory, 'bin'), { recursive: true });
    await symlink(outside, path.join(directory, 'bin'), 'junction');
    await expect(resolveNativePluginExecutable(record)).rejects.toThrow('PATH_INVALID');
    await expect(
      new PluginManifestResolver().resolveFromDirectory(directory, { allowTrustedNative: true })
    ).rejects.toThrow('PLUGIN_NATIVE_UI_INVALID');
  });
});
