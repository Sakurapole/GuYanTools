import { expect, it, vi } from 'vitest';
import { createPluginApi, createPluginMock, type PluginSystemResourceUsage } from '../src';

it('uses only the no-argument resource usage operation', async () => {
  const value: PluginSystemResourceUsage = { sampledAt: 3500, cpuPercent: null, memoryPercent: 47 };
  const invoke = vi.fn().mockResolvedValue(value);
  await expect(createPluginApi(invoke).system.getResourceUsage()).resolves.toEqual(value);
  expect(invoke).toHaveBeenCalledExactlyOnceWith('plugin-runtime:system:get-resource-usage');
});

it('requires a separate grant and stops exposing mock readings on revocation', async () => {
  const resourceUsage = vi.fn(() => ({ sampledAt: 10, cpuPercent: 24, memoryPercent: 30 }));
  const mock = createPluginMock({ permissions: ['ui.contribute'], resourceUsage });
  const read = mock.api.system.getResourceUsage;
  await expect(read()).rejects.toThrow('PERMISSION_DENIED');
  mock.setPermission('system.metrics.read', true);
  await expect(read()).resolves.toEqual({ sampledAt: 10, cpuPercent: 24, memoryPercent: 30 });
  mock.setPermission('system.metrics.read', false);
  await expect(read()).rejects.toThrow('PERMISSION_DENIED');
  mock.dispose();
  await expect(read()).rejects.toThrow('DISPOSED');
  expect(resourceUsage).toHaveBeenCalledTimes(1);
});
