import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { createDefaultAppConfig } from '@/contracts/app_config';
import { AppConfigManager } from './manager';

const paths = vi.hoisted(() => ({ APP_CONFIG_FILE: '' }));
vi.mock('../constants/paths', () => paths);
vi.mock('@/core/database', () => ({ dbManager: { isInitialized: () => false } }));

const directory = mkdtempSync(join(tmpdir(), 'guyan-terminal-views-'));
paths.APP_CONFIG_FILE = join(directory, 'config.json');
afterAll(() => {
  unlinkSync(paths.APP_CONFIG_FILE);
  rmdirSync(directory);
});

it('keeps existing terminal layouts and stores the new view independently', async () => {
  expect(createDefaultAppConfig().features.terminal.viewMode).toBe('cards');
  writeFileSync(
    paths.APP_CONFIG_FILE,
    JSON.stringify({ features: { terminal: { layoutMode: 'grid' } } })
  );
  const manager = new AppConfigManager();
  expect((await manager.getConfig()).features.terminal).toMatchObject({
    viewMode: 'classic',
    layoutMode: 'grid',
    profileCardPlacements: {},
  });

  const profileCardPlacements = {
    'profile:local:pwsh': { position: { x: 10, y: -34 }, size: { width: 290, height: 112 } },
    'profile:ssh:build': { position: { x: -52, y: 350 }, size: { width: 234, height: 144 } },
  };
  await manager.updateConfig({
    features: { terminal: { viewMode: 'cards', profileCardPlacements } },
  });
  await manager.updateConfig({ features: { terminal: { rendererMode: 'standard' } } });
  const saved = JSON.parse(readFileSync(paths.APP_CONFIG_FILE, 'utf8'));
  expect(saved.features.terminal).toMatchObject({
    viewMode: 'cards',
    layoutMode: 'grid',
    profileCardPlacements,
  });
  const reloaded = new AppConfigManager();
  expect((await reloaded.getConfig()).features.terminal).toEqual(saved.features.terminal);
  await reloaded.updateConfig({
    features: { terminal: { viewMode: 'classic', profileCardPlacements: {} } },
  });
  expect((await new AppConfigManager().getConfig()).features.terminal).toMatchObject({
    viewMode: 'classic',
    layoutMode: 'grid',
    profileCardPlacements: {},
  });
});

it('discards session IDs, malformed launcher placements and unsupported views on load', async () => {
  const terminal = {
    viewMode: 'split-horizontal',
    profileCardPlacements: {
      'local:session-1': { position: { x: 1, y: 2 } },
      'ssh:session-1': { size: { width: 400, height: 200 } },
      'profile:local:': { position: { x: 5, y: 0 } },
      'profile:local:pwsh': { position: { x: 1.2, y: 2 }, size: { width: 100000, height: 1 } },
      'profile:ssh:test': { position: { x: 0, y: -1 }, size: { width: -1, height: 240 } },
    },
  };
  writeFileSync(paths.APP_CONFIG_FILE, JSON.stringify({ features: { terminal } }));
  const config = (await new AppConfigManager().getConfig()).features.terminal;
  expect(config.viewMode).toBe('cards');
  expect(config.profileCardPlacements).toEqual({
    'profile:ssh:test': { position: { x: 0, y: -1 } },
  });
});
