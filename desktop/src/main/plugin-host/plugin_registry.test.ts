import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { InstalledPluginRecord, PluginManifest } from '@/contracts/plugin_host';
import { dbManager } from '@/core/database';
import { PluginRegistry } from './plugin_registry';

function record(id: string, displayName = id): InstalledPluginRecord {
  return {
    manifest: {
      schemaVersion: '1.1',
      id,
      name: id,
      version: '1.0.0',
      displayName,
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
    } as PluginManifest,
    enabled: true,
    status: 'enabled',
    installSource: { type: 'local', value: id },
    resolvedEntryPaths: { worker: path.join('plugins', id, 'dist', 'worker.js') },
    approvedPermissions: [],
    installedAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
  };
}

describe('PluginRegistry legacy JSON disposal', () => {
  let root: string;

  beforeEach(async () => {
    await dbManager.initializeInMemory();
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-plugin-registry-'));
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  it('discards a legacy JSON registry without importing any records or creating a backup', async () => {
    const registryFile = path.join(root, 'plugins.json');
    await fs.writeJson(registryFile, [
      { type: 'ui', name: 'legacy-ui', pluginName: 'Legacy UI', main: 'dist/index.html' },
      record('legacy-record'),
    ]);
    await fs.writeJson(registryFile + '.bak', [{ name: 'stale-backup' }]);

    const registry = new PluginRegistry(registryFile);
    await registry.initialize();

    expect(registry.list()).toEqual([]);
    expect(await dbManager.getDatabase().listInstalledPlugins()).toEqual([]);
    expect(await fs.pathExists(registryFile)).toBe(false);
    expect(await fs.pathExists(registryFile + '.bak')).toBe(false);
  });

  it('keeps SQLite records unchanged while discarding a conflicting legacy JSON file', async () => {
    const existing = record('sqlite-plugin', 'SQLite record');
    await dbManager.getDatabase().upsertPlugin(JSON.stringify(existing));
    const sqliteBefore = await dbManager.getDatabase().listInstalledPlugins();

    const registryFile = path.join(root, 'plugins.json');
    await fs.writeJson(registryFile, [
      { ...record('sqlite-plugin', 'Legacy replacement'), status: 'failed', enabled: false },
      record('json-only-plugin'),
    ]);
    await fs.writeJson(registryFile + '.bak', [{ name: 'stale-backup' }]);

    const registry = new PluginRegistry(registryFile);
    await registry.initialize();

    const sqliteRecord = JSON.parse(sqliteBefore[0]);
    expect(registry.list()).toEqual([sqliteRecord]);
    expect(registry.get('sqlite-plugin')).toEqual(sqliteRecord);
    expect(registry.get('json-only-plugin')).toBeUndefined();
    expect(await dbManager.getDatabase().listInstalledPlugins()).toEqual(sqliteBefore);
    expect(await fs.pathExists(registryFile)).toBe(false);
    expect(await fs.pathExists(registryFile + '.bak')).toBe(false);
  });
});
