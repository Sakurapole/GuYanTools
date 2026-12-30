import { mkdtempSync, readFileSync, unlinkSync, writeFileSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS_CARD_ORDER } from '@/contracts/app_config';
import { AppConfigManager } from './manager';

const paths = vi.hoisted(() => ({ APP_CONFIG_FILE: '' }));
vi.mock('../constants/paths', () => paths);
vi.mock('@/core/database', () => ({ dbManager: { isInitialized: () => false } }));

const directory = mkdtempSync(join(tmpdir(), 'guyan-settings-layout-'));
paths.APP_CONFIG_FILE = join(directory, 'config.json');
afterAll(() => {
  unlinkSync(paths.APP_CONFIG_FILE);
  rmdirSync(directory);
});

it('upgrades old settings and preserves order, layout and backgrounds across independent writes', async () => {
  const tabs = { terminal: { color: '#223344' } };
  writeFileSync(paths.APP_CONFIG_FILE, JSON.stringify({ features: { settings: { tabs } } }));
  const manager = new AppConfigManager();
  const original = (await manager.getConfig()).features.settings;
  expect(original.layout).toBe('cards');
  expect(original.cardOrder).toEqual(DEFAULT_SETTINGS_CARD_ORDER);
  expect(original.cardPlacements).toEqual({});
  expect(new Set(original.cardOrder)).toEqual(new Set(Object.keys(original.tabs)));

  const cardOrder = [...original.cardOrder].reverse();
  const cardPlacements = {
    general: { position: { x: -1675, y: 1238 }, size: { width: 532, height: 231 } },
    terminal: { size: { width: 240, height: 120 } },
    shortcuts: { position: { x: 0, y: -90 } },
  };
  await manager.updateConfig({ features: { settings: { cardPlacements } } });
  await manager.updateConfig({ features: { settings: { cardOrder } } });
  await manager.updateConfig({ features: { settings: { layout: 'tabs' } } });
  await manager.updateConfig({
    features: { settings: { tabs: { general: { color: '#335577' } } } },
  });
  expect(JSON.parse(readFileSync(paths.APP_CONFIG_FILE, 'utf8')).features.settings).toMatchObject({
    layout: 'tabs',
    cardOrder,
    cardPlacements,
    tabs: { ...tabs, general: { color: '#335577' } },
  });
  const reloaded = (await new AppConfigManager().getConfig()).features.settings;
  expect(reloaded).toEqual(manager.getCachedConfig().features.settings);
  await manager.updateConfig({ features: { settings: { cardPlacements: {} } } });
  expect((await new AppConfigManager().getConfig()).features.settings).toMatchObject({
    cardPlacements: {},
    layout: 'tabs',
    cardOrder,
  });
  expect(manager.getCachedConfig().features.settings.cardPlacements).toEqual({});
});

it('discards invalid position or size independently and never revives unknown cards', async () => {
  const settings = {
    cardPlacements: {
      removed: { position: { x: 5, y: 6 } },
      general: { position: { x: -12, y: 0 }, size: { width: -1, height: 120 } },
      terminal: { position: { x: 1.2, y: '2' }, size: { width: 220, height: 112 } },
      shortcuts: { size: { width: 400, height: 4097 } },
      knowledge: { position: { x: 1e24, y: 22 } },
      plugins: 'invalid',
    },
  };
  writeFileSync(paths.APP_CONFIG_FILE, JSON.stringify({ features: { settings } }));
  expect((await new AppConfigManager().getConfig()).features.settings.cardPlacements).toEqual({
    general: { position: { x: -12, y: 0 } },
    terminal: { size: { width: 220, height: 112 } },
  });
});

it('keeps each known card once and appends missing cards in default order', async () => {
  const settings = {
    layout: 'unknown',
    cardOrder: ['knowledge', 'removed', 'knowledge', null, 'terminal', 2, {}],
  };
  writeFileSync(paths.APP_CONFIG_FILE, JSON.stringify({ features: { settings } }));
  const restored = (await new AppConfigManager().getConfig()).features.settings;
  expect(restored.layout).toBe('cards');
  expect(restored.cardOrder).toEqual([
    'knowledge',
    'terminal',
    ...DEFAULT_SETTINGS_CARD_ORDER.filter((key) => !['knowledge', 'terminal'].includes(key)),
  ]);
});
