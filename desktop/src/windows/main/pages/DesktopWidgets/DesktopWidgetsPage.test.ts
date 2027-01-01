// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { APP_INTERNAL_FUNCTIONS } from '@/contracts/app_config';
import {
  BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID as id,
  type DesktopRequest,
} from '@/contracts/desktop_widgets';
import DesktopWidgetsPage from './DesktopWidgetsPage.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import UiColorPicker from '../../components/ui/UiColorPicker.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import sample from '../../../../../../examples/desktop-focus/guyantools.plugin.json';

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
enableAutoUnmount(afterEach);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function setup(running = true) {
  let refreshCatalog: () => void;
  const stopped = vi.fn(),
    dispose = vi.fn();
  const state = {
    generation: 2,
    revision: 3,
    ready: true,
    showing: true,
    selected: 10,
    providers: [
      {
        key: 'sample.player/controls',
        pluginName: '测试播放器',
        installedAt: 'version-a',
        widget: {
          title: '播放控制',
          description: '测试组件',
          card: { textLabel: '', actions: [{ id: 'next', label: '下一张' }] },
        },
      },
    ],
    look: { palette: 0, font: 'Microsoft YaHei UI', colorMode: 'light', material: 'normal' },
    options: { watch: true },
    cards: [
      {
        card: {
          id: 10,
          kind: 'plugin',
          plugin: {
            key: 'sample.player/controls',
            installedAt: 'version-a',
            workspace: 'default',
            instanceId: 'card-abc',
          },
          title: '动态壁纸',
          note: '',
          visible: true,
          pos: { width: 302, height: 164 },
        },
        typeName: '动态壁纸',
        extension: { available: true, busy: false, view: { message: '就绪' } },
      },
    ],
    monitors: [{ id: 'A', width: 1920, height: 1080, primary: true }],
    status: '正常',
    busy: false,
    readOnly: false,
    rules: [] as unknown[],
    history: [] as unknown[],
    transfer: { step: 'idle', total: 0, checked: 0, report: '' },
  };
  let resolve!: (value: unknown) => void;
  const control = vi.fn(async (q: DesktopRequest) => {
    if (q.op === 'wait')
      return new Promise((r) => {
        resolve = r;
      });
    if (q.op === 'apply') {
      state.revision++;
      if (q.action.key === 'save-card') {
        const card = state.cards.find((row) => row.card.id === q.action.card)!.card;
        card.title = q.action.text!;
        if (q.action.note !== undefined) card.note = q.action.note;
      }
    }
    return structuredClone(state);
  });
  const pins = vi.fn().mockResolvedValue([]);
  vi.stubGlobal('pluginHostApi', {
    listPlugins: async () => [
      { manifest: { id }, installSource: { type: 'builtin' }, enabled: true, status: 'enabled' },
      { manifest: sample, enabled: true, status: 'enabled', installSource: { type: 'local' } },
    ],
    listContributions: async () => ({
      desktopWidgets: sample.contributes.desktopWidgets.map((contribution) => ({
        pluginId: sample.id,
        pluginName: sample.displayName,
        contribution,
      })),
    }),
    listNativeRuntimes: async () =>
      running ? [{ pluginId: id, state: 'ready', generation: 2 }] : [],
    onContributionsChanged: (callback: () => void) => {
      refreshCatalog = callback;
      return dispose;
    },
    onNativeRuntimesChanged: () => dispose,
    onDesktopPinsChanged: () => dispose,
    stopNativeRuntime: stopped,
    desktopControl: control,
    desktopPins: pins,
  });
  const wrapper = mount(DesktopWidgetsPage, { global: { plugins: [createPinia()] } });
  async function click(label: string) {
    const item = wrapper.findAll('button,gt-button').find((el) => el.text() === label);
    expect(item, label).toBeDefined();
    await item!.trigger('click');
    await flushPromises();
  }
  return {
    wrapper,
    state,
    control,
    stopped,
    dispose,
    click,
    pins,
    refreshCatalog: () => refreshCatalog(),
    notify: () => resolve({ generation: state.generation, revision: state.revision }),
  };
}
it('provides a standalone internal page and never starts a stopped desktop just by opening settings', async () => {
  expect(APP_INTERNAL_FUNCTIONS).toContainEqual(
    expect.objectContaining({ id: 'desktop-widgets', route: '/desktop-widgets' })
  );
  const f = setup(false);
  await flushPromises();
  expect(f.control).not.toHaveBeenCalled();
  await f.click('启动桌面组件');
  expect(f.control).toHaveBeenCalledWith({ op: 'read', start: true });
  expect(f.wrapper.text()).toContain('下一张');
});
it('explains that a desktop double click includes system icons and keeps the existing setting', async () => {
  const f = setup();
  await flushPromises();
  f.wrapper.getComponent(UiTabs).vm.$emit('update:modelValue', 'settings');
  await flushPromises();
  const toggle = f.wrapper
    .findAllComponents(UiSwitch)
    .find((s) => s.attributes('aria-label') === '双击桌面空白处隐藏组件和图标')!;
  expect(f.wrapper.text()).toContain('系统桌面图标，再次双击恢复');
  expect(toggle.props('modelValue')).toBe(false);
  toggle.vm.$emit('update:modelValue', true);
  await flushPromises();
  expect(f.control).toHaveBeenCalledWith({
    op: 'apply',
    generation: 2,
    revision: 3,
    action: { key: 'double-click' },
  });
});
it('dispatches the selected card identity, drops late events and cancels the pending wait on unmount', async () => {
  const f = setup();
  await flushPromises();
  await f.click('下一张');
  expect(f.control).toHaveBeenCalledWith({
    op: 'apply',
    generation: 2,
    revision: 3,
    action: { key: 'extension-action', card: 10, text: 'next' },
  });
  f.state.cards[0].card.title = '原生编辑';
  f.state.revision++;
  f.notify();
  await flushPromises();
  expect(f.wrapper.text()).toContain('原生编辑');
  f.wrapper.unmount();
  expect(f.control).toHaveBeenLastCalledWith({ op: 'cancel', generation: 2, revision: 5 });
  const calls = f.control.mock.calls.length;
  f.notify();
  await flushPromises();
  expect(f.control).toHaveBeenCalledTimes(calls);
  expect(f.dispose).toHaveBeenCalledTimes(2);
  expect(f.stopped).not.toHaveBeenCalled();
});
it('starts without any provider and hides unavailable actions without discarding saved cards', async () => {
  const f = setup();
  f.state.providers = [];
  f.state.cards[0].extension.available = false;
  await flushPromises();
  expect(f.wrapper.text()).not.toContain('下一张');
  expect(f.wrapper.text()).toContain('插件未连接');
  expect(f.wrapper.get('.dw-add').text()).not.toContain('动态壁纸');
  expect(f.wrapper.get('.dw-add').text()).toContain('收纳盒');
  expect(f.wrapper.get('.dw-add').text()).toContain('映射文件夹');
});

