import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { StorageService } from './plugin_state';
import { PluginSettingsService } from './plugin_state_settings';
import { WorkspaceService } from './workspace_service';

const requireNative = createRequire(import.meta.url);
const core = dirname(requireNative.resolve('@guyantools/core'));
const binary = [
  'win32-x64-msvc',
  'win32-arm64-msvc',
  'darwin-x64',
  'darwin-arm64',
  'linux-x64-gnu',
  'linux-arm64-gnu',
].find((target) => target.startsWith(process.platform + '-' + process.arch));

it.skipIf(!binary || !existsSync(join(core, 'multi-platform-core.' + binary + '.node')))(
  'reads actual native home profiles, widget ownership and legacy state',
  async () => {
    const { JsDatabase } = requireNative('@guyantools/core');
    const db = JsDatabase.newInMemory();
    const profiles = new WorkspaceService(() => db);
    const previous = await db.getActiveHomeWorkspaceKey();
    const { key: workspaceKey } = await db.createHomeWorkspace('Home office');
    await db.setActiveHomeWorkspaceKey(workspaceKey);
    expect(await profiles.getCurrentWorkspace()).toEqual({ workspaceKey, name: 'Home office' });
    await db.renameHomeWorkspace(workspaceKey, 'Office');
    expect((await profiles.getCurrentWorkspace()).name).toBe('Office');
    await db.createHomeCategory({ id: 'c', workspaceKey, label: 'C', icon: 'app', sortOrder: 0 });
    await db.createHomeWidget({
      id: 'w',
      categoryId: 'c',
      workspaceKey,
      label: 'W',
      widgetType: 'plugin',
      sourceType: 'plugin',
      widgetConfig: JSON.stringify({ pluginId: 'p', widgetId: 'clock' }),
      col: 0,
      row: 0,
      colSpan: 1,
      rowSpan: 1,
      preferredCol: 0,
      preferredRow: 0,
      priority: 0,
      color: 'red',
      hidden: false,
    });
    await db.setPluginStateValue('p', 'settings.count', '2');
    await db.setPluginStateValue('p', 'count', '3');
    await db.setPluginStateValue('p.other', 'count', '4');
    const storage = new StorageService(() => db);
    expect(await storage.listPluginStateKeys('p')).toEqual(['count']);
    await storage.batchPluginState('p', [
      { type: 'delete', key: 'count' },
      { type: 'set', key: 'text', value: 'false' },
    ]);
    expect(await new StorageService(() => db).getPluginState('p', 'text')).toBe('false');
    const settings = new PluginSettingsService(() => db, profiles);
    const schema = { count: { title: 'Count', type: 'number' as const, default: 0 } };
    const card = { kind: 'widget' as const, instanceId: 'w' };
    expect(await settings.get('p', schema, 'count', card)).toBe(2);
    await settings.set('p', schema, 'count', 5, card);
    await expect(settings.get('p.other', schema, 'count', card)).rejects.toThrow('DENIED');
    await db.setActiveHomeWorkspaceKey(previous);
    await expect(settings.get('p', schema, 'count', card)).rejects.toThrow('DENIED');
    await db.setActiveHomeWorkspaceKey(workspaceKey);
    expect(
      await new PluginSettingsService(() => db, profiles).get('p', schema, 'count', card)
    ).toBe(5);
    await db.deleteHomeWidget('w');
    await expect(settings.reset('p', schema, 'count', card)).rejects.toThrow('DENIED');
  }
);
