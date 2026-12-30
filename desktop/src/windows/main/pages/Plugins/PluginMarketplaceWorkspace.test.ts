// @vitest-environment jsdom
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  PluginInstallProgress,
  PluginPermission,
  PluginManifest,
} from '@/contracts/plugin_host';
import UiTabs from '../../components/ui/UiTabs.vue';
import UiButton from '../../components/ui/UiButton.vue';
import Plugins from './Plugins.vue';
import PluginPermissionDialog from './PluginPermissionDialog.vue';
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../routes/router', () => ({ registerPluginRoutes: vi.fn() }));
vi.mock('../../stores/global_store', () => ({
  useGlobalStore: () => ({ setTopbarColor: vi.fn() }),
}));
vi.mock('../../stores/bar_store', () => ({ useBarStore: () => ({}) }));
vi.mock('../../route_tab_sync', () => ({ syncRouteToPageTabs: vi.fn() }));
vi.mock('../../composables/useInAppNotification', () => ({ notifyError: vi.fn() }));
vi.mock('./PluginDebugPanel.vue', () => ({ default: { template: '<div />' } }));
vi.mock('./PluginPermissionDialog.vue', () => ({
  default: { props: ['plugin', 'visible'], template: '<div />' },
}));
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
    checkLocalPluginUpdates: vi.fn().mockResolvedValue([]),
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

it('chooses a ZIP, installs it and opens the plugin permission dialog', async () => {
  const zipPath = 'C:/packages/example.zip';
  const record = {
    manifest: { id: 'example.zip', displayName: 'ZIP plugin', permissions: ['ui.contribute'] },
    installSource: { type: 'zip', value: zipPath },
    approvedPermissions: [] as PluginPermission[],
    enabled: false,
  };
  const api = {
    listPlugins: vi.fn().mockResolvedValue([]),
    listNativeRuntimes: vi.fn().mockResolvedValue([]),
    onNativeRuntimesChanged: vi.fn(() => vi.fn()),
    listPages: vi.fn().mockResolvedValue([]),
    listMarketplaces: vi.fn().mockResolvedValue([]),
    listDevSessions: vi.fn().mockResolvedValue([]),
    getHostSummary: vi.fn().mockResolvedValue({ pluginDirectory: '' }),
    checkLocalPluginUpdates: vi.fn().mockResolvedValue([]),
    onInstallProgress: vi.fn(() => vi.fn()),
    pickPluginZip: vi.fn().mockResolvedValue(zipPath),
    installFromZip: vi.fn().mockResolvedValue(record),
  };
  vi.stubGlobal('pluginHostApi', api);
  const wrapper = mount(Plugins, {
    global: {
      plugins: [createPinia()],
      stubs: {
        UiDrawer: { props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' },
      },
    },
  });
  await flushPromises();
  const open = wrapper.findAll('gt-button').find((button) => button.text() === '安装插件');
  await open!.trigger('click');
  const methods = wrapper
    .findAllComponents(UiTabs)
    .find((tabs) => tabs.props('items').some((item: { key: string }) => item.key === 'zip'));
  methods!.vm.$emit('update:modelValue', 'zip');
  await flushPromises();
  const [form] = wrapper.findAll('.drawer-form');
  const [choose, install] = form.findAllComponents(UiButton);
  expect(install.props('disabled')).toBe(true);
  await choose.trigger('click');
  await flushPromises();
  expect(api.pickPluginZip).toHaveBeenCalledOnce();
  await install.trigger('click');
  await flushPromises();
  expect(api.installFromZip).toHaveBeenCalledExactlyOnceWith(zipPath);
  const review = wrapper
    .findAllComponents(PluginPermissionDialog)
    .find((dialog) => dialog.props('visible'));
  expect(review?.props('plugin')).toEqual(record);
});

it('clears the update progress when the user cancels', async () => {
  const plugin = {
    manifest: {
      id: 'example.local',
      displayName: 'Local plugin',
      version: '1.0.0',
      category: 'productivity',
      permissions: [] as PluginPermission[],
      contributes: { pages: [] } as PluginManifest['contributes'],
    },
    installSource: { type: 'local', path: 'C:/plugins/example.local' },
    approvedPermissions: [] as PluginPermission[],
    enabled: false,
    status: 'disabled',
  };
  let reportProgress: ((progress: PluginInstallProgress) => void) | undefined;
  let cancelUpdate: (() => void) | undefined;
  const api = {
    listPlugins: vi.fn().mockResolvedValue([plugin]),
    listNativeRuntimes: vi.fn().mockResolvedValue([]),
    onNativeRuntimesChanged: vi.fn(() => vi.fn()),
    listPages: vi.fn().mockResolvedValue([]),
    listMarketplaces: vi.fn().mockResolvedValue([]),
    listDevSessions: vi.fn().mockResolvedValue([]),
    listPluginJobs: vi.fn().mockResolvedValue([]),
    getHostSummary: vi.fn().mockResolvedValue({ pluginDirectory: '' }),
    checkLocalPluginUpdates: vi.fn().mockResolvedValue([
      {
        pluginId: plugin.manifest.id,
        sourcePath: plugin.installSource.path,
        currentVersion: plugin.manifest.version,
        changed: true,
        changeType: 'content',
      },
    ]),
    onInstallProgress: vi.fn((listener: (progress: PluginInstallProgress) => void) => {
      reportProgress = listener;
      return vi.fn();
    }),
    updatePlugin: vi.fn(
      () =>
        new Promise<never>((_resolve, reject) => {
          cancelUpdate = () => reject(new Error('已取消插件安装'));
        })
    ),
  };
  vi.stubGlobal('pluginHostApi', api);
  const wrapper = mount(Plugins, { global: { plugins: [createPinia()] } });
  await flushPromises();

  const update = wrapper.findAll('gt-button').find((button) => button.text().trim() === '更新');
  expect(update).toBeDefined();
  await update!.trigger('click');
  reportProgress?.({ phase: 'validating', progress: 0.5, pluginId: plugin.manifest.id });
  await nextTick();
  expect(wrapper.find('.install-progress').exists()).toBe(true);

  cancelUpdate?.();
  await flushPromises();
  expect(wrapper.find('.install-progress').exists()).toBe(false);
});
