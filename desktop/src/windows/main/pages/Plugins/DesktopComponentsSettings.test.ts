// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { useAppConfigStore } from '../../stores/app_config_store';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import DesktopComponentsSettings from './DesktopComponentsSettings.vue';
import { nativeWindowActions } from './native_window_actions';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type { NativeRuntimeHandleSummary } from '@/contracts/native_runtime';
import builtin from '../../../../../../native_apps/apps/desktop-widgets/guyantools.plugin.json';
import lyrics from '../../../../../../native_apps/apps/desktop-lyrics/guyantools.plugin.json';

afterEach(() => vi.unstubAllGlobals());

function installed(manifest: typeof builtin | typeof lyrics, type: 'builtin' | 'local') {
  const declared = manifest as unknown as InstalledPluginRecord['manifest'];
  return {
    enabled: true,
    status: 'enabled',
    manifest: declared,
    approvedPermissions: declared.permissions,
    installSource: { type },
    installedAt: '2026-12-28',
    updatedAt: '2026-12-28',
    resolvedEntryPaths: {},
  } satisfies InstalledPluginRecord;
}

it('only gives the bundled desktop record the special runtime actions', () => {
  expect(nativeWindowActions(installed(builtin, 'local'), []).map((a) => a.action)).toEqual([
    'show',
  ]);
  expect(nativeWindowActions(installed(builtin, 'builtin'), []).map((a) => a.action)).toEqual([
    'open',
  ]);
});

it('operates the engine separately from startup and only exposes approved native contributions', async () => {
  const engine = installed(builtin, 'builtin');
  const plugin = installed(lyrics, 'local');
  const unsubscribe = vi.fn();
  let onWindows!: (handles: NativeRuntimeHandleSummary[]) => void;
  let onCatalog!: () => void;
  const api = {
    listPlugins: vi.fn().mockResolvedValue([plugin, engine]),
    listNativeRuntimes: vi.fn().mockResolvedValue([]),
    listContributions: vi.fn().mockResolvedValue({
      desktopWidgets: [
        { pluginId: lyrics.id, contribution: lyrics.contributes.desktopWidgets[0] },
        { pluginId: lyrics.id, contribution: { render: 'remote', title: '未启用的远程入口' } },
      ],
    }),
    onNativeRuntimesChanged: (cb: typeof onWindows) => {
      onWindows = cb;
      return unsubscribe;
    },
    onContributionsChanged: (cb: typeof onCatalog) => {
      onCatalog = cb;
      return unsubscribe;
    },
    executePluginCommand: vi.fn().mockResolvedValue({ accepted: true }),
    stopNativeRuntime: vi.fn(),
    controlNativeWindow: vi.fn(),
  };
  vi.stubGlobal('pluginHostApi', api);
  const pinia = createPinia();
  const config = useAppConfigStore(pinia);
  config.config.plugins.items[builtin.id] = { runOnStartup: true, other: 123 };
  const updateConfig = vi.spyOn(config, 'updateConfig').mockResolvedValue(config.config);
  const wrapper = mount(DesktopComponentsSettings, { global: { plugins: [pinia] } });
  await flushPromises();
  async function click(label: string) {
    const button = wrapper.findAll('gt-button').find((button) => button.text() === label);
    expect(button, label).toBeDefined();
    await button!.trigger('click');
    await flushPromises();
  }
  expect(wrapper.text().match(/桌面歌词/g)).toHaveLength(1);
  expect(wrapper.text()).not.toContain('未启用的远程入口');
  expect(wrapper.text()).not.toContain('停止桌面组件');
  await click('打开桌面组件设置');
  onWindows([{ pluginId: builtin.id, backend: 'slint', generation: 1, state: 'ready' }]);
  await flushPromises();
  await click('刷新桌面');
  await click('显示或隐藏');
  expect(api.executePluginCommand.mock.calls).toEqual(
    ['open', 'refresh', 'toggle'].map((s) => [builtin.id, builtin.id + '.' + s])
  );
  await click('停止桌面组件');
  expect(api.stopNativeRuntime).toHaveBeenCalledWith(builtin.id);
  expect(updateConfig).not.toHaveBeenCalled();
  wrapper.getComponent(UiSwitch).vm.$emit('update:modelValue', false);
  await flushPromises();
  expect(updateConfig).toHaveBeenCalledWith({
    plugins: { items: { [builtin.id]: { runOnStartup: false, other: 123 } } },
  });
  await click('打开应用');
  expect(api.controlNativeWindow).toHaveBeenCalledWith(lyrics.id, 'show');
  api.listContributions.mockResolvedValue({ desktopWidgets: [] });
  onCatalog();
  await flushPromises();
  expect(wrapper.text()).not.toContain('桌面歌词');
  expect(wrapper.text()).toContain('桌面整理与图标收纳');
  wrapper.unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(2);
});
