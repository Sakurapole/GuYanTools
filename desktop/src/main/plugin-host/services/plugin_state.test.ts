import { describe, it, expect, vi } from 'vitest';
import { StorageService, type PluginStateDatabase } from './plugin_state';
import { PluginSettingsService } from './plugin_state_settings';
import { WorkspaceService } from './workspace_service';

const schema = {
  scale: { type: 'number', title: 'Scale', default: 1, minimum: 0, maximum: 5 },
  title: { type: 'string', title: 'Label', maxLength: 5 },
  enabled: { type: 'boolean', title: 'Enabled', default: true },
  mode: {
    type: 'select',
    title: 'Mode',
    options: [{ label: 'Auto', value: 'auto' }],
    default: 'auto',
  },
} satisfies Parameters<PluginSettingsService['list']>[1];
const workspace = { kind: 'workspace' } as const;
const widget = (instanceId: string) => ({ kind: 'widget', instanceId }) as const;

function setup() {
  const rows = new Map<string, { key: string; value: string; description: string }>();
  const db = {
    getPluginStateValue: async (id: string, key: string) =>
      rows.get('plugin.' + id + '.' + key)?.value ?? null,
    listSettings: vi.fn(async () => [...rows.values()]),
    setPluginStateValue: vi.fn(async (id: string, key: string, value: string) => {
      const address = 'plugin.' + id + '.' + key;
      rows.set(address, { key: address, value, description: 'Plugin state: ' + id });
    }),
  } satisfies PluginStateDatabase;
  let active = 'dev';
  const widgets = ['a', 'b', 'other', 'broken'].map((id) => ({
    id,
    sourceType: 'plugin',
    widgetType: 'plugin',
    widgetConfig:
      id === 'broken'
        ? '{'
        : JSON.stringify({ pluginId: id === 'other' ? 'p.two' : 'p', widgetId: 'clock' }),
  }));
  const profiles = new WorkspaceService(() => ({
    getActiveHomeWorkspaceKey: async () => active,
    listHomeWorkspaces: async () => [
      { key: 'dev', name: 'Development' },
      { key: 'prod', name: 'Production' },
    ],
    getHomeLayoutMetadata: async (workspaceKey) => ({
      workspaceKey,
      categories: [{ widgets: workspaceKey === 'dev' ? widgets : [] }],
    }),
  }));
  const restart = () => ({
    storage: new StorageService(() => db),
    settings: new PluginSettingsService(() => db, profiles),
  });
  return {
    db,
    profiles,
    restart,
    ...restart(),
    widgets,
    switchTo: (name: string) => {
      active = name;
    },
  };
}

