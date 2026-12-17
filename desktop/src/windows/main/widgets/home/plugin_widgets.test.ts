// @vitest-environment jsdom
import { mount, flushPromises } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GridItem } from '../../types/grid';
import {
  persistWidgetCreation,
  providePluginWidgets,
  pluginWidgetSizes,
  type HomePluginWidget,
} from './plugin_widgets';
import PluginWidget from './renderers/PluginWidget.vue';
import WidgetSizePicker from '../../components/CompArea/WidgetSizePicker.vue';
import WidgetEditor from '../../components/CompArea/WidgetEditor.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import UiSelect from '../../components/ui/UiSelect.vue';

vi.mock('../../stores/app_config_store', () => ({
  useAppConfigStore: () => ({ config: { appearance: { theme: 'light' } } }),
}));
vi.mock('./HomeWidgetRenderer.vue', () => ({ default: { template: '<div />' } }));
vi.mock('./HomeWidgetConfigFields.vue', () => ({ default: { template: '<div />' } }));
vi.mock('../../components/ui/UiPersonalizationConfig.vue', () => ({
  default: { template: '<div />' },
}));
vi.mock('../../components/ui/IconPicker.vue', () => ({ default: { template: '<div />' } }));

const fixed = {
  pluginId: 'demo',
  pluginName: 'Demo',
  contribution: {
    id: 'a',
    title: '卡片 A',
    layout: 'fixed',
    size: { colSpan: 3, rowSpan: 2 },
    actionId: 'demo.run',
  },
} satisfies HomePluginWidget;
const responsive = {
  ...fixed,
  contribution: {
    ...fixed.contribution,
    id: 'b',
    title: '卡片 B',
    layout: 'responsive',
    dataCommandId: 'demo.load',
    responsiveSizes: { narrow: { colSpan: 1, rowSpan: 2 }, wide: { colSpan: 5, rowSpan: 3 } },
  },
} satisfies HomePluginWidget;
const other = {
  ...fixed,
  pluginId: 'other',
  pluginName: 'Other',
  contribution: { ...fixed.contribution, actionId: 'other.run' },
} satisfies HomePluginWidget;
const item: GridItem = {
  id: 'instance',
  label: '卡片 B',
  widgetConfig: { pluginId: 'demo', widgetId: 'b', actionId: 'forged' },
  sourceType: 'plugin',
  widgetType: 'plugin',
  color: '',
  hidden: false,
  col: 1,
  row: 1,
  colSpan: 3,
  rowSpan: 2,
  preferredCol: 1,
  preferredRow: 1,
  priority: 1,
  isDragging: false,
};