it('requires explicit confirmation before reconnecting a previous installation', async () => {
  const f = setup();
  f.state.cards[0].extension.available = false;
  Object.assign(f.state.cards[0].extension, { reconnect: '测试播放器' });
  await flushPromises();
  await f.click('重新连接');
  const dialog = useConfirmDialog();
  expect(dialog.visible.value).toBe(true);
  expect(f.control.mock.calls.some(([q]) => q.op === 'apply')).toBe(false);
  dialog.confirm();
  await flushPromises();
  expect(f.control).toHaveBeenCalledWith({
    op: 'apply',
    generation: 2,
    revision: 3,
    action: { key: 'reconnect-extension', card: 10, confirmed: true },
  });
});

it('keeps one native wait when unrelated plugin or Web pin settings change', async () => {
  const f = setup();
  await flushPromises();
  f.refreshCatalog();
  f.refreshCatalog();
  await flushPromises();
  expect(f.control.mock.calls.map(([q]) => q.op)).toEqual(['read', 'wait']);
});

it.each(['desktop', 'folder'])('routes %s view and order to the active card', async (kind) => {
  const f = setup();
  const row = f.state.cards[0];
  Object.assign(row, { samples: ['项目计划.md'], count: 1 });
  Object.assign(row.card, { kind, listView: true, fileOrder: 'size' });
  await flushPromises();
  const select = (label: string) =>
    f.wrapper.findAllComponents(UiSelect).find((s) => s.attributes('aria-label') === label)!;
  expect(select('盒内视图').props('modelValue')).toBe(1);
  expect(select('当前盒子排序').props('modelValue')).toBe(5);
  expect(f.wrapper.get('.dw-samples.dw-list-view').text()).toContain('项目计划.md');
  select('盒内视图').vm.$emit('update:modelValue', 0);
  await flushPromises();
  expect(f.control).toHaveBeenCalledWith({
    op: 'apply',
    generation: 2,
    revision: 3,
    action: { key: 'box-view', card: 10, value: 0 },
  });
  select('当前盒子排序').vm.$emit('update:modelValue', 4);
  await flushPromises();
  expect(f.control).toHaveBeenCalledWith({
    op: 'apply',
    generation: 2,
    revision: 4,
    action: { key: 'box-order', card: 10, value: 4 },
  });
  const pass = f.wrapper
    .findAllComponents(UiSwitch)
    .find((s) => s.attributes('aria-label') === '内容区点击穿透')!;
  expect(pass.props('modelValue')).toBe(false);
  pass.vm.$emit('update:modelValue', true);
  await flushPromises();
  expect(f.control).toHaveBeenCalledWith({
    op: 'apply',
    generation: 2,
    revision: 5,
    action: { key: 'box-click-through', card: 10, value: 1 },
  });
});