describe('scoped plugin settings', () => {
  it('uses the selected home profile and requires an actual matching record', async () => {
    const { profiles, switchTo } = setup();
    expect(await profiles.getCurrentWorkspace()).toEqual({
      workspaceKey: 'dev',
      name: 'Development',
    });
    switchTo('missing');
    await expect(profiles.getCurrentWorkspace()).rejects.toThrow('PLUGIN_WORKSPACE_UNAVAILABLE');
  });
  it('inherits, persists, isolates and resets only the selected level', async () => {
    const { settings, switchTo, restart } = setup();
    expect(await settings.list('p', schema, widget('a'))).toStrictEqual({
      scale: 1,
      title: undefined,
      enabled: true,
      mode: 'auto',
    });
    await settings.set('p', schema, 'scale', 2);
    await settings.set('p', schema, 'scale', 3, workspace);
    await settings.set('p', schema, 'scale', 0, widget('a'));
    await settings.set('p', schema, 'enabled', false, workspace);
    expect((await settings.list('p', schema, widget('b'))).scale).toBe(3);
    expect(await settings.get('p.two', schema, 'scale', workspace)).toBe(1);
    switchTo('prod');
    expect(await settings.get('p', schema, 'scale', workspace)).toBe(2);
    await settings.set('p', schema, 'scale', 5, workspace);
    await expect(settings.get('p', schema, 'scale', widget('a'))).rejects.toThrow('DENIED');
    switchTo('dev');
    const after = restart().settings;
    expect(await after.list('p', schema, widget('a'))).toMatchObject({ scale: 0, enabled: false });
    await after.reset('p', schema, 'scale', widget('a'));
    expect(await after.get('p', schema, 'scale', widget('a'))).toBe(3);
    await after.reset('p', schema, 'scale', workspace);
    expect(await after.get('p', schema, 'scale', widget('a'))).toBe(2);
    await after.reset('p', schema, 'scale');
    expect(await after.get('p', schema, 'scale', widget('a'))).toBe(1);
    switchTo('prod');
    expect(await after.get('p', schema, 'scale', workspace)).toBe(5);
  });
  it('denies missing, removed, foreign and malformed widgets on every operation', async () => {
    const { settings, widgets } = setup();
    await settings.set('p', schema, 'scale', 4, widget('a'));
    widgets.shift();
    for (const id of ['unknown', 'a', 'other', 'broken']) {
      await expect(settings.get('p', schema, 'scale', widget(id))).rejects.toThrow('DENIED');
      await expect(settings.list('p', schema, widget(id))).rejects.toThrow('DENIED');
      await expect(settings.set('p', schema, 'scale', 2, widget(id))).rejects.toThrow('DENIED');
      await expect(settings.reset('p', schema, 'scale', widget(id))).rejects.toThrow('DENIED');
    }
    await expect(settings.list('p', schema, { kind: 'widget' })).rejects.toThrow('SCOPE_INVALID');
    await expect(settings.list('p', schema, { kind: 'global', instanceId: 'a' })).rejects.toThrow(
      'SCOPE_INVALID'
    );
    const forged = { ...workspace, workspaceKey: 'prod' };
    await expect(settings.list('p', schema, forged)).rejects.toThrow('SCOPE_INVALID');
  });
  it('rejects a stale assignment if the active profile changes during migration', async () => {
    const { settings, db, switchTo } = setup();
    db.listSettings.mockImplementationOnce(async () => {
      switchTo('prod');
      return [];
    });
    await expect(settings.set('p', schema, 'scale', 4, workspace)).rejects.toThrow(
      'WORKSPACE_CHANGED'
    );
    expect(db.setPluginStateValue).not.toHaveBeenCalled();
    switchTo('dev');
    expect(await settings.get('p', schema, 'scale', workspace)).toBe(1);
  });
  it('validates schema, keys and overrides before writing', async () => {
    const { settings, db } = setup();
    for (const [key, value] of Object.entries({
      scale: 6,
      mode: 'invalid',
      enabled: 0,
      title: 'abcdef',
    })) {
      await expect(settings.set('p', schema, key, value)).rejects.toThrow('SETTING_INVALID');
    }
    await expect(settings.reset('p', schema, 'constructor')).rejects.toThrow('UNKNOWN');
    await expect(settings.get('p', schema, 'missing')).rejects.toThrow('UNKNOWN');
    await expect(settings.list('p', { bad: { ...schema.scale, default: 20 } })).rejects.toThrow(
      'SETTINGS_INVALID'
    );
    expect(db.setPluginStateValue).not.toHaveBeenCalled();
  });
  it('keeps old global overrides separate from storage and never revives a reset', async () => {
    const { settings, storage, restart, db } = setup();
    await db.setPluginStateValue('p', 'settings.scale', '3');
    await db.setPluginStateValue('p', 'settings.title', 'false');
    await db.setPluginStateValue('p', 'settings.enabled', 'false');
    await db.setPluginStateValue('p', 'settings.mode', 'removed');
    expect(await storage.listPluginStateKeys('p')).toEqual([]);
    await storage.setPluginState('p', 'settings.scale', 5);
    expect(await settings.list('p', schema, widget('a'))).toEqual({
      scale: 3,
      title: 'false',
      enabled: false,
      mode: 'auto',
    });
    await settings.reset('p', schema, 'scale');
    expect(await restart().settings.get('p', schema, 'scale')).toBe(1);
    expect(await storage.getPluginState('p', 'settings.scale')).toBe(5);
  });
});

