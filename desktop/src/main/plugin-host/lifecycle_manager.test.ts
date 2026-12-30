import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstalledPluginRecord, PluginManifest } from '@/contracts/plugin_host';
import { hasPluginContractChanged, PluginLifecycleManager } from './lifecycle_manager';
import { PluginPaths } from './plugin_paths';

function manifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    schemaVersion: '1.1',
    id: 'example.plugin',
    name: 'example-plugin',
    version: '1.0.0',
    displayName: 'Example Plugin',
    description: 'test',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.2.0',
    trustLevel: 'sandboxed',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
    permissions: [],
    capabilities: [],
    contributes: {},
    ...overrides,
  };
}

function record(nextManifest = manifest(), installSource: InstalledPluginRecord['installSource'] = { type: 'local', value: '/tmp/example' }): InstalledPluginRecord {
  return {
    manifest: nextManifest,
    enabled: true,
    status: 'enabled',
    installSource,
    resolvedEntryPaths: { worker: '/tmp/example/dist/worker.js' },
    approvedPermissions: [],
    installedAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
  };
}

function setup(
  existing: InstalledPluginRecord | undefined,
  onContractChanged = vi.fn(async () => undefined),
  pluginPaths?: PluginPaths
) {
  const records = new Map(existing ? [[existing.manifest.id, existing]] : []);
  const registry = {
    get: vi.fn((id: string) => records.get(id)),
    upsert: vi.fn(async (next: InstalledPluginRecord) => {
      records.set(next.manifest.id, next);
      return next;
    }),
    updateStatus: vi.fn(async () => undefined),
    remove: vi.fn(async (id: string) => records.delete(id)),
  };
  const manifestResolver = { resolveFromPath: vi.fn() };
  const permissionManager = {
    validateManifest: vi.fn(),
    validateCompatibility: vi.fn(),
    validateApprovedPermissions: vi.fn(),
  };
  const manager = new PluginLifecycleManager(
    registry as any,
    manifestResolver as any,
    permissionManager as any,
    {} as any,
    path.join(os.tmpdir(), 'guyantools-lifecycle-test-packages'),
    pluginPaths,
    undefined,
    undefined,
    onContractChanged
  );
  return { manager, registry, manifestResolver, permissionManager, onContractChanged };
}

