import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { AppConfigManager, appConfigManager } from '../app-config/manager';
import { ShortcutService } from './service';

const { paths, registered, handleShortcut, settings } = vi.hoisted(() => ({
  paths: { APP_CONFIG_FILE: '' },
  registered: new Map<string, () => void>(),
  handleShortcut: vi.fn(),
  settings: new Map<string, string>(),
}));

vi.mock('../constants/paths', () => paths);
vi.mock('@/core/database', () => ({
  dbManager: {
    isInitialized: () => true,
    getDatabase: () => ({
      getSettingValue: (key: string) => settings.get(key),
      upsertSetting: (key: string, value: string) => settings.set(key, value),
    }),
  },
}));
vi.mock('electron', () => ({
  BrowserWindow: class {},
  globalShortcut: {
    register: (key: string, action: () => void) => {
      if (registered.has(key)) return false;
      registered.set(key, action);
      return true;
    },
    unregister: (key: string) => registered.delete(key),
    isRegistered: (key: string) => registered.has(key),
  },
}));
vi.mock('@/main/plugin-host', () => ({
  pluginHost: {
    music: { handleShortcut },
    listContributions: () => ({ shortcuts: [] as never[] }),
    listPlugins: () => [] as never[],
  },
}));

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'music-shortcuts-'));
  paths.APP_CONFIG_FILE = path.join(directory, 'config.json');
  settings.set('app.shortcuts', JSON.stringify({ system: { toggleAppVisibility: 'Ctrl+Alt+V' } }));
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

it('registers controls for existing profiles without a visible window and honors retry, edits and disposal', async () => {
  const service = new ShortcutService();
  const toggle = 'CommandOrControl+Alt+P';
  const previous = 'CommandOrControl+Alt+Left';
  const next = 'CommandOrControl+Alt+Right';
  const occupied = vi.fn();
  registered.set(next, occupied);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await service.initialize(() => null);
    expect(registered.has('CommandOrControl+Alt+V')).toBe(true);
    expect(registered.get(next)).toBe(occupied);
    const report = await service.inspectSystemShortcuts();
    expect(report.actions.find((item) => item.actionKey === 'musicNext')?.status).toBe('conflict');
    expect(
      await service.validateSystemShortcut({
        actionKey: 'musicNext',
        accelerator: 'Ctrl+Alt+P',
      })
    ).toMatchObject({ ok: false, probe: { conflictActionKey: 'musicPlayPause' } });

    registered.delete(next);
    expect((await service.retrySystemShortcut({ actionKey: 'musicNext' })).ok).toBe(true);
    for (const key of [toggle, previous, next]) registered.get(key)!();
    expect(handleShortcut.mock.calls).toEqual([['toggle'], ['previous'], ['next']]);

    await appConfigManager.updateConfig({
      shortcuts: { system: { musicPrevious: '', musicPlayPause: 'Ctrl+Shift+J' } },
    });
    await vi.waitFor(() => {
      expect(registered.has(toggle)).toBe(false);
      expect(registered.has(previous)).toBe(false);
      expect(registered.has('CommandOrControl+Shift+J')).toBe(true);
    });
    const saved = (await new AppConfigManager().getConfig()).shortcuts.system;
    expect(saved).toMatchObject({
      musicPrevious: '',
      musicPlayPause: 'CommandOrControl+Shift+J',
      musicNext: next,
    });
    registered.get(saved.musicPlayPause)!();
    expect(handleShortcut).toHaveBeenLastCalledWith('toggle');
  } finally {
    warn.mockRestore();
    service.dispose();
  }
  expect(registered.size).toBe(0);
});
