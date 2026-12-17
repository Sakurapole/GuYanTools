// @vitest-environment jsdom
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import type { PluginExtensionItem, PluginExtensionLocation } from '@guyantools/plugin-sdk';
import ExtensionHost from './PluginExtensionHost.vue';
import Tray from '../tray-menu/App.vue';
import Notification from '../notification/App.vue';

const item = (location: PluginExtensionLocation): PluginExtensionItem => ({
  id: 'run',
  title: 'Run',
  pluginId: 'demo',
  pluginName: 'Demo',
  location,
  order: 1,
});
function setup() {
  let changed!: () => void;
  const off = vi.fn();
  const listExtensions = vi.fn(async (location: PluginExtensionLocation) => [item(location)]);
  const executeExtension = vi.fn();
  vi.stubGlobal('pluginHostApi', {
    listExtensions,
    executeExtension,
    onContributionsChanged(listener: () => void) {
      changed = listener;
      return off;
    },
  });
  return { listExtensions, executeExtension, refresh: () => changed(), off };
}
const action = '.plugin-extensions__action';
const trigger = '.plugin-extensions__trigger';
enableAutoUnmount(afterEach);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('extension surfaces', () => {
  it('shows qualified actions, executes by identity and removes them on an empty refresh', async () => {
    const { executeExtension, listExtensions, refresh, off } = setup();
    const wrapper = mount(ExtensionHost, { props: { location: 'toolbar' } });
    await flushPromises();
    expect(wrapper.get(action).attributes('aria-label')).toBe('Demo · Run');
    await wrapper.get(action).trigger('click');
    expect(executeExtension).toHaveBeenCalledWith('demo', 'run', 'toolbar', {});
    listExtensions.mockResolvedValue([]);
    refresh();
    await flushPromises();
    expect(wrapper.find(action).exists()).toBe(false);
    wrapper.unmount();
    expect(off).toHaveBeenCalledOnce();
  });
  it('ignores delayed refresh results after a workspace or context change', async () => {
    const { listExtensions } = setup();
    let release!: (items: PluginExtensionItem[]) => void;
    listExtensions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const wrapper = mount(ExtensionHost, { props: { location: 'file.preview' } });
    listExtensions.mockResolvedValue([]);
    await wrapper.setProps({
      context: { resource: { kind: 'file', origin: 'local', extension: 'zip' } },
    });
    await flushPromises();
    release([item('file.preview')]);
    await flushPromises();
    expect(wrapper.find(action).exists()).toBe(false);
    expect(listExtensions).toHaveBeenLastCalledWith('file.preview', {
      resource: { kind: 'file', origin: 'local', extension: 'zip' },
    });
  });
  it('suppresses repeated clicks and displays a generic failure', async () => {
    const { executeExtension } = setup();
    let reject!: (error: Error) => void;
    executeExtension.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        })
    );
    const wrapper = mount(ExtensionHost, { props: { location: 'settings' } });
    await flushPromises();
    await wrapper.get(action).trigger('click');
    await wrapper.get(action).trigger('click');
    expect(executeExtension).toHaveBeenCalledOnce();
    reject(Error('private'));
    await flushPromises();
    expect(wrapper.text()).toContain('操作失败');
    expect(wrapper.text()).not.toContain('private');
  });
  it('keeps tray actions separate from show and quit, restores focus and closes on success', async () => {
    const { executeExtension } = setup();
    const close = vi.spyOn(window, 'close').mockImplementation(() => {});
    const tray = mount(Tray, { attachTo: document.body });
    await flushPromises();
    await tray.get(trigger).trigger('click');
    await nextTick();
    const back = document.querySelector<HTMLButtonElement>('.plugin-extensions__back')!;
    expect(document.activeElement).toBe(back);
    back.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(document.activeElement).toBe(tray.get(trigger).element);
    await tray.get(trigger).trigger('click');
    document.querySelector<HTMLButtonElement>(action)!.click();
    await flushPromises();
    expect(executeExtension).toHaveBeenCalledWith('demo', 'run', 'tray', {});
    expect(close).toHaveBeenCalledOnce();
  });
  it('does not forward private notification content or activate its normal click route', async () => {
    vi.useFakeTimers();
    const { executeExtension, listExtensions } = setup();
    const send = vi.fn();
    const handlers = new Map<string, (payload: unknown) => void>();
    vi.stubGlobal('ipcRenderer', {
      send,
      on: (name: string, listener: (payload: unknown) => void) => {
        handlers.set(name, listener);
        return () => handlers.delete(name);
      },
    });
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => fn(1));
    const toast = mount(Notification, { attachTo: document.body });
    handlers.get('notification:data')!({
      type: 'text',
      message: 'private',
      clickRoute: '/secret',
      duration: 500,
    });
    await flushPromises();
    await toast.get(trigger).trigger('click');
    window.dispatchEvent(new Event('resize'));
    await vi.advanceTimersByTimeAsync(900);
    expect(send).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>(action)!.click();
    await flushPromises();
    expect(listExtensions).toHaveBeenCalledWith('notification', {});
    expect(executeExtension).toHaveBeenCalledExactlyOnceWith('demo', 'run', 'notification', {});
    expect(send).not.toHaveBeenCalledWith('notification:activate', '/secret');
    await vi.advanceTimersByTimeAsync(320);
    expect(send).toHaveBeenCalledExactlyOnceWith('notification:close');
  });

  it('distinguishes equal action titles and dispatches to the selected owner', async () => {
    const { listExtensions, executeExtension } = setup();
    listExtensions.mockResolvedValue([
      item('sidebar.left'),
      { ...item('sidebar.left'), pluginId: 'second', pluginName: 'Another' },
    ]);
    const wrapper = mount(ExtensionHost, { props: { location: 'sidebar.left' } });
    await flushPromises();
    const buttons = wrapper.findAll(action);
    expect(buttons.map((button) => button.text())).toEqual(['Demo · Run', 'Another · Run']);
    await buttons[1].trigger('click');
    expect(executeExtension).toHaveBeenCalledWith('second', 'run', 'sidebar.left', {});
  });

  it('drops listeners while cached and ignores stale replies after reactivation', async () => {
    const { listExtensions, off } = setup();
    const visible = ref(true);
    let release!: (items: PluginExtensionItem[]) => void;
    listExtensions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(KeepAlive, null, {
            default: () =>
              visible.value ? h(ExtensionHost, { location: 'knowledge.toolbar' }) : null,
          }),
      })
    );
    await nextTick();
    visible.value = false;
    await nextTick();
    expect(off).toHaveBeenCalledOnce();
    visible.value = true;
    await flushPromises();
    expect(listExtensions).toHaveBeenCalledTimes(2);
    release([]);
    await flushPromises();
    expect(wrapper.find(action).exists()).toBe(true);
  });
});