describe('plugin contract state reset', () => {
  const tempRoots: string[] = [];
  afterEach(async () => {
    await Promise.all(tempRoots.splice(0).map((root) => fs.remove(root)));
  });

  it.each<[string, Partial<PluginManifest>]>([
    ['version', { version: '2.0.0' }],
    ['runtime', { runtime: 'hybrid' }],
    ['workerRuntime', { workerRuntime: 'browser' }],
    ['executionApiVersion', { executionApiVersion: undefined }],
    ['entry', { entry: { worker: 'dist/next-worker.js' } }],
  ])('detects %s changes', (_field, change) => {
    expect(hasPluginContractChanged(manifest(), manifest(change))).toBe(true);
  });

  it('ignores permission-only changes', () => {
    expect(hasPluginContractChanged(manifest(), manifest({ permissions: ['storage.self'] }))).toBe(false);
  });

  it('clears orphaned state when a new local install replaces a retired registry entry', async () => {
    const next = manifest({ version: '2.0.0' });
    const { manager, manifestResolver, onContractChanged } = setup(undefined);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-local-plugin-'));
    tempRoots.push(root);
    manifestResolver.resolveFromPath.mockResolvedValue({
      manifest: next,
      resolvedEntryPaths: { worker: path.join(root, 'dist/worker.js') },
    });

    await manager.registerLocalPlugin(root, { approvedPermissions: [] });

    expect(onContractChanged).toHaveBeenCalledOnce();
    expect(onContractChanged).toHaveBeenCalledWith(undefined, next);
  });

  it('calls the reset hook for a non-builtin local re-registration', async () => {
    const previous = record();
    const next = manifest({ version: '2.0.0', permissions: ['storage.self'] });
    const { manager, manifestResolver, onContractChanged, registry } = setup(previous);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-local-plugin-'));
    tempRoots.push(root);
    manifestResolver.resolveFromPath.mockResolvedValue({
      manifest: next,
      resolvedEntryPaths: { worker: path.join(root, 'dist/worker.js') },
    });

    await manager.registerLocalPlugin(root, { approvedPermissions: [] });

    expect(onContractChanged).toHaveBeenCalledOnce();
    expect(onContractChanged).toHaveBeenCalledWith(previous, next);
    expect(registry.upsert).toHaveBeenCalledOnce();
  });

  it('updates a local directory in place and preserves valid grants', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-local-plugin-'));
    tempRoots.push(root);
    const previous = {
      ...record(manifest({ permissions: ['storage.self'] }), { type: 'local', value: root }),
      localPath: root,
      resolvedEntryPaths: { worker: path.join(root, 'dist/worker.js') },
      approvedPermissions: ['storage.self'] as const,
    } as InstalledPluginRecord;
    const next = manifest({ version: '2.0.0', permissions: ['storage.self'] });
    const { manager, manifestResolver, registry, onContractChanged } = setup(previous);
    manifestResolver.resolveFromPath.mockResolvedValue({
      manifest: next,
      resolvedEntryPaths: { worker: path.join(root, 'dist/worker.js') },
    });

    const updated = await manager.updateLocal(previous.manifest.id);

    expect(updated.enabled).toBe(true);
    expect(updated.manifest.version).toBe('2.0.0');
    expect(updated.approvedPermissions).toEqual(['storage.self']);
    expect(updated.localPath).toBe(root);
    expect(registry.upsert).toHaveBeenCalledOnce();
    expect(onContractChanged).toHaveBeenCalledWith(previous, next);
  });

  it('does not reset state for permission-only changes or builtin records', async () => {
    const localPrevious = record();
    const localSetup = setup(localPrevious);
    const localRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-local-plugin-'));
    tempRoots.push(localRoot);
    localSetup.manifestResolver.resolveFromPath.mockResolvedValue({
      manifest: manifest({ permissions: ['storage.self'] }),
      resolvedEntryPaths: { worker: path.join(localRoot, 'dist/worker.js') },
    });
    await localSetup.manager.registerLocalPlugin(localRoot);

    const builtinSetup = setup(record(manifest(), { type: 'builtin', value: 'resources/example' }));
    const builtinRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-builtin-plugin-'));
    tempRoots.push(builtinRoot);
    builtinSetup.manifestResolver.resolveFromPath.mockResolvedValue({
      manifest: manifest({ version: '2.0.0' }),
      resolvedEntryPaths: { worker: path.join(builtinRoot, 'dist/worker.js') },
    });
    await builtinSetup.manager.registerLocalPlugin(builtinRoot);

    expect(localSetup.onContractChanged).not.toHaveBeenCalled();
    expect(builtinSetup.onContractChanged).not.toHaveBeenCalled();
  });

  it.each(['keep', 'remove'] as const)(
    'applies %s to private files on uninstall',
    async (retention) => {
      const plugin = record();
      const id = plugin.manifest.id;
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-uninstall-'));
      tempRoots.push(root);
      const paths = new PluginPaths(root);
      const { manager, registry } = setup(plugin, undefined, paths);
      const worker = path.join(paths.currentPath(id), plugin.manifest.entry.worker!);
      const privateFile = path.join(paths.dataPath(id), 'state.json');
      const cacheFile = path.join(paths.cachePath(id), 'cached.json');
      await Promise.all([worker, privateFile, cacheFile].map((file) => fs.outputFile(file, '{}')));

      await manager.uninstall(id, retention);

      expect(registry.get(id)).toBeUndefined();
      expect(await fs.pathExists(worker)).toBe(false);
      expect(await fs.pathExists(privateFile)).toBe(retention === 'keep');
      expect(await fs.pathExists(cacheFile)).toBe(retention === 'keep');
    }
  );
});
