// @vitest-environment jsdom
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { h } from 'vue';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginExtensionItem } from '@guyantools/plugin-sdk';
import ExtensionHost from '@/windows/shared/PluginExtensionHost.vue';
import MainWindowPluginItem from './MainWindowPluginItem.vue';
import ScreenshotCapturePanel from './screenshot/ScreenshotCapturePanel.vue';
import { mainWindowPluginPositionStyle } from './main_window_plugin_position';

enableAutoUnmount(afterEach);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const item: PluginExtensionItem = {
  pluginId: 'demo',
  pluginName: 'Demo',
  id: 'capture',
  title: '截图',
  order: 0,
  location: 'main.floating',
  icon: 'scan-line',
};
function setup() {
  let refresh!: () => void;
  const listExtensions = vi.fn().mockResolvedValue([]);
  const executeExtension = vi.fn();
  const off = vi.fn();
  vi.stubGlobal('pluginHostApi', {
    listExtensions,
    executeExtension,
    onContributionsChanged(fn: () => void) {
      refresh = fn;
      return off;
    },
  });
  const wrapper = mount(ExtensionHost, {
    attachTo: document.body,
    props: { location: 'main.floating' },
    slots: {
      default: ({ items }: { items: PluginExtensionItem[] }) =>
        items.map((entry) => h(MainWindowPluginItem, { key: entry.id, item: entry })),
    },
    global: { plugins: [createPinia()], stubs: { IconRenderer: true } },
  });
  return { wrapper, listExtensions, executeExtension, off, refresh: () => refresh() };
}

it('does not show a launcher merely because the screenshot preload is installed', async () => {
  let state!: (value: { state: string }) => void;
  const off = vi.fn();
  vi.stubGlobal('screenshotApi', {
    onCaptureResult: () => off,
    onCaptureState: (cb: typeof state) => {
      state = cb;
      return off;
    },
  });
  const wrapper = mount(ScreenshotCapturePanel, {
    global: { plugins: [createPinia()], stubs: { IconRenderer: true } },
  });
  expect(wrapper.find('gt-icon-button').exists()).toBe(false);
  state({ state: 'selecting' });
  await flushPromises();
  expect(wrapper.text()).toContain('框选区域');
  state({ state: 'cancelled' });
  await flushPromises();
  expect(wrapper.find('gt-icon-button').exists()).toBe(false);
  wrapper.unmount();
  expect(off).toHaveBeenCalledTimes(2);
});

it('adds a native action only after authorization and removes it on refresh', async () => {
  const { wrapper, refresh, listExtensions, executeExtension, off } = setup();
  await flushPromises();
  expect(wrapper.find('gt-icon-button').exists()).toBe(false);
  listExtensions.mockResolvedValue([item]);
  refresh();
  await flushPromises();
  const trigger = wrapper.get('gt-icon-button');
  expect(trigger.attributes('title')).toBe('截图');
  await trigger.trigger('click');
  expect(executeExtension).toHaveBeenCalledExactlyOnceWith(
    'demo',
    'capture',
    'main.floating',
    {},
    undefined
  );
  listExtensions.mockResolvedValue([]);
  refresh();
  await flushPromises();
  expect(wrapper.find('gt-icon-button').exists()).toBe(false);
  wrapper.unmount();
  expect(off).toHaveBeenCalledOnce();
});

it('renders interactive DOM inside the current document and releases its input listeners', async () => {
  const { wrapper, refresh, listExtensions, executeExtension } = setup();
  const root = { id: 1, tag: 'button', text: '计数 0', events: { click: 7 } };
  listExtensions.mockResolvedValue([{ ...item, icon: undefined, content: { root } }]);
  executeExtension.mockResolvedValue({ root: { ...root, text: '计数 1' } });
  refresh();
  await flushPromises();
  const surface = wrapper.get('.main-window-plugin__content').element;
  const button = surface.shadowRoot!.querySelector('button')!;
  expect(button.ownerDocument).toBe(document);
  expect(button.textContent).toBe('计数 0');
  button.click();
  await flushPromises();
  expect(executeExtension).toHaveBeenCalledWith(
    'demo',
    'capture',
    'main.floating',
    {},
    expect.objectContaining({ nodeId: 1, bindingId: 7, name: 'click' })
  );
  expect(button.textContent).toBe('计数 1');
  wrapper.unmount();
  expect(surface.shadowRoot!.childNodes).toHaveLength(0);
  button.click();
  expect(executeExtension).toHaveBeenCalledOnce();
});

it('places floating entries at their declared anchor or absolute coordinates', () => {
  expect(mainWindowPluginPositionStyle()).toMatchObject({ right: '18px', bottom: '58px' });
  expect(mainWindowPluginPositionStyle(undefined, 2)).toMatchObject({
    right: '18px',
    bottom: '154px',
  });
  expect(
    mainWindowPluginPositionStyle({ anchor: 'top-left', offset: { x: 16, y: 20 } })
  ).toMatchObject({
    left: '16px',
    top: '20px',
    transform: 'none',
  });
  expect(mainWindowPluginPositionStyle({ mode: 'anchor', anchor: 'center' })).toMatchObject({
    left: '50%',
    top: '50%',
    transform: 'translate(-50%, -50%)',
  });
  expect(mainWindowPluginPositionStyle({ mode: 'absolute', x: 420, y: 96 })).toMatchObject({
    left: '420px',
    top: '96px',
  });
});
