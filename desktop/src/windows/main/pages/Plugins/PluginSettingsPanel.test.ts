// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { readFileSync } from 'node:fs';
import { validatePluginSettings, type PluginSettingSchema } from '@guyantools/plugin-sdk';
import { useAppConfigStore } from '../../stores/app_config_store';
import { useHomeProfileStore } from '../../stores/home_profile_store';
import UiTabs from '../../components/ui/UiTabs.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import PluginSettingsPanel from './PluginSettingsPanel.vue';

const manifest = JSON.parse(
  readFileSync('../examples/hello-plugin/guyantools.plugin.json', 'utf8')
);
const schema: Record<string, PluginSettingSchema> = manifest.settings;
const pluginId = manifest.id;
enableAutoUnmount(afterEach);
afterEach(() => vi.unstubAllGlobals());
function setup(fields = schema) {
  let listener: (id: string) => void = () => {};
  const unsubscribe = vi.fn();
  const api = {
    getPluginStateStats: vi.fn().mockResolvedValue(undefined),
    getPluginSettings: vi.fn().mockResolvedValue({ greetingName: 'Ada', repeatCount: 3 }),
    setPluginSetting: vi.fn().mockResolvedValue(undefined),
    resetPluginSetting: vi.fn().mockResolvedValue(undefined),
    onPluginSettingChanged: vi.fn((cb: typeof listener) => {
      listener = cb;
      return unsubscribe;
    }),
  };
  const widgets = ['a', 'b', 'foreign', 'shortcut'].map((id) => ({
    id,
    label: '问候',
    widgetType: id === 'shortcut' ? 'shortcut' : 'plugin',
    sourceType: 'plugin',
    widgetConfig: { widgetId: 'greeting', pluginId: id === 'foreign' ? 'other' : pluginId },
  }));
  const getHomeLayout = vi.fn().mockResolvedValue({ categories: [{ label: '常用', widgets }] });
  vi.stubGlobal('pluginHostApi', api);
  vi.stubGlobal('homeLayoutApi', { getHomeLayout });
  const pinia = createPinia();
  const wrapper = mount(PluginSettingsPanel, {
    props: { pluginId, schema: fields },
    global: { plugins: [pinia] },
  });
  const selectScope = async (kind: string) => {
    wrapper.getComponent(UiTabs).vm.$emit('update:modelValue', kind);
    await flushPromises();
  };
  const row = (key: string) => wrapper.get('[data-setting=' + key + ']');
  const save = async (key: string) => {
    await row(key).get('.plugin-settings__controls gt-button').trigger('click');
    await flushPromises();
  };
  return {
    wrapper,
    api,
    row,
    save,
    selectScope,
    getHomeLayout,
    config: useAppConfigStore(pinia),
    profiles: useHomeProfileStore(pinia),
    notify: (id: string) => listener(id),
    unsubscribe,
  };
}

