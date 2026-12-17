// @vitest-environment jsdom
import { createPinia } from 'pinia';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import UiTabs from '../../components/ui/UiTabs.vue';
import Plugins from './Plugins.vue';
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../routes/router', () => ({ registerPluginRoutes: vi.fn() }));
vi.mock('../../stores/global_store', () => ({
  useGlobalStore: () => ({ setTopbarColor: vi.fn() }),
}));
vi.mock('../../stores/bar_store', () => ({ useBarStore: () => ({}) }));
vi.mock('../../route_tab_sync', () => ({ syncRouteToPageTabs: vi.fn() }));
vi.mock('../../composables/useInAppNotification', () => ({ notifyError: vi.fn() }));
vi.mock('./PluginDebugPanel.vue', () => ({ default: { template: '<div />' } }));
vi.mock('./PluginPermissionDialog.vue', () => ({ default: { template: '<div />' } }));
enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());
it('switches between installed plugins, the marketplace and both named workspaces', async () => {
  const api = {
    listPlugins: vi.fn().mockResolvedValue([]),
    listNativeRuntimes: vi.fn().mockResolvedValue([]),
    onNativeRuntimesChanged: vi.fn(() => vi.fn()),
    listPages: vi.fn().mockResolvedValue([]),
    listMarketplaces: vi.fn().mockResolvedValue([]),
    listDevSessions: vi.fn().mockResolvedValue([]),
    getHostSummary: vi.fn().mockResolvedValue({ pluginDirectory: '' }),
    onInstallProgress: vi.fn(() => vi.fn()),
    refreshMarketplace: vi.fn().mockResolvedValue({}),
  };
  vi.stubGlobal('pluginHostApi', api);
  const wrapper = mount(Plugins, { global: { plugins: [createPinia()] } });
  await flushPromises();
  const tabs = wrapper.getComponent(UiTabs);
  expect(tabs.props('items')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: 'workflows' }),
      expect.objectContaining({ key: 'playground' }),
    ])
  );
  tabs.vm.$emit('update:modelValue', 'workflows');
  await vi.waitFor(() => expect(wrapper.find('.workflow').exists()).toBe(true));
  tabs.vm.$emit('update:modelValue', 'playground');
  await vi.waitFor(() => expect(wrapper.find('.playground').exists()).toBe(true));
  expect(wrapper.find('.workflow').exists()).toBe(false);
  expect(api.refreshMarketplace).not.toHaveBeenCalled();
  tabs.vm.$emit('update:modelValue', 'marketplace');
  await flushPromises();
  expect(api.refreshMarketplace).toHaveBeenCalledTimes(1);
  expect(wrapper.find('.plugin-view--market').exists()).toBe(true);
});
