import { it, expect } from 'vitest';
import { PluginStartupPolicy } from './safe_mode';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';

it('skips external plugins only for this boot without mutating install state', () => {
  const records = ['builtin', 'local', 'marketplace', 'git'].map((type) => ({
    enabled: true,
    status: 'enabled',
    installSource: { type },
  })) as InstalledPluginRecord[];
  const safe = new PluginStartupPolicy(['--plugin-safe-mode']);
  expect(safe.visible(records).map((item) => item.enabled)).toEqual([true, false, false, false]);
  expect(() => safe.assertAllowed(records[1])).toThrow('PLUGIN_SAFE_MODE');
  expect(new PluginStartupPolicy([]).visible(records).every((item) => item.enabled)).toBe(true);
});