describe('plugin settings panel', () => {
  it.each([{ standaloneWindow: true }, { startupPage: '潮汐音乐' }])(
    'persists a host-controlled window preference for %o',
    async (target) => {
      const { wrapper, api, config } = setup({});
      expect(wrapper.findComponent(UiSwitch).exists()).toBe(false);
      config.config.plugins.items[pluginId] = { existing: 42 };
      const updateConfig = vi.fn().mockImplementation(async (patch) => ({
        ...config.config,
        plugins: { ...config.config.plugins, ...patch.plugins },
      }));
      vi.stubGlobal('appConfigApi', { updateConfig });
      await wrapper.setProps(target);
      if (target.startupPage) expect(wrapper.text()).toContain('「潮汐音乐」标签页');
      const toggle = wrapper.getComponent(UiSwitch);
      expect(toggle.props('modelValue')).toBe(false);
      for (const enabled of [true, false]) {
        toggle.vm.$emit('update:modelValue', enabled);
        await flushPromises();
        expect(updateConfig).toHaveBeenLastCalledWith({
          plugins: { items: { [pluginId]: { existing: 42, openWindowOnStartup: enabled } } },
        });
        expect(toggle.props('modelValue')).toBe(enabled);
      }
      expect(api.setPluginSetting).not.toHaveBeenCalled();
    }
  );

  it('shows the valid example defaults, descriptions and effective values', async () => {
    validatePluginSettings(manifest.settings);
    const { wrapper, api, row, getHomeLayout } = setup();
    await flushPromises();
    expect(api.getPluginSettings).toHaveBeenCalledWith(pluginId, { kind: 'global' });
    expect(getHomeLayout).not.toHaveBeenCalled();
    expect(wrapper.findAll('[data-setting]')).toHaveLength(4);
    expect(row('greetingName').text()).toContain('默认值：朋友');
    expect(row('greetingName').text()).toContain('1 – 24 个字符');
    expect(row('greetingStyle').text()).toContain('默认值：亲切');
    expect(row('greetingName').getComponent(UiInput).props('modelValue')).toBe('Ada');
    expect(row('showCount').getComponent(UiSwitch).props('modelValue')).toBe(true);
  });
  it('validates text and numeric drafts, persists a typed workspace value and resets to inheritance', async () => {
    const { api, row, selectScope, save } = setup();
    await selectScope('workspace');
    const scope = { kind: 'workspace' };
    expect(api.getPluginSettings).toHaveBeenLastCalledWith(pluginId, scope);
    for (const [key, value] of [
      ['greetingName', ''],
      ['repeatCount', ''],
      ['repeatCount', '6'],
    ]) {
      row(key).getComponent(UiInput).vm.$emit('update:modelValue', value);
      await flushPromises();
      expect(row(key).find('[role=alert]').exists()).toBe(true);
      await save(key);
    }
    expect(api.setPluginSetting).not.toHaveBeenCalled();
    row('repeatCount').getComponent(UiInput).vm.$emit('update:modelValue', '5');
    await flushPromises();
    await save('repeatCount');
    expect(api.setPluginSetting).toHaveBeenCalledWith(pluginId, 'repeatCount', 5, scope);
    api.getPluginSettings.mockResolvedValueOnce({ repeatCount: 2 });
    await row('repeatCount').get('.plugin-settings__heading gt-button').trigger('click');
    await flushPromises();
    expect(api.resetPluginSetting).toHaveBeenCalledWith(pluginId, 'repeatCount', scope);
    expect(row('repeatCount').getComponent(UiInput).props('modelValue')).toBe('2');
  });
  it('filters home instances by owner, sends only the instance ID and follows profile switches', async () => {
    const { wrapper, api, row, selectScope, getHomeLayout, profiles, save } = setup();
    await selectScope('widget');
    const picker = wrapper.getComponent(UiSelect);
    const options: Array<{ value: string | number }> = picker.props('options');
    expect(options.map((option) => option.value)).toEqual(['a', 'b']);
    expect(api.getPluginSettings).toHaveBeenLastCalledWith(pluginId, {
      kind: 'widget',
      instanceId: 'a',
    });
    picker.vm.$emit('update:modelValue', 'b');
    await flushPromises();
    row('showCount').getComponent(UiSwitch).vm.$emit('update:modelValue', false);
    await flushPromises();
    await save('showCount');
    expect(api.setPluginSetting).toHaveBeenCalledWith(pluginId, 'showCount', false, {
      kind: 'widget',
      instanceId: 'b',
    });
    getHomeLayout.mockResolvedValueOnce({ categories: [] });
    profiles.activeProfileKey = 'new-profile';
    await flushPromises();
    expect(wrapper.text()).toContain('尚未添加');
    expect(wrapper.find('[data-setting]').exists()).toBe(false);
  });
  it('distinguishes numeric and string enum values', async () => {
    const { row, save, api } = setup({
      mode: {
        type: 'select',
        title: 'Mode',
        default: '1',
        options: [
          { label: 'Number', value: 1 },
          { label: 'String', value: '1' },
        ],
      },
    });
    await flushPromises();
    const select = row('mode').getComponent(UiSelect);
    expect(select.props('modelValue')).toBe(1);
    select.vm.$emit('update:modelValue', 0);
    await flushPromises();
    await save('mode');
    expect(api.setPluginSetting).toHaveBeenCalledWith(pluginId, 'mode', 1, { kind: 'global' });
  });
  it('ignores unrelated events and stale reads, releases its subscription', async () => {
    const { wrapper, api, notify, unsubscribe, selectScope, row } = setup();
    await flushPromises();
    notify('unrelated');
    expect(api.getPluginSettings).toHaveBeenCalledTimes(1);
    let finish!: (values: Record<string, unknown>) => void;
    api.getPluginSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    notify(pluginId);
    await selectScope('workspace');
    finish({ greetingName: 'old' });
    await flushPromises();
    expect(row('greetingName').getComponent(UiInput).props('modelValue')).toBe('Ada');
    wrapper.unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
  it('handles missing instances and failed layout reads without writing globally', async () => {
    const { wrapper, getHomeLayout, selectScope, api } = setup();
    await flushPromises();
    getHomeLayout.mockRejectedValueOnce(new Error('offline'));
    await selectScope('widget');
    expect(wrapper.get('[role=alert]').text()).toContain('重新加载');
    expect(api.getPluginSettings).toHaveBeenCalledTimes(1);
    await wrapper.get('[role=alert] gt-button').trigger('click');
    await flushPromises();
    expect(api.getPluginSettings).toHaveBeenLastCalledWith(pluginId, {
      kind: 'widget',
      instanceId: 'a',
    });
  });
  it('skips reads for an empty schema', async () => {
    const { wrapper, api } = setup({});
    await flushPromises();
    expect(wrapper.text()).toContain('没有可配置');
    expect(api.getPluginSettings).not.toHaveBeenCalled();
  });
  it('keeps unsaved edits while refreshing other fields on notification', async () => {
    const { row, api, notify } = setup();
    await flushPromises();
    const name = row('greetingName').getComponent(UiInput);
    name.vm.$emit('update:modelValue', 'My draft');
    api.getPluginSettings.mockResolvedValueOnce({
      greetingName: 'Changed elsewhere',
      repeatCount: 4,
    });
    notify(pluginId);
    await flushPromises();
    expect(name.props('modelValue')).toBe('My draft');
    expect(row('repeatCount').getComponent(UiInput).props('modelValue')).toBe('4');
  });
  it('does not cancel instance discovery on a settings notification', async () => {
    const { getHomeLayout, notify, api, selectScope } = setup();
    await flushPromises();
    let resolveLayout!: (value: unknown) => void;
    getHomeLayout.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLayout = resolve;
        })
    );
    await selectScope('widget');
    notify(pluginId);
    resolveLayout({
      categories: [
        {
          label: 'Home',
          widgets: [
            {
              id: 'card',
              widgetType: 'plugin',
              sourceType: 'plugin',
              widgetConfig: { widgetId: 'stats', pluginId },
            },
          ],
        },
      ],
    });
    await flushPromises();
    expect(api.getPluginSettings).toHaveBeenLastCalledWith(pluginId, {
      kind: 'widget',
      instanceId: 'card',
    });
  });
});