describe('private plugin state', () => {
  it('migrates only owner-matched legacy records and isolates dotted IDs', async () => {
    const { db, storage, restart } = setup();
    await db.setPluginStateValue('p.two', 'count', '1');
    await db.setPluginStateValue('p', 'old', 'plain text');
    await db.setPluginStateValue('p', 'obj', JSON.stringify({ x: 2 }));
    expect(await storage.listPluginStateKeys('p')).toEqual(['obj', 'old']);
    expect(await storage.getPluginState('p', 'two.count')).toBeNull();
    expect(await storage.getPluginState('p', 'obj')).toEqual({ x: 2 });
    expect(await storage.getPluginState('p', 'old')).toBe('plain text');
    await storage.setPluginState('p', 'two.count', '1');
    expect(await storage.getPluginState('p.two', 'count')).toBe(1);
    expect(await storage.getPluginState('p', 'two.count')).toBe('1');
    await storage.deletePluginState('p', 'old');
    expect(await restart().storage.getPluginState('p', 'old')).toBeNull();
    expect(db.listSettings).toHaveBeenCalledTimes(2);
  });
  it('preserves JSON-like strings and treats special property names as plain keys', async () => {
    const { storage } = setup();
    await storage.batchPluginState('p', [
      { type: 'set', key: '__proto__', value: 'false' },
      { type: 'set', key: 'one.a', value: null },
      { type: 'set', key: 'one.b', value: [false, 0] },
      { type: 'set', key: 'one.z', value: 3 },
      { type: 'delete', key: 'one.z' },
    ]);
    expect(await storage.listPluginStateKeys('p', 'one.')).toEqual(['one.a', 'one.b']);
    expect(await storage.getPluginState('p', '__proto__')).toBe('false');
    expect(await storage.getPluginState('p', 'constructor')).toBeNull();
    expect(await storage.getPluginState('p', 'one.b')).toEqual([false, 0]);
  });
  it('retains legacy rows on migration failure and rolls back failed batches', async () => {
    const { db, storage, restart } = setup();
    await db.setPluginStateValue('p', 'old', '3');
    const ops = [
      { type: 'delete', key: 'old' },
      { type: 'set', key: 'new', value: 2 },
    ] as const;
    db.setPluginStateValue.mockRejectedValueOnce(new Error('disk full'));
    await expect(storage.batchPluginState('p', ops)).rejects.toThrow('disk full');
    expect(await storage.getPluginState('p', 'old')).toBe(3);
    db.setPluginStateValue.mockRejectedValueOnce(new Error('write failed'));
    await expect(storage.batchPluginState('p', ops)).rejects.toThrow('write failed');
    expect(await restart().storage.listPluginStateKeys('p')).toEqual(['old']);
    await storage.batchPluginState('p', ops);
    expect(await storage.listPluginStateKeys('p')).toEqual(['new']);
  });
  it('rejects invalid keys, internal owners, non-JSON values and oversized transactions', async () => {
    const { db, storage } = setup();
    const cyclic: Record<string, unknown> = {};
    cyclic.loop = cyclic;
    for (const value of [
      cyclic,
      undefined,
      BigInt(1),
      Infinity,
      { a: NaN },
      new Date(),
      new Map(),
    ]) {
      await expect(storage.setPluginState('p', 'key', value)).rejects.toThrow('VALUE_INVALID');
    }
    await expect(storage.getPluginState('__system__', 'key')).rejects.toThrow('ID_INVALID');
    await expect(
      storage.batchPluginState('p', [
        { type: 'set', key: 'good', value: true },
        { type: 'delete', key: ' ' },
      ])
    ).rejects.toThrow('KEY_INVALID');
    const limited = new StorageService(() => db, 24);
    await expect(limited.setPluginState('p', 'x', '😀'.repeat(6))).rejects.toThrow('LIMIT');
    expect(db.setPluginStateValue).not.toHaveBeenCalled();
  });
  it('serializes concurrent mutations and leaves no stale writes after a restart', async () => {
    const { storage, restart } = setup();
    await Promise.all(
      Array.from({ length: 16 }, (_, i) => storage.setPluginState('p', String(i), i))
    );
    expect(await restart().storage.listPluginStateKeys('p')).toHaveLength(16);
  });
});
