// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  PluginRuntimeLogEntry,
  PluginRuntimeLogPage,
  PluginRuntimeLogQuery,
} from '@/contracts/plugin_runtime_logs';
import UiSelect from '../../components/ui/UiSelect.vue';
import PluginRuntimeLogs from './PluginRuntimeLogs.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());

it('shows the active plugin and drops a pending result from the previous selection', async () => {
  let resolveWorker!: (entries: PluginRuntimeLogEntry[]) => void;
  const workerLogs = new Promise<PluginRuntimeLogEntry[]>((resolve) => {
    resolveWorker = resolve;
  });
  const worker = 'example.worker';
  const native = 'example.native';
  const today = '2026-12-23';
  const pageOf = (entries: PluginRuntimeLogEntry[]): PluginRuntimeLogPage => ({
    entries,
    today,
    hasOlder: false,
    live: { segment: '', offset: 0 },
    incremental: false,
  });
  const entry: PluginRuntimeLogEntry = {
    id: '1',
    pluginId: native,
    timestamp: Date.now(),
    level: 'info',
    source: 'native',
    message: '灵动词岛原生运行时已连接',
  };
  const listRuntimeLogs = vi.fn(async ({ pluginId }: PluginRuntimeLogQuery) =>
    pageOf(pluginId === worker ? await workerLogs : [entry])
  );
  vi.stubGlobal('pluginHostApi', {
    listPlugins: vi
      .fn()
      .mockResolvedValue([
        { manifest: { id: worker, displayName: 'A Worker' } },
        { manifest: { id: native, displayName: 'B Native' } },
      ]),
    listRuntimeLogs,
    listRuntimeLogDates: vi.fn().mockResolvedValue({ today, dates: [today, '2026-12-22'] }),
    onContributionsChanged: vi.fn(() => vi.fn()),
  });
  const page = mount(PluginRuntimeLogs, {
    global: { stubs: { UiScrollbar: { template: '<div><slot /></div>' } } },
  });
  await flushPromises();
  expect(listRuntimeLogs).toHaveBeenCalledWith(
    expect.objectContaining({ pluginId: worker, date: today })
  );

  page.getComponent(UiSelect).vm.$emit('update:modelValue', native);
  await flushPromises();
  expect(listRuntimeLogs).toHaveBeenLastCalledWith(
    expect.objectContaining({ pluginId: native, date: today })
  );
  expect(page.text()).toContain(entry.message);

  resolveWorker([{ ...entry, pluginId: worker, source: 'worker', message: 'stale worker log' }]);
  await flushPromises();
  expect(page.text()).toContain(entry.message);
  expect(page.text()).not.toContain('stale worker log');
  page.findAllComponents(UiSelect)[1].vm.$emit('update:modelValue', '2026-12-22');
  await flushPromises();
  expect(listRuntimeLogs).toHaveBeenLastCalledWith(
    expect.objectContaining({ pluginId: native, date: '2026-12-22' })
  );
});
