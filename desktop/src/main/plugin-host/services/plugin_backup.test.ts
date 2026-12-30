import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { mkdtemp, writeFile, unlink, rmdir, truncate, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PluginBackupService } from './plugin_backup';
import {
  nativeBackupFiles,
  MAX_BACKUP_BYTES,
  readBackupFile,
  writeBackupFile,
} from './plugin_backup_file';
import { StorageService, type PluginStateDatabase } from './plugin_state';
import { PluginSettingsService } from './plugin_state_settings';
import { WorkspaceService } from './workspace_service';

vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: ['cancelled.json'] })),
    showSaveDialog: vi.fn(async () => ({ canceled: true, filePath: 'cancelled.json' })),
    showMessageBox: vi.fn(async () => ({ response: 0 })),
  },
}));
const schema = {
  count: { type: 'number' as const, title: 'Count', maximum: 9, default: 0 },
  password: { type: 'string' as const, title: 'Password' },
};
const card = { kind: 'widget' as const, instanceId: 'a' };
function setup(quota?: number) {
  const rows = new Map<string, { key: string; value: string; description: string }>();
  const db = {
    getPluginStateValue: async (id: string, key: string) =>
      rows.get('plugin.' + id + '.' + key)?.value ?? null,
    setPluginStateValue: vi.fn(async (id: string, key: string, value: string) => {
      const address = 'plugin.' + id + '.' + key;
      rows.set(address, { key: address, value, description: 'Plugin state: ' + id });
    }),
    deletePluginStateValue: async (id: string, key: string) => {
      rows.delete('plugin.' + id + '.' + key);
    },
    listSettings: async () => [...rows.values()],
    getActiveHomeWorkspaceKey: async () => 'office',
    listHomeWorkspaces: async () => [{ key: 'office', name: 'Office' }],
    getHomeLayoutMetadata: async (workspaceKey: string) => ({
      workspaceKey,
      categories: [
        {
          widgets: ['a', 'b', 'foreign'].map((id) => ({
            id,
            widgetType: 'plugin',
            sourceType: 'plugin',
            widgetConfig: JSON.stringify({
              pluginId: id === 'foreign' ? 'other' : 'demo',
              widgetId: 'clock',
            }),
          })),
        },
      ],
    }),
  } satisfies PluginStateDatabase;
  const storage = new StorageService(() => db, quota);
  const settings = new PluginSettingsService(() => db, new WorkspaceService(() => db));
  const manifest = { id: 'demo', version: '1.0.0', settings: schema };
  let file: string | null = null;
  const files = {
    save: vi.fn(async (_pluginId: string, text: string) => {
      file = text;
      return true;
    }),
    pick: vi.fn(async () => file),
    confirm: vi.fn(async () => true),
  };
  const uninstall = vi.fn(async () => true);
  const service = new PluginBackupService(
    storage,
    (id) => (id === manifest.id ? manifest : undefined),
    uninstall,
    files
  );
  const setFile = (fields: Record<string, unknown>) => {
    file = JSON.stringify({
      format: 'guyantools.plugin-state',
      version: 1,
      pluginVersion: manifest.version,
      pluginId: 'demo',
      kv: { count: 5 },
      settings: {},
      ...fields,
    });
  };
  return {
    db,
    storage,
    settings,
    files,
    uninstall,
    service,
    setFile,
    read: () => JSON.parse(file!),
    manifest,
  };
}

