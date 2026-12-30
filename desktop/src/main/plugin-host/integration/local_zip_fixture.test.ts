import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginInstallSource, PluginManifest } from '@/contracts/plugin_host';
import { dbManager } from '@/core/database';
import { PluginLifecycleManager } from '../lifecycle_manager';
import { recheckMarketplaceInstall } from '../marketplace_releases';
import { generateSigningKeyPair, signPayload } from '../plugin_signature';
import { PluginManifestResolver } from '../manifest_resolver';
import { PluginPaths } from '../plugin_paths';
import { PluginPermissionManager } from '../permission_manager';
import { PluginRegistry } from '../plugin_registry';
import type { SignaturePolicy } from '../plugin_signature';

const id = 'example.zip-plugin';
const worker = 'export function activate() {}';
const tool = 'fixture native program';
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

function manifest(version: string): PluginManifest {
  return {
    schemaVersion: '1.1',
    id,
    name: id,
    version,
    displayName: 'ZIP example',
    description: 'ZIP install fixture',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.2.0',
    trustLevel: 'sandboxed',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
    permissions: ['ui.contribute', 'commands.execute', 'process.execute'],
    bundledProcesses: {
      'example-tool': {
        platforms: { 'win32-x64': 'bin/tool.exe' },
        sha256: { 'win32-x64': digest(tool) },
      },
    },
    capabilities: [],
    contributes: {},
  };
}

// Small, uncompressed fixtures keep the install tests independent of OS archive tools.
function zip(files: Record<string, string>) {
  const contents: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [file, value] of Object.entries(files)) {
    const name = Buffer.from(file);
    const data = Buffer.from(value);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    header.copy(entry, 6, 4, 28);
    entry.writeUInt32LE(offset, 42);
    contents.push(header, name, data);
    directory.push(entry, name);
    offset += header.length + name.length + data.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...contents, index, end]);
}