it('keeps colour edits local until confirmation and clears drafts when the scope changes', async () => {
  const f = setup();
  await flushPromises();
  f.wrapper.getComponent(UiTabs).vm.$emit('update:modelValue', 'appearance');
  await flushPromises();
  const editor = () =>
    f.wrapper.findAllComponents(UiInput).find((s) => s.attributes('aria-label') === '背景颜色值')!;
  const picker = f.wrapper.getComponent(UiColorPicker);
  for (const draft of ['#ffdd00', '#112233', '#aaccee'])
    picker.vm.$emit('update:modelValue', draft);
  await flushPromises();
  expect(editor().props('modelValue')).toBe('#aaccee');
  editor().vm.$emit('update:modelValue', 'oops');
  await flushPromises();
  expect(f.wrapper.get('[role="alert"]').text()).toContain('#RGB');
  expect(f.control.mock.calls.filter(([q]) => q.op === 'apply')).toHaveLength(0);
  editor().vm.$emit('update:modelValue', 'abc');
  await flushPromises();
  await f.click('应用');
  expect(f.control).toHaveBeenCalledWith({
    op: 'apply',
    generation: 2,
    revision: 3,
    action: { key: 'custom-color', card: 10, text: '#AABBCC' },
  });
  const scope = f.wrapper
    .findAllComponents(UiSelect)
    .find((s) => s.attributes('aria-label') === '选择外观设置范围')!;
  scope.vm.$emit('update:modelValue', 0);
  await flushPromises();
  expect(editor().props('modelValue')).toBe('');
  picker.vm.$emit('update:modelValue', '#304050');
  await flushPromises();
  await f.click('应用');
  expect(f.control).toHaveBeenCalledWith({
    op: 'apply',
    generation: 2,
    revision: 4,
    action: { key: 'custom-color', text: '#304050' },
  });
});

it('preserves a draft across tabs and merges unrelated native updates before saving', async () => {
  const f = setup();
  const row = f.state.cards[0].card;
  f.state.providers[0].widget.card.textLabel = '便签内容';
  row.note = '原文';
  await flushPromises();
  f.wrapper.getComponent(UiTextarea).vm.$emit('update:modelValue', '会议记录');
  f.wrapper.getComponent(UiTabs).vm.$emit('update:modelValue', 'rules');
  await flushPromises();
  row.title = '独立窗口改名';
  f.state.revision++;
  f.notify();
  await flushPromises();
  f.wrapper.getComponent(UiTabs).vm.$emit('update:modelValue', 'cards');
  await flushPromises();
  expect(f.wrapper.getComponent(UiTextarea).props('modelValue')).toBe('会议记录');
  expect(f.wrapper.getComponent(UiInput).props('modelValue')).toBe('独立窗口改名');
  await f.click('保存修改');
  expect(f.control).toHaveBeenCalledWith({
    op: 'apply',
    generation: 2,
    revision: 4,
    action: { key: 'save-card', card: 10, text: '独立窗口改名', note: '会议记录' },
  });
  expect(f.wrapper.text()).not.toContain('放弃修改');
});
it('requires a choice for concurrent edits to the same field and saves both fields together', async () => {
  const f = setup();
  const row = f.state.cards[0].card;
  f.state.providers[0].widget.card.textLabel = '便签内容';
  await flushPromises();
  f.wrapper.getComponent(UiInput).vm.$emit('update:modelValue', '本地标题');
  f.wrapper.getComponent(UiTextarea).vm.$emit('update:modelValue', '本地便签');
  row.title = '远端标题';
  row.note = '远端便签';
  f.state.revision++;
  f.notify();
  await flushPromises();
  expect(f.wrapper.findAll('.dw-conflict')).toHaveLength(2);
  expect(f.wrapper.text()).toContain('远端便签');
  await f.click('保存修改');
  expect(f.control.mock.calls.some(([q]) => q.op === 'apply')).toBe(false);
  await f.click('使用新内容');
  await f.click('保留我的草稿');
  await f.click('保存修改');
  expect(f.control.mock.calls.filter(([q]) => q.op === 'apply')).toEqual([
    [
      {
        op: 'apply',
        generation: 2,
        revision: 4,
        action: { key: 'save-card', card: 10, text: '远端标题', note: '本地便签' },
      },
    ],
  ]);
  expect(f.wrapper.text()).not.toContain('放弃修改');
});
it('does not submit a stale destructive action after the native window changes state', async () => {
  const f = setup();
  await flushPromises();
  await f.click('移除组件');
  const dialog = useConfirmDialog();
  expect(dialog.visible.value).toBe(true);
  f.state.revision++;
  f.notify();
  await flushPromises();
  dialog.confirm();
  await flushPromises();
  expect(f.control.mock.calls.some(([q]) => q.op === 'apply')).toBe(false);
  expect(f.wrapper.text()).toContain('桌面已发生变化');
});
it('mounts desktop web contributions through the pin manager and releases listeners', async () => {
  const f = setup();
  await flushPromises();
  f.wrapper.getComponent(UiTabs).vm.$emit('update:modelValue', 'plugins');
  await flushPromises();
  expect(f.wrapper.text()).toContain('今日专注');
  expect(f.wrapper.text()).toContain('目标进度');
  await f.click('固定到桌面');
  expect(f.pins).toHaveBeenCalledWith({ op: 'add', pluginId: sample.id, widgetId: 'focus' });
  f.wrapper.unmount();
  expect(f.dispose).toHaveBeenCalledTimes(5);
});