describe('PluginBackupService', () => {
  it('exports only portable state, merges both namespaces in one write and isolates instances', async () => {
    const { db, storage, settings, service, read } = setup();
    await storage.batchPluginState(
      'demo',
      Object.entries({
        count: 1,
        'cache.tmp': 5,
        password: 'private',
        nested: [{ fileGrantId: 'temporary' }],
        handle: 'local',
        opaque: '12345678-1234-4234-b123-123456789abc',
        encoded: JSON.stringify({ apiKey: 'value' }),
      }).map(([key, value]) => ({ type: 'set', key, value }))
    );
    await settings.set('demo', schema, 'password', 'secret');
    await settings.set('demo', schema, 'count', 3, card);
    await settings.set('demo', schema, 'count', 2);
    expect(await service.exportPluginState('demo')).toEqual({ entries: 3, excluded: 7 });
    expect(read().kv).toEqual({ count: 1 });
    expect(read().settings).toEqual({
      [JSON.stringify(['count'])]: 2,
      [JSON.stringify(['count', 'office', 'a'])]: 3,
    });
    await storage.setPluginState('demo', 'keep', true);
    await storage.setPluginState('demo', 'count', 7);
    await settings.set('demo', schema, 'count', 8, card);
    await settings.set('demo', schema, 'count', 9, { ...card, instanceId: 'b' });
    db.setPluginStateValue.mockClear();
    await service.importPluginState('demo');
    expect(db.setPluginStateValue).toHaveBeenCalledTimes(1);
    expect(await storage.getPluginState('demo', 'keep')).toBe(true);
    expect(await storage.getPluginState('demo', 'count')).toBe(1);
    expect(await settings.get('demo', schema, 'count', card)).toBe(3);
    expect(await settings.get('demo', schema, 'count', { ...card, instanceId: 'b' })).toBe(9);
    expect(await settings.get('demo', schema, 'password')).toBe('secret');
  });
  it('accounts for UTF-8 bytes and resets only the requested namespace', async () => {
    const { storage, settings, service } = setup();
    const data = { 'cache.icon': '你好', 'cache:local': 0, cacheable: 3 };
    for (const [key, value] of Object.entries(data))
      await storage.setPluginState('demo', key, value);
    await storage.setPluginState('demo.other', 'cache.icon', true);
    await settings.set('demo', schema, 'count', 3, card);
    expect(await service.getPluginStateStats('demo')).toMatchObject({
      kvKeys: 3,
      cacheKeys: 2,
      kvBytes: Buffer.byteLength(JSON.stringify(data)),
      settingOverrides: 1,
    });
    expect(await service.resetPluginState('demo', 'cache')).toMatchObject({
      kvKeys: 1,
      cacheKeys: 0,
      cacheBytes: 0,
      settingOverrides: 1,
    });
    expect(await storage.listPluginStateKeys('demo')).toEqual(['cacheable']);
    expect(await service.resetPluginState('demo', 'settings')).toMatchObject({
      kvKeys: 1,
      settingOverrides: 0,
    });
    expect(await settings.get('demo', schema, 'count', card)).toBe(0);
    expect(await service.resetPluginState('demo', 'storage')).toMatchObject({
      kvKeys: 0,
      kvBytes: 0,
    });
    expect(await storage.getPluginState('demo.other', 'cache.icon')).toBe(true);
  });
  it.each([
    { pluginId: 'demo.other' },
    { version: 5 },
    { pluginVersion: '2.0.0' },
    { kv: [1] },
    { settings: { count: 10 } },
    { settings: { removed: 1 } },
    { settings: { [JSON.stringify(['count', 'office', 'foreign'])]: 5 } },
    { settings: { [JSON.stringify(['count', 'missing'])]: 5 } },
    { kv: { ' ': 1 } },
    { secrets: { danger: true } },
  ])('rejects incompatible or malformed content %#', async (fields) => {
    const { setFile, service, db } = setup();
    setFile(fields);
    await expect(service.importPluginState('demo')).rejects.toThrow();
    expect(db.setPluginStateValue).not.toHaveBeenCalled();
  });
  it('respects cancellation and prevents an import after a version switch', async () => {
    const { service, db, setFile, files, manifest } = setup();
    expect(await service.importPluginState('demo')).toBeNull();
    setFile({});
    files.confirm.mockResolvedValueOnce(false);
    expect(await service.importPluginState('demo')).toBeNull();
    files.confirm.mockImplementationOnce(async () => {
      manifest.version = '2';
      return true;
    });
    await expect(service.importPluginState('demo')).rejects.toThrow();
    expect(db.setPluginStateValue).not.toHaveBeenCalled();
  });
  it('rolls back all settings and KV changes on failed commit or quota overflow', async () => {
    const { db, settings, storage, service, setFile } = setup(200);
    await storage.setPluginState('demo', 'count', 4);
    setFile({ settings: { count: 5 } });
    db.setPluginStateValue.mockRejectedValueOnce(new Error('disk full'));
    await expect(service.importPluginState('demo')).rejects.toThrow('disk full');
    setFile({ kv: { big: 'x'.repeat(250) }, settings: { count: 6 } });
    await expect(service.importPluginState('demo')).rejects.toThrow('LIMIT');
    expect(await storage.getPluginState('demo', 'count')).toBe(4);
    expect(await settings.get('demo', schema, 'count')).toBe(0);
  });
  it('serializes v2 migration, setting writes and KV writes on one database', async () => {
    const { db, settings, storage } = setup();
    await db.setPluginStateValue('demo', 'deleted', '1');
    await db.setPluginStateValue('__plugin_kv_v2__', 'demo', JSON.stringify({ exists: 2 }));
    await db.setPluginStateValue('__plugin_settings_v2__', 'demo', JSON.stringify({ count: '3' }));
    await Promise.all([
      settings.set('demo', schema, 'count', 5, card),
      storage.setPluginState('demo', 'new', true),
    ]);
    expect(await settings.get('demo', schema, 'count')).toBe(3);
    expect(await settings.get('demo', schema, 'count', card)).toBe(5);
    expect(await storage.listPluginStateKeys('demo')).toEqual(['exists', 'new']);
  });
  it('keeps state by choice or if uninstall fails, removes only this owner on explicit success', async () => {
    const { db, service, uninstall, storage } = setup();
    await db.setPluginStateValue('demo', 'count', '4');
    await db.setPluginStateValue('demo.other', 'keep', 'true');
    await service.uninstallPluginWithState('demo', 'keep');
    expect(uninstall).toHaveBeenLastCalledWith('demo', 'keep');
    uninstall.mockRejectedValueOnce(new Error('uninstall failed'));
    await expect(service.uninstallPluginWithState('demo', 'remove')).rejects.toThrow();
    expect(await storage.getPluginState('demo', 'count')).toBe(4);
    await service.uninstallPluginWithState('demo', 'remove');
    expect(uninstall).toHaveBeenLastCalledWith('demo', 'remove');
    expect(await db.getPluginStateValue('demo', 'count')).toBeNull();
    expect(await new StorageService(() => db).listPluginStateKeys('demo')).toEqual([]);
    expect(await storage.getPluginState('demo.other', 'keep')).toBe(true);
  });
  it('reads only bounded JSON files and exports via a temporary file', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'gt-backup-'));
    const file = path.join(dir, 'backup.json');
    try {
      await writeFile(file, 'original');
      await expect(writeBackupFile(file, 'a'.repeat(MAX_BACKUP_BYTES + 1))).rejects.toThrow();
      expect(await readFile(file, 'utf8')).toBe('original');
      await writeBackupFile(file, '{}');
      expect(await readBackupFile(file)).toBe('{}');
      await truncate(file, MAX_BACKUP_BYTES + 1);
      await expect(readBackupFile(file)).rejects.toThrow('SIZE');
    } finally {
      await unlink(file);
      await rmdir(dir);
    }
  });
});