describe('local ZIP plugin lifecycle', () => {
  let root: string;
  let archive: string;
  let paths: PluginPaths;
  let registry: PluginRegistry;
  const beforeReplacement = vi
    .fn<(pluginId: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const chooseWorker =
    vi.fn<
      (manifest: PluginManifest, source: PluginInstallSource, worker?: string) => Promise<void>
    >();

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'guyantools-zip-test-'));
    archive = path.join(root, 'plugin.ZIP');
    await dbManager.initializeInMemory();
    paths = new PluginPaths(root);
    registry = new PluginRegistry(path.join(paths.root, 'legacy.json'));
    await registry.initialize();
    beforeReplacement.mockClear();
    chooseWorker.mockReset().mockResolvedValue(undefined);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  });

  function lifecycle(policy: SignaturePolicy = 'warn') {
    return new PluginLifecycleManager(
      registry,
      new PluginManifestResolver(),
      new PluginPermissionManager(),
      {} as ConstructorParameters<typeof PluginLifecycleManager>[3],
      paths.root,
      paths,
      undefined,
      () => policy,
      undefined,
      beforeReplacement,
      chooseWorker
    );
  }

  async function writePackage(version: string, prefix = '', executable = tool) {
    const data = zip({
      [`${prefix}guyantools.plugin.json`]: JSON.stringify(manifest(version)),
      [`${prefix}dist/worker.js`]: worker,
      [`${prefix}bin/tool.exe`]: executable,
    });
    await writeFile(archive, data);
    return data;
  }

  async function release(version: string, executable = tool) {
    const data = await writePackage(version, '', executable);
    const info = manifest(version);
    const packageSha256 = digest(data);
    const { publicKey, privateKey } = generateSigningKeyPair();
    const url = 'https://github.com/example/plugins';
    const ref = 'plugins-' + version;
    return {
      data,
      input: {
        url,
        ref,
        refType: 'tag' as const,
        marketplaceId: 'example',
        expected: {
          ...info,
          [recheckMarketplaceInstall]: vi.fn().mockResolvedValue(undefined),
          packageUrl: url + '/releases/download/' + ref + '/test.zip',
          resolvedCommit: 'a'.repeat(40),
          packageSha256,
          manifestSha256: digest(JSON.stringify(info)),
          signature: {
            algorithm: 'ed25519' as const,
            publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
            signedAt: new Date().toISOString(),
            signature: signPayload(privateKey, [id, version, packageSha256].join('\n')),
          },
        },
      },
    };
  }

  it('installs a signed Release ZIP without Git and restores its digest after a restart', async () => {
    const { input, data } = await release('1.0.0');
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.redirect('https://release-assets.githubusercontent.com/x'))
      .mockResolvedValueOnce(new Response(data));
    vi.stubGlobal('fetch', fetch);
    const manager = lifecycle('enforce');
    const progress = vi.fn();
    const record = await manager.installFromGit(input, progress);
    expect(record).toMatchObject({
      installSource: {
        type: 'marketplace',
        marketplaceId: 'example',
        resolvedCommit: 'a'.repeat(40),
      },
      enabled: false,
      approvedPermissions: [],
      signatureVerified: true,
      packageSha256: digest(data),
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(progress.mock.calls.map(([event]) => event.phase)).toEqual([
      'downloading',
      'extracting',
      'validating',
      'activating',
      'registering',
      'completed',
    ]);
    await registry.initialize();
    expect(registry.get(id)).toMatchObject({
      signatureVerified: true,
      packageSha256: digest(data),
    });
    expect(await readFile(path.join(paths.currentPath(id), 'dist/worker.js'), 'utf8')).toBe(worker);
    expect(await readdir(paths.currentPath(id))).not.toContain('download.zip');
  });

  it('rejects redirects, changed bytes, manifest pins, executable hashes and altered signatures before approval', async () => {
    const { input, data } = await release('1.0.0');
    const bad = await release('1.0.1', 'corrupt');
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.redirect('https://unexpected.invalid/test.zip'))
      .mockResolvedValueOnce(new Response('bad bytes'))
      .mockResolvedValueOnce(new Response(data))
      .mockResolvedValueOnce(new Response(bad.data))
      .mockResolvedValueOnce(new Response(data));
    vi.stubGlobal('fetch', fetch);
    const manager = lifecycle();
    await expect(manager.installFromGit(input)).rejects.toThrow('REDIRECT_DENIED');
    await expect(manager.installFromGit(input)).rejects.toThrow('packageSha256');
    await expect(
      manager.installFromGit({
        ...input,
        expected: { ...input.expected, manifestSha256: 'c'.repeat(64) },
      })
    ).rejects.toThrow('manifestSha256');
    await expect(manager.installFromGit(bad.input)).rejects.toThrow('EXECUTABLE_INVALID');
    input.expected.signature.signature = 'bad';
    await expect(manager.installFromGit(input)).rejects.toThrow('SIGNATURE_INVALID');
    expect(chooseWorker).not.toHaveBeenCalled();
    expect(registry.get(id)).toBeUndefined();
    expect(await readdir(paths.current)).toEqual([]);
  });

  it('rolls back activation if registration fails and retains the previous rollback copy', async () => {
    const manager = lifecycle();
    for (const version of ['1.0.0', '1.0.1', '1.0.2']) {
      const { input, data } = await release(version);
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(data)));
      if (version === '1.0.2') {
        vi.spyOn(registry, 'upsert').mockRejectedValueOnce(new Error('write failed'));
        await expect(manager.installFromGit(input)).rejects.toThrow('write failed');
      } else await manager.installFromGit(input);
    }
    expect(registry.get(id)?.manifest.version).toBe('1.0.1');
    for (const [suffix, version] of [
      ['', '1.0.1'],
      ['.previous', '1.0.0'],
    ]) {
      const file = path.join(paths.currentPath(id) + suffix, 'guyantools.plugin.json');
      expect(JSON.parse(await readFile(file, 'utf8')).version).toBe(version);
    }
    const older = await manager.rollback(id, async () => {});
    expect(older.installSource.archive).toBeUndefined();
    await registry.initialize();
    expect(registry.get(id)?.signatureVerified).toBeFalsy();
  });

  it('keeps an installed package and its metadata when the source ZIP is removed', async () => {
    const data = await writePackage('1.0.0');
    const progress = vi.fn();
    const manager = lifecycle();
    const record = await manager.installFromZip(archive, progress);
    expect(record).toMatchObject({
      manifest: { id, version: '1.0.0' },
      installSource: { type: 'zip', value: archive },
      enabled: false,
      approvedPermissions: [],
      packageSha256: digest(data),
      signatureWarning: 'PLUGIN_SIGNATURE_MISSING',
    });
    expect(progress.mock.calls.map(([event]) => event.phase)).toEqual([
      'extracting',
      'validating',
      'registering',
      'completed',
    ]);
    expect(await readdir(paths.packages)).toEqual([id]);
    expect(chooseWorker).toHaveBeenCalledWith(
      expect.objectContaining({ id }),
      expect.objectContaining({ type: 'zip', value: archive }),
      expect.stringContaining(path.join('dist', 'worker.js'))
    );

    await rm(archive);
    await registry.initialize();
    const persisted = registry.get(id)!;
    expect(persisted.packageSha256).toBe(digest(data));
    const restored = await manager.restoreWorkerEntry({ ...persisted, resolvedEntryPaths: {} });
    expect(await readFile(restored.resolvedEntryPaths.worker!, 'utf8')).toBe(worker);
    expect(await readFile(path.join(persisted.localPath!, 'bin/tool.exe'), 'utf8')).toBe(tool);
    await manager.uninstall(id);
    expect(registry.get(id)).toBeUndefined();
    expect(await readdir(paths.packages)).toEqual([]);
  });

  it('keeps the previous install on failure and accepts a version inside one enclosing folder', async () => {
    const manager = lifecycle();
    await writePackage('1.0.0');
    const previous = await manager.installFromZip(archive);
    await writePackage('2.0.0', 'plugin/', 'wrong fixture executable');
    await expect(manager.installFromZip(archive)).rejects.toThrow('PLUGIN_ZIP_EXECUTABLE_INVALID');
    expect(registry.get(id)).toEqual(previous);
    expect(beforeReplacement).not.toHaveBeenCalled();
    expect(await readdir(paths.packages)).toEqual([id]);

    await writePackage('2.0.0', 'plugin/');
    const next = await manager.installFromZip(archive);
    expect(next.manifest.version).toBe('2.0.0');
    expect(next.approvedPermissions).toEqual([]);
    expect(beforeReplacement).toHaveBeenCalledOnce();
    expect(await readdir(path.join(paths.packages, id))).toEqual([path.basename(next.localPath!)]);
  });

  it('cleans failed extractions and follows the configured signature policy', async () => {
    await writeFile(archive, 'Incomplete archive');
    await expect(lifecycle().installFromZip(archive)).rejects.toThrow('PLUGIN_ZIP_INVALID');
    await writePackage('1.0.0');
    await expect(lifecycle('enforce').installFromZip(archive)).rejects.toThrow(
      'PLUGIN_SIGNATURE_REQUIRED'
    );
    chooseWorker.mockRejectedValueOnce(new Error('已取消插件安装'));
    await expect(lifecycle().installFromZip(archive)).rejects.toThrow('已取消插件安装');
    expect(registry.list()).toEqual([]);
    expect(await readdir(paths.packages)).toEqual([]);
  });
});
