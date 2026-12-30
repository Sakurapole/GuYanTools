// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { defineComponent, h, KeepAlive, ref } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { provideWidgetGrid, provideWidgetOverlay, clippedBounds } from './plugin_widget_viewport';
import CustomPluginWidget from './renderers/CustomPluginWidget.vue';
import type { GridItem } from '../../types/grid';

const item = { id: 'first', colSpan: 3, rowSpan: 2 } as GridItem;
const identity = { pluginId: 'demo', widgetId: 'player', instanceId: 'first' };
function setup(interactive = true, floatingControl?: HTMLElement) {
  let intersection!: (entries: Partial<IntersectionObserverEntry>[]) => void;
  let resized!: () => void;
  let overlay!: (state: unknown) => void;
  const disconnect = vi.fn();
  const off = vi.fn();
  const api = {
    mountWidget: vi.fn(async () => {}),
    unmountWidget: vi.fn(async () => {}),
    updateWidgetBounds: vi.fn(async () => {}),
    widgetVisibility: vi.fn(async () => {}),
  };
  vi.stubGlobal('pluginHostApi', api);
  vi.stubGlobal('hostOverlayApi', {
    onState: (fn: typeof overlay) => {
      overlay = fn;
      return off;
    },
  });
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(fn: typeof intersection) {
        intersection = fn;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(fn: typeof resized) {
        resized = fn;
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  const grid = ref(true),
    present = ref(true),
    enabled = ref(interactive);
  const viewport = document.createElement('div');
  viewport.getBoundingClientRect = () => new DOMRect(10, 20, 200, 120);
  document.body.append(viewport);
  const wrapper = mount(
    defineComponent({
      setup() {
        provideWidgetOverlay();
        provideWidgetGrid({
          active: () => grid.value,
          viewport: () => viewport,
          floatingControl: () => floatingControl ?? null,
        });
        return () =>
          h(KeepAlive, () =>
            present.value
              ? h(CustomPluginWidget, {
                  item,
                  interactive: enabled.value,
                  pluginId: 'demo',
                  widgetId: 'player',
                })
              : null
          );
      },
    }),
    { attachTo: viewport }
  );
  const node = wrapper.get('.custom-plugin-widget').element;
  let rect = new DOMRect(4, 31.4, 220, 130);
  node.getBoundingClientRect = () => rect;
  return {
    api,
    wrapper,
    off,
    disconnect,
    grid,
    present,
    enabled,
    viewport,
    overlay: (state: unknown) => overlay(state),
    intersect: (yes = true) => intersection([{ isIntersecting: yes, intersectionRect: rect }]),
    resize: (next: DOMRect) => {
      rect = next;
      resized();
    },
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('isolated home widget surface', () => {
  it('keeps the largest visible native area beside the floating category button and restores its full area when moved away', async () => {
    const trigger = document.createElement('button');
    trigger.getBoundingClientRect = () => new DOMRect(16, 88, 48, 48);
    const { api, wrapper, intersect, resize } = setup(true, trigger);
    await flushPromises();
    intersect();
    await flushPromises();
    expect(api.mountWidget).toHaveBeenCalledWith(
      expect.objectContaining({
        clipBounds: { x: 64, y: 32, width: 146, height: 108 },
      })
    );
    resize(new DOMRect(65, 32, 90, 70));
    await flushPromises();
    expect(api.updateWidgetBounds).toHaveBeenCalledWith(
      expect.objectContaining({
        bounds: { x: 65, y: 32, width: 90, height: 70 },
      })
    );
    expect(api.updateWidgetBounds.mock.calls.at(-1)?.at(0)).not.toHaveProperty('clipBounds');
    wrapper.unmount();
    await flushPromises();
  });

  it('keeps widget input enabled during Home opacity changes, but not while the wall is being transformed', async () => {
    const { api, wrapper, intersect, viewport } = setup();
    viewport.classList.add('comp-area');
    const keyframes = vi.fn<() => Keyframe[]>(() => [{ opacity: 0.45 }, { opacity: 1 }]);
    Object.defineProperty(viewport, 'getAnimations', {
      value: () => [{ playState: 'running', effect: { getKeyframes: keyframes } }],
    });
    await flushPromises();
    intersect();
    await flushPromises();
    expect(api.mountWidget).toHaveBeenCalledOnce();
    keyframes.mockReturnValue([{ transform: 'translate(60px,20px)' }]);
    viewport.dispatchEvent(new Event('scroll'));
    await flushPromises();
    expect(api.unmountWidget).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('clips to the grid and viewport, avoids redundant updates and releases on occlusion', async () => {
    const { api, wrapper, resize, intersect, overlay, off, disconnect, viewport } = setup();
    await flushPromises();
    expect(api.mountWidget).not.toHaveBeenCalled();
    intersect();
    await flushPromises();
    expect(api.mountWidget).toHaveBeenCalledExactlyOnceWith({
      ...identity,
      colSpan: 3,
      rowSpan: 2,
      bounds: { x: 4, y: 31.4, width: 220, height: 130 },
      clipBounds: { x: 10, y: 32, width: 200, height: 108 },
    });
    expect(api.widgetVisibility).toHaveBeenCalledWith('demo', 'player', 'first', true);
    viewport.dispatchEvent(new Event('scroll'));
    await flushPromises();
    expect(api.updateWidgetBounds).not.toHaveBeenCalled();
    resize(new DOMRect(30, 40, 100, 60));
    await flushPromises();
    expect(api.updateWidgetBounds).toHaveBeenCalledWith(
      expect.objectContaining({ bounds: { x: 30, y: 40, width: 100, height: 60 } })
    );
    overlay({ kind: 'task-switcher' });
    await flushPromises();
    expect(api.unmountWidget).toHaveBeenCalledWith('first');
    expect(api.widgetVisibility).toHaveBeenLastCalledWith('demo', 'player', 'first', false);
    overlay(null);
    await flushPromises();
    intersect();
    await flushPromises();
    expect(api.mountWidget).toHaveBeenCalledTimes(2);
    intersect(false);
    await flushPromises();
    expect(api.unmountWidget).toHaveBeenCalledTimes(2);
    wrapper.unmount();
    await flushPromises();
    expect(disconnect).toHaveBeenCalledTimes(4);
    expect(off).toHaveBeenCalledOnce();
    expect(clippedBounds(new DOMRect(-120, -3, 110, 40), [])).toBeUndefined();
  });
  it('maintains the original dimensions during scroll and keeps overlays active across slot changes', async () => {
    const { api, wrapper, intersect, resize, grid, overlay } = setup();
    await flushPromises();
    intersect();
    await flushPromises();
    resize(new DOMRect(4, -20, 220, 130));
    await flushPromises();
    expect(api.updateWidgetBounds).toHaveBeenLastCalledWith({
      ...identity,
      colSpan: 3,
      rowSpan: 2,
      bounds: { x: 4, y: -20, width: 220, height: 130 },
      clipBounds: { x: 10, y: 20, width: 200, height: 90 },
    });
    overlay({ kind: 'plugin-app-menu' });
    await flushPromises();
    grid.value = false;
    await flushPromises();
    grid.value = true;
    await flushPromises();
    intersect();
    await flushPromises();
    expect(api.mountWidget).toHaveBeenCalledTimes(1);
    overlay(null);
    await flushPromises();
    intersect();
    await flushPromises();
    expect(api.mountWidget).toHaveBeenCalledTimes(2);
    wrapper.unmount();
    await flushPromises();
  });
  it('never mounts a preview, hides for dragging, category changes and KeepAlive', async () => {
    const { api, wrapper, enabled, intersect, grid, present } = setup(false);
    await flushPromises();
    expect(api.mountWidget).not.toHaveBeenCalled();
    enabled.value = true;
    await flushPromises();
    intersect();
    await flushPromises();
    for (const flag of [grid, enabled, present]) {
      flag.value = false;
      await flushPromises();
      expect(api.unmountWidget).toHaveBeenCalledTimes(api.mountWidget.mock.calls.length);
      flag.value = true;
      await flushPromises();
      intersect();
      await flushPromises();
    }
    expect(api.mountWidget).toHaveBeenCalledTimes(4);
    wrapper.unmount();
    await flushPromises();
    expect(api.unmountWidget).toHaveBeenCalledTimes(4);
  });
  it('cleans up an in-flight mount without announcing stale visibility', async () => {
    const { api, wrapper, intersect } = setup();
    const pending = Promise.withResolvers<void>();
    api.mountWidget.mockReturnValueOnce(pending.promise);
    await flushPromises();
    intersect();
    await flushPromises();
    wrapper.unmount();
    pending.resolve();
    await flushPromises();
    expect(api.unmountWidget).toHaveBeenCalledExactlyOnceWith('first');
    expect(api.widgetVisibility).not.toHaveBeenCalledWith('demo', 'player', 'first', true);
  });
  it('keeps a legacy card as a migration notice without ever requesting a dedicated view', async () => {
    const { api, wrapper, intersect } = setup();
    Object.assign(api, { getHostSummary: async () => ({ sharedRuntimeOnly: true }) });
    await flushPromises();
    intersect();
    await flushPromises();
    expect(wrapper.text()).toContain('升级插件');
    expect(api.mountWidget).not.toHaveBeenCalled();
    expect(api.widgetVisibility).not.toHaveBeenCalled();
    wrapper.unmount();
  });
  it('allows explicit retry after a refused mount', async () => {
    const { api, wrapper, intersect } = setup();
    api.mountWidget.mockRejectedValueOnce(new Error('quota'));
    await flushPromises();
    intersect();
    await flushPromises();
    expect(wrapper.text()).toContain('重试');
    await wrapper.get('gt-button').trigger('click');
    await flushPromises();
    expect(api.mountWidget).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('重试');
    wrapper.unmount();
    await flushPromises();
  });
});

it('waits for the old view to unmount before mounting a replacement with the same ID', async () => {
  const first = setup();
  const pending = Promise.withResolvers<void>();
  first.api.mountWidget.mockReturnValueOnce(pending.promise);
  await flushPromises();
  first.intersect();
  await flushPromises();
  first.wrapper.unmount();
  const replacement = setup();
  await flushPromises();
  replacement.intersect();
  await flushPromises();
  expect(replacement.api.mountWidget).not.toHaveBeenCalled();
  pending.resolve();
  await flushPromises();
  expect(first.api.unmountWidget).toHaveBeenCalledBefore(replacement.api.mountWidget);
  expect(replacement.api.mountWidget).toHaveBeenCalledOnce();
  replacement.wrapper.unmount();
  await flushPromises();
});

it('suspends on document hide and recovers after it becomes visible', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const { wrapper, api, intersect } = setup();
  try {
    await flushPromises();
    intersect();
    await flushPromises();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(api.unmountWidget).toHaveBeenCalledOnce();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(api.mountWidget).toHaveBeenCalledTimes(2);
  } finally {
    wrapper.unmount();
    hidden.mockRestore();
    await flushPromises();
  }
});