const requireNative = createRequire(import.meta.url);
const hasBinding = readdirSync(path.dirname(requireNative.resolve('@guyantools/core'))).some(
  (name) =>
    name.startsWith('multi-platform-core.' + process.platform + '-' + process.arch) &&
    name.endsWith('.node')
);
it.skipIf(!hasBinding)(
  'round-trips scoped settings and retained data using native SQLite',
  async () => {
    const db = requireNative('@guyantools/core').JsDatabase.newInMemory();
    const getDatabase = () => db;
    const { manifest, files, uninstall } = setup();
    const settings = new PluginSettingsService(getDatabase, new WorkspaceService(getDatabase));
    const storage = new StorageService(getDatabase);
    const service = new PluginBackupService(storage, () => manifest, uninstall, files);
    const scope = { kind: 'workspace' as const };
    await db.setPluginStateValue('demo', 'legacy', '32');
    await settings.set('demo', schema, 'count', 4, scope);
    await storage.setPluginState('demo', 'cache.image', 'preview');
    const sources = [{ id: 'custom', title: 'Custom RSS', url: 'https://example.com/feed.xml' }];
    await storage.setPluginState('demo', 'feed.sources.v1', sources);
    expect(await service.exportPluginState('demo')).toEqual({ entries: 3, excluded: 1 });
    await service.resetPluginState('demo', 'storage');
    await service.resetPluginState('demo', 'settings');
    expect(await settings.get('demo', schema, 'count', scope)).toBe(0);
    await service.importPluginState('demo');
    expect(await settings.get('demo', schema, 'count', scope)).toBe(4);
    await service.uninstallPluginWithState('demo', 'keep');
    const reinstalledStorage = new StorageService(getDatabase);
    await reinstalledStorage.removePluginState('demo', { preserveRetained: true });
    expect(await reinstalledStorage.getPluginState('demo', 'feed.sources.v1')).toEqual(sources);
    expect(await reinstalledStorage.getPluginState('demo', 'legacy')).toBe(32);
    expect(await settings.get('demo', schema, 'count', scope)).toBe(4);
    await service.uninstallPluginWithState('demo', 'remove');
    await reinstalledStorage.removePluginState('demo', { preserveRetained: true });
    expect(await reinstalledStorage.listPluginStateKeys('demo')).toEqual([]);
    expect(await settings.get('demo', schema, 'count', scope)).toBe(0);
    expect(await db.getPluginStateValue('demo', 'legacy')).toBeNull();

    await db.setPluginStateValue('__plugin_kv_v2__', 'retired', JSON.stringify({ obsolete: true }));
    await reinstalledStorage.removePluginState('retired', { preserveRetained: true });
    expect(await reinstalledStorage.listPluginStateKeys('retired')).toEqual([]);
  }
);

it('honors native picker and confirmation cancellation even with a path present', async () => {
  expect(await nativeBackupFiles.pick()).toBeNull();
  expect(await nativeBackupFiles.save('demo', '{}')).toBe(false);
  expect(await nativeBackupFiles.confirm('demo', 2)).toBe(false);
});
