// @vitest-environment jsdom
import { createPinia } from 'pinia';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import PluginStoragePanel from './PluginStoragePanel.vue';
import PluginSettingsPanel from './PluginSettingsPanel.vue';
import PluginUninstallDialog from './PluginUninstallDialog.vue';

enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());
function setup() {
  const stats = {
    kvKeys: 3,
    kvBytes: 1024,
    cacheKeys: 2,
    cacheBytes: 45,
    quotaBytes: 5242880,
    settingOverrides: 3,
    settingsBytes: 12,
  };
  const api = {
    onPluginSettingChanged: vi.fn(() => vi.fn()),
    getPluginStateStats: vi.fn().mockResolvedValue(stats),
    exportPluginState: vi.fn().mockResolvedValue({ entries: 4, excluded: 2 }),
    importPluginState: vi.fn().mockResolvedValue({ entries: 5, excluded: 1 }),
    resetPluginState: vi.fn().mockResolvedValue({ ...stats, cacheKeys: 0, cacheBytes: 0 }),
  };
  vi.stubGlobal('pluginHostApi', api);
  const wrapper = mount(PluginSettingsPanel, {
    props: { pluginId: 'demo' },
    global: { plugins: [createPinia()] },
  });
  const panel = wrapper.getComponent(PluginStoragePanel);
  const click = async (label: string) => {
    const button = panel.findAll('gt-button').find((item) => item.text() === label);
    expect(button).toBeDefined();
    await button!.trigger('click');
    await flushPromises();
  };
  return { wrapper, panel, api, click };
}

describe('plugin state management', () => {
  it('shows usage even without settings and requires explicit cache confirmation', async () => {
    const { api, wrapper, click } = setup();
    await flushPromises();
    expect(wrapper.text()).toContain('1.0 KB');
    expect(wrapper.text()).toContain('其中缓存 · 2 项');
    await click('清除缓存');
    await click('取消');
    expect(api.resetPluginState).not.toHaveBeenCalled();
    await click('清除缓存');
    await click('确认清除缓存');
    expect(api.resetPluginState).toHaveBeenCalledWith('demo', 'cache');
    expect(wrapper.text()).toContain('其中缓存 · 0 项');
  });
  it('keeps storage and setting reset independent', async () => {
    const { api, panel, click } = setup();
    await flushPromises();
    await click('清空私有数据');
    await click('确认清空私有数据');
    expect(api.resetPluginState).toHaveBeenLastCalledWith('demo', 'storage');
    expect(panel.emitted('changed')).toBeUndefined();
    await click('重置全部设置');
    await click('确认重置全部设置');
    expect(api.resetPluginState).toHaveBeenLastCalledWith('demo', 'settings');
    expect(panel.emitted('changed')).toHaveLength(1);
  });
  it('reports counts without exposing paths and refreshes only after confirmed import', async () => {
    const { api, panel, click } = setup();
    await flushPromises();
    await click('导出备份');
    expect(api.exportPluginState).toHaveBeenCalledWith('demo');
    expect(panel.text()).toContain('跳过 2 项');
    api.importPluginState.mockResolvedValueOnce(null);
    await click('导入备份');
    expect(panel.emitted('changed')).toBeUndefined();
    await click('导入备份');
    expect(api.getPluginStateStats).toHaveBeenCalledTimes(2);
    expect(panel.emitted('changed')).toHaveLength(1);
    api.importPluginState.mockRejectedValueOnce(new Error('private path'));
    await click('导入备份');
    expect(panel.text()).toContain('导入失败');
    expect(panel.text()).not.toContain('private path');
  });
  it.each([true, false])(
    'defaults to retention and propagates the explicit choice %s',
    async (keep) => {
      const wrapper = mount(PluginUninstallDialog, { props: { name: 'Demo' } });
      const checkbox = wrapper.getComponent(UiCheckbox);
      expect(checkbox.props('modelValue')).toBe(true);
      if (!keep) {
        checkbox.vm.$emit('update:modelValue', false);
        await flushPromises();
        expect(wrapper.text()).toContain('无法撤销');
      }
      await wrapper.findAll('gt-button')[1].trigger('click');
      expect(wrapper.emitted('confirm')).toEqual([[keep ? 'keep' : 'remove']]);
    }
  );
});
