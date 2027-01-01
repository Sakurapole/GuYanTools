import { mkdtempSync, readFileSync, unlinkSync, writeFileSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS_CARD_ORDER, MAX_LAYOUT_CARD_RADIUS } from '@/contracts/app_config';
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

it('round trips liquid glass and falls back safely for unknown material values', async () => {
  writeFileSync(paths.APP_CONFIG_FILE, JSON.stringify({ appearance: { surfaceMode: 'unknown' } }));
  const manager = new AppConfigManager();
  expect((await manager.getConfig()).appearance.surfaceMode).toBe('normal');
  for (const surfaceMode of ['liquid-glass', 'acrylic', 'normal'] as const) {
    await manager.updateConfig({ appearance: { surfaceMode } });
    await manager.updateConfig({ appearance: { theme: 'dark', windowOpacity: 0.65 } });
    expect((await new AppConfigManager().getConfig()).appearance).toMatchObject({
      surfaceMode,
      theme: 'dark',
      windowOpacity: 0.65,
    });
  }
});

it('persists a managed glass image across theme and mode changes, and can reset it', async () => {
  writeFileSync(
    paths.APP_CONFIG_FILE,
    JSON.stringify({ appearance: { surfaceMode: 'liquid-glass' } })
  );
  const manager = new AppConfigManager();
  expect((await manager.getConfig()).appearance.liquidGlassBackground).toBeNull();
  const image = {
    type: 'image' as const,
    url: `app://home-layout-assets/${'1'.repeat(64)}.webp`,
    fit: 'contain' as const,
    opacity: 0.62,
  };
  await manager.updateConfig({ appearance: { liquidGlassBackground: image } });
  await manager.updateConfig({
    appearance: { theme: 'dark', surfaceMode: 'acrylic', windowOpacity: 0.8 },
  });
  const reopened = new AppConfigManager();
  expect((await reopened.getConfig()).appearance).toMatchObject({
    surfaceMode: 'acrylic',
    windowOpacity: 0.8,
    liquidGlassBackground: image,
  });
  await reopened.updateConfig({
    appearance: { surfaceMode: 'liquid-glass', liquidGlassBackground: null },
  });
  expect((await new AppConfigManager().getConfig()).appearance.liquidGlassBackground).toBeNull();
});

it('rejects untrusted glass layers and clamps image style values on disk', async () => {
  async function read(liquidGlassBackground: unknown) {
    writeFileSync(paths.APP_CONFIG_FILE, JSON.stringify({ appearance: { liquidGlassBackground } }));
    return (await new AppConfigManager().getConfig()).appearance.liquidGlassBackground;
  }
  const url = `app://home-layout-assets/${'a'.repeat(64)}.png`;
  expect(await read({ type: 'image', url, opacity: 2, fit: 'url(bad)' })).toEqual({
    type: 'image',
    url,
    opacity: 1,
    fit: 'cover',
  });
  expect(await read({ type: 'color', color: '#12ABef', opacity: -1 })).toEqual({
    type: 'color',
    color: '#12ABef',
    opacity: 0,
  });
  for (const candidate of [
    'https://example.org/image.png',
    'file:///tmp/file.png',
    'data:image/png;base64,AA==',
    url + '?bad',
    url + '")',
    url.replace('.png', '.svg'),
    'app://home-layout-assets/../file.png',
  ]) {
    expect(await read({ type: 'image', url: candidate })).toBeNull();
  }
  expect(await read({ type: 'color', color: 'url(https://example.org)' })).toBeNull();
});

it('round trips a custom card radius, including square corners and restoring defaults', async () => {
  writeFileSync(paths.APP_CONFIG_FILE, JSON.stringify({ appearance: { surfaceMode: 'acrylic' } }));
  const manager = new AppConfigManager();
  expect((await manager.getConfig()).appearance.cardRadius).toBeNull();
  for (const [input, expected] of [
    [13.6, 14],
    [99, MAX_LAYOUT_CARD_RADIUS],
    [-1, 0],
    [0, 0],
    [null, null],
  ] as const) {
    await manager.updateConfig({ appearance: { cardRadius: input } });
    await manager.updateConfig({ appearance: { windowOpacity: 0.77 } });
    expect((await new AppConfigManager().getConfig()).appearance).toMatchObject({
      surfaceMode: 'acrylic',
      windowOpacity: 0.77,
      cardRadius: expected,
    });
  }
  writeFileSync(paths.APP_CONFIG_FILE, JSON.stringify({ appearance: { cardRadius: 'oops' } }));
  expect((await new AppConfigManager().getConfig()).appearance.cardRadius).toBeNull();
});

it('merges and clears page radii independently of other page and appearance settings', async () => {
  const home = { icon: 'iconify:lucide:house', keepAlive: false };
  writeFileSync(
    paths.APP_CONFIG_FILE,
    JSON.stringify({
      appearance: { cardRadius: 18 },
      pageManagement: {
        pages: {
          '/home': home,
          '/music': { cardRadius: 51 },
          '/plugins': { cardRadius: '22' },
          '/settings': { cardRadius: -4 },
        },
      },
    })
  );
  const manager = new AppConfigManager();
  await manager.updateConfig({
    pageManagement: { pages: { '/home': { cardRadius: 0 }, '/terminal': { cardRadius: 9.7 } } },
  });
  await manager.updateConfig({ pageManagement: { pages: { '/terminal': { keepAlive: true } } } });
  await manager.updateConfig({ appearance: { cardRadius: 12 } });
  const saved = await new AppConfigManager().getConfig();
  expect(saved.appearance.cardRadius).toBe(12);
  expect(saved.pageManagement.pages).toEqual({
    '/home': { ...home, cardRadius: 0 },
    '/music': { cardRadius: MAX_LAYOUT_CARD_RADIUS },
    '/settings': { cardRadius: 0 },
    '/terminal': { keepAlive: true, cardRadius: 10 },
  });

  await manager.updateConfig({
    pageManagement: { pages: { '/home': { cardRadius: null }, '/music': { cardRadius: null } } },
  });
  await manager.updateConfig({ appearance: { cardRadius: null } });
  const restored = await new AppConfigManager().getConfig();
  expect(restored.appearance.cardRadius).toBeNull();
  expect(restored.pageManagement.pages).toEqual({
    '/home': home,
    '/settings': { cardRadius: 0 },
    '/terminal': { keepAlive: true, cardRadius: 10 },
  });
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