function setup(render: () => ReturnType<typeof h>) {
  let widgets: HomePluginWidget[] = [
    other,
    fixed,
    responsive,
    { ...fixed, contribution: { id: 'c', title: '侧边栏', target: 'sidebar' } },
  ];
  let notify: () => void;
  const unsubscribe = vi.fn();
  const execute = vi
    .fn()
    .mockResolvedValue({ accepted: true, result: { value: 17, message: '完成' } });
  vi.stubGlobal('pluginHostApi', {
    listContributions: async () => ({ widgets }),
    executeWidgetCommand: execute,
    listPages: async (): Promise<never[]> => [],
    listPlugins: async () => [
      {
        enabled: true,
        status: 'enabled',
        manifest: {
          id: 'demo',
          displayName: 'Demo',
          contributes: {
            commands: [
              { id: 'demo.load', title: '统计', visibility: 'widget' },
              { id: 'demo.run', title: '运行', visibility: 'public' },
              { id: 'demo.old', title: '旧命令' },
            ],
          },
        },
      },
    ],
    onContributionsChanged: (listener: () => void) => {
      notify = listener;
      return unsubscribe;
    },
  });
  const wrapper = mount(
    defineComponent({
      setup() {
        providePluginWidgets();
        return render;
      },
    }),
    {
      global: {
        stubs: {
          UiDialog: { template: '<div><slot/><slot name="footer"/></div>' },
          UiScrollbar: { template: '<div><slot/></div>' },
        },
      },
    }
  );
  return {
    wrapper,
    unsubscribe,
    execute,
    change(next: HomePluginWidget[]) {
      widgets = next;
      notify();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('plugin home cards', () => {
  it('selects a plugin and then one of its home widgets and persists both identities', async () => {
    const { wrapper, execute, change } = setup(() => h(WidgetSizePicker, { visible: true }));
    await flushPromises();
    const selects = () => wrapper.findAllComponents(UiSelect);
    selects()[0].vm.$emit('update:modelValue', 'plugin');
    await nextTick();
    selects()[1].vm.$emit('update:modelValue', 'demo');
    await nextTick();
    expect(selects()[2].props('options')).toHaveLength(2);
    expect(wrapper.text()).toContain('固定尺寸 · 3 × 2');
    const confirm = () => wrapper.get('.widget-size-picker__footer gt-button:last-child');
    await confirm().trigger('click');
    const created = () => wrapper.getComponent(WidgetSizePicker).emitted('confirm');
    expect(created()?.[0][0]).toMatchObject({
      widgetType: 'plugin',
      sourceType: 'plugin',
      widgetConfig: { pluginId: 'demo', widgetId: 'a', layout: 'fixed' },
      label: '卡片 A',
      colSpan: 3,
      rowSpan: 2,
      responsiveSizes: pluginWidgetSizes(fixed.contribution),
    });
    selects()[2].vm.$emit('update:modelValue', 'b');
    await nextTick();
    expect(wrapper.text()).toContain('响应式');
    await confirm().trigger('click');
    expect(created()?.[1][0]).toMatchObject({
      label: '卡片 B',
      widgetConfig: { widgetId: 'b' },
      responsiveSizes: {
        narrow: { colSpan: 1, rowSpan: 2 },
        standard: { colSpan: 3, rowSpan: 2 },
        wide: { colSpan: 5, rowSpan: 3 },
      },
    });
    change([]);
    await flushPromises();
    expect(wrapper.text()).toContain('暂无可用卡片');
    await confirm().trigger('click');
    expect(created()).toHaveLength(2);
    expect(execute).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('locks a fixed size during editing and preserves the binding on save', async () => {
    const visible = ref(false);
    const config = { pluginId: 'demo', widgetId: 'a', layout: 'fixed' as const };
    const { wrapper } = setup(() =>
      h(WidgetEditor, { visible: visible.value, item: { ...item, widgetConfig: config } })
    );
    await flushPromises();
    visible.value = true;
    await flushPromises();
    wrapper.getComponent(UiTabs).vm.$emit('update:modelValue', 'size');
    await nextTick();
    expect(wrapper.text()).toContain('固定尺寸 3 × 2');
    expect(wrapper.find('.widget-editor__size-fields').exists()).toBe(false);
    await wrapper.get('.widget-editor__footer gt-button:last-child').trigger('click');
    expect(wrapper.getComponent(WidgetEditor).emitted('confirm')?.[0][0]).toMatchObject({
      colSpan: 3,
      rowSpan: 2,
      widgetConfig: config,
      responsiveSizes: pluginWidgetSizes(fixed.contribution),
    });
    wrapper.unmount();
  });

  it.each(['demo.run', 'demo.load'])(
    'offers public and legacy commands and validates a saved shortcut to %s',
    async (commandId) => {
      const visible = ref(false);
      const shortcut: GridItem = {
        ...item,
        sourceType: 'shortcut',
        widgetType: 'shortcut',
        action: { type: 'plugin_command', pluginId: 'demo', commandId },
      };
      const { wrapper } = setup(() => h(WidgetEditor, { visible: visible.value, item: shortcut }));
      visible.value = true;
      await flushPromises();
      const picker = wrapper
        .findAllComponents(UiSelect)
        .find((select) => select.props('placeholder') === '请选择命令');
      expect(picker?.props('options')).toEqual([
        { label: '运行', value: 'demo.run' },
        { label: '旧命令', value: 'demo.old' },
      ]);
      const save = () =>
        wrapper.get('.widget-editor__footer gt-button:last-child').trigger('click');
      const editor = wrapper.getComponent(WidgetEditor);
      if (commandId === 'demo.load') {
        expect(picker?.props('modelValue')).toBe('');
        await save();
        expect(editor.emitted('confirm')).toBeUndefined();
        picker?.vm.$emit('update:modelValue', 'demo.run');
        await nextTick();
      }
      expect(picker?.props('modelValue')).toBe('demo.run');
      await save();
      expect(editor.emitted('confirm')?.[0][0]).toMatchObject({
        action: { type: 'plugin_command', pluginId: 'demo', commandId: 'demo.run' },
      });
      wrapper.unmount();
    }
  );

  it('sends widget identity and trigger to the host and refreshes after a click', async () => {
    const { wrapper, unsubscribe, execute, change } = setup(() =>
      h(PluginWidget, { item, interactive: true })
    );
    await flushPromises();
    expect(wrapper.text()).toContain('17');
    const size = { colSpan: 3, rowSpan: 2 };
    expect(execute).toHaveBeenCalledWith('demo', 'b', 'instance', 'load', size);
    await wrapper.get('gt-button').trigger('click');
    await flushPromises();
    expect(execute.mock.calls).toEqual([
      ['demo', 'b', 'instance', 'load', size],
      ['demo', 'b', 'instance', 'action', size],
      ['demo', 'b', 'instance', 'load', size],
    ]);
    change([]);
    await flushPromises();
    expect(wrapper.text()).toContain('卡片不可用');
    expect(wrapper.find('gt-button').exists()).toBe(false);
    change([responsive]);
    await flushPromises();
    expect(wrapper.text()).toContain('17');
    wrapper.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('displays the result of an action-only widget without requesting a load', async () => {
    const greeting = { ...item, widgetConfig: { pluginId: 'demo', widgetId: 'a' } };
    const { wrapper, execute } = setup(() =>
      h(PluginWidget, { item: greeting, interactive: true })
    );
    await flushPromises();
    expect(execute).not.toHaveBeenCalled();
    await wrapper.get('gt-button').trigger('click');
    await flushPromises();
    expect(execute.mock.calls).toEqual([
      ['demo', 'a', 'instance', 'action', { colSpan: 3, rowSpan: 2 }],
    ]);
    expect(wrapper.text()).toContain('完成');
    wrapper.unmount();
  });

  it('does not call commands while previewing', async () => {
    const { wrapper, execute } = setup(() => h(PluginWidget, { item, interactive: false }));
    await flushPromises();
    await wrapper.get('gt-button').trigger('click');
    expect(execute).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('discards a stale response when a widget disappears', async () => {
    const { wrapper, execute, change } = setup(() => h(PluginWidget, { item, interactive: true }));
    const pending = Promise.withResolvers<unknown>();
    execute.mockReturnValueOnce(pending.promise);
    await flushPromises();
    change([]);
    await flushPromises();
    pending.resolve({ accepted: true, result: { message: 'stale' } });
    await flushPromises();
    expect(wrapper.text()).not.toContain('stale');
    wrapper.unmount();
  });
});

describe('plugin card integration', () => {
  it('enforces both axes on each saved breakpoint and always restores a fixed manifest size', () => {
    const saved = {
      narrow: { colSpan: 1, rowSpan: 10 },
      standard: { colSpan: 4, rowSpan: 2 },
      wide: { colSpan: 8, rowSpan: 1 },
    };
    const sizes = pluginWidgetSizes(
      {
        ...responsive.contribution,
        minSize: { colSpan: 2, rowSpan: 2 },
        maxSize: { colSpan: 5, rowSpan: 4 },
      },
      saved
    );
    expect(sizes).toEqual({
      narrow: { colSpan: 2, rowSpan: 4 },
      standard: saved.standard,
      wide: { colSpan: 5, rowSpan: 2 },
    });
    expect(pluginWidgetSizes(fixed.contribution, saved).wide).toEqual(fixed.contribution.size);
  });
  it('uses the selected action ID, emits page navigation and scopes push refreshes to one instance', async () => {
    const card = {
      ...responsive,
      contribution: {
        ...responsive.contribution,
        actions: [{ id: 'next', label: '下一首', commandId: 'demo.private' }],
        pageId: 'player',
      },
    };
    const { wrapper, change, execute } = setup(() =>
      h(
        'div',
        [item, { ...item, id: 'other' }].map((i) => h(PluginWidget, { item: i, interactive: true }))
      )
    );
    const listeners = new Set<
      (event: { pluginId: string; widgetId: string; instanceId: string }) => void
    >();
    Object.assign(window.pluginHostApi!, {
      onWidgetUpdated: (fn: Parameters<typeof listeners.add>[0]) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    });
    change([card]);
    await flushPromises();
    execute.mockClear();
    const first = wrapper.findAllComponents(PluginWidget)[0];
    await first
      .findAll('gt-button')
      .find((b) => b.text() === '打开')!
      .trigger('click');
    expect(first.emitted('open')).toHaveLength(1);
    await first.get('gt-icon-button[title="卡片菜单"]').trigger('click');
    expect(first.emitted('menu')).toHaveLength(1);
    await first
      .findAll('gt-button')
      .find((b) => b.text() === '下一首')!
      .trigger('click');
    await flushPromises();
    expect(execute.mock.calls[0]).toEqual([
      'demo',
      'b',
      'instance',
      'action',
      { colSpan: 3, rowSpan: 2 },
      'next',
    ]);
    execute.mockClear();
    listeners.forEach((fn) => fn({ pluginId: 'demo', widgetId: 'b', instanceId: 'other' }));
    await flushPromises();
    expect(execute).toHaveBeenCalledExactlyOnceWith('demo', 'b', 'other', 'load', {
      colSpan: 3,
      rowSpan: 2,
    });
    wrapper.unmount();
    expect(listeners.size).toBe(0);
  });
  it('does not execute a custom card entry or mount it in a preview', async () => {
    const { wrapper, change, execute } = setup(() => h(PluginWidget, { item, interactive: false }));
    const mountWidget = vi.fn();
    Object.assign(window.pluginHostApi!, { mountWidget });
    change([
      {
        ...responsive,
        contribution: { ...responsive.contribution, render: 'custom', entry: './index.html' },
      },
    ]);
    await flushPromises();
    expect(wrapper.text()).toContain('自定义卡片预览');
    expect(wrapper.find('iframe,webview').exists()).toBe(false);
    expect(execute).not.toHaveBeenCalled();
    expect(mountWidget).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});

it('stages validated settings for this instance and clamps edited dimensions before saving', async () => {
  const visible = ref(false);
  const { wrapper, change } = setup(() => h(WidgetEditor, { visible: visible.value, item }));
  const getPluginSettings = vi.fn(async () => ({ speed: 4 }));
  const setPluginSetting = vi.fn(async () => {});
  Object.assign(window.pluginHostApi!, {
    getPluginSettings,
    setPluginSetting,
    listPlugins: async () => [
      {
        enabled: true,
        manifest: {
          id: 'demo',
          displayName: 'demo',
          settings: { speed: { type: 'number', title: 'Speed', minimum: 1, maximum: 10 } },
        },
      },
    ],
  });
  change([
    {
      ...responsive,
      contribution: {
        ...responsive.contribution,
        minSize: { colSpan: 2, rowSpan: 2 },
        maxSize: { colSpan: 5, rowSpan: 4 },
      },
    },
  ]);
  await flushPromises();
  visible.value = true;
  await flushPromises();
  const scope = { kind: 'widget', instanceId: 'instance' };
  expect(getPluginSettings).toHaveBeenCalledWith('demo', scope);
  const input = wrapper
    .findAllComponents(UiInput)
    .find((field) => field.props('modelValue') === '4')!;
  input.vm.$emit('update:modelValue', '25');
  await nextTick();
  const confirm = () => wrapper.get('.widget-editor__footer gt-button:last-child').trigger('click');
  await confirm();
  expect(setPluginSetting).not.toHaveBeenCalled();
  input.vm.$emit('update:modelValue', '6');
  await nextTick();
  wrapper.getComponent(UiTabs).vm.$emit('update:modelValue', 'size');
  await nextTick();
  const axes = wrapper.get('.widget-editor__size-fields').findAllComponents(UiInput);
  axes[0].vm.$emit('update:modelValue', '11');
  axes[1].vm.$emit('update:modelValue', '1');
  await nextTick();
  expect(setPluginSetting).not.toHaveBeenCalled();
  await confirm();
  await flushPromises();
  expect(setPluginSetting).toHaveBeenCalledExactlyOnceWith('demo', 'speed', 6, scope);
  expect(wrapper.getComponent(WidgetEditor).emitted('confirm')?.[0][0]).toMatchObject({
    colSpan: 5,
    rowSpan: 2,
  });
  wrapper.unmount();
});

it('defers the first command until creation succeeds and propagates failures to the layout queue', async () => {
  const inserted = ref(false);
  const { wrapper, execute } = setup(() =>
    inserted.value ? h(PluginWidget, { item, interactive: true }) : h('div')
  );
  const insert = vi.fn(() => {
    inserted.value = true;
  });
  await expect(
    persistWidgetCreation(
      async () => {
        throw new Error('database unavailable');
      },
      () => true,
      insert
    )
  ).rejects.toThrow('database unavailable');
  const pending = Promise.withResolvers<void>();
  const saving = persistWidgetCreation(
    () => pending.promise,
    () => true,
    insert
  );
  await flushPromises();
  expect(insert).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  pending.resolve();
  await saving;
  await flushPromises();
  expect(insert).toHaveBeenCalledOnce();
  expect(execute).toHaveBeenCalledOnce();
  wrapper.unmount();
});

it('discards queued or in-flight plugin creates after a profile switch', async () => {
  const pending = Promise.withResolvers<void>();
  const save = vi.fn(() => pending.promise);
  let active = true;
  const insert = vi.fn();
  const first = persistWidgetCreation(save, () => active, insert);
  active = false;
  pending.resolve();
  await first;
  await persistWidgetCreation(save, () => active, insert);
  expect(save).toHaveBeenCalledOnce();
  expect(insert).not.toHaveBeenCalled();
});
