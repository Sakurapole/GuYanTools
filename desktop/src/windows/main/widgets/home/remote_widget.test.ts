import { remoteWidgetSession } from './remote_widget_session';
// @vitest-environment jsdom
import { mount, flushPromises } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  RemoteHostApi,
  RemoteFrame,
  RemoteNode,
  RemoteInput,
  RemoteOperation,
} from '@guyantools/plugin-sdk';
import { useContextMenu } from '../../composables/useContextMenu';
import { applyRemoteFrame, validateRemoteInput } from '@guyantools/plugin-sdk';
import { remoteWidgetDom } from './remote_widget_dom';
import PluginWidget from './renderers/PluginWidget.vue';
import { providePluginWidgets, type HomePluginWidget } from './plugin_widgets';
import { provideWidgetGrid } from './plugin_widget_viewport';
import { remoteWidgetAssetMetrics, remoteWidgetAssets } from './remote_widget_assets';
import type { GridItem } from '../../types/grid';

const snapshot = (revision = 1): Extract<RemoteFrame, { type: 'snapshot' }> => ({
  sessionId: 'session',
  revision,
  type: 'snapshot',
  css: '@container (min-width:32px) { main { display:grid } }',
  root: {
    id: 0,
    tag: 'main',
    children: [
      { id: 1, tag: 'h1', children: [{ id: 2, tag: '#text', text: 'Ready' }] },
      { id: 3, tag: 'time', text: '0:00' },
      {
        id: 4,
        tag: 'input',
        props: {
          type: 'range',
          value: 0,
          max: 100,
          step: 0.1,
          progressRate: 1,
          style: '--fill:0%',
        },
        events: { input: 11, change: 12, keydown: 13 },
      },
      {
        id: 5,
        tag: 'gt-button',
        events: { click: 15 },
        children: [
          { id: 6, tag: 'svg', children: [{ id: 7, tag: 'path', props: { d: 'M0 1L3 4' } }] },
        ],
      },
      {
        id: 8,
        tag: 'input',
        props: { disabled: true, value: '' },
        events: { input: 18, focus: 19, blur: 20 },
      },
      { id: 9, tag: '#comment', text: 'end' },
    ],
  },
});
const patch = (revision: number, ...operations: RemoteOperation[]): RemoteFrame => ({
  type: 'patch',
  sessionId: 'session',
  revision,
  baseRevision: revision - 1,
  operations,
});

it('forwards a row context menu and leaves unbound context clicks to the shell', () => {
  const surface = document.createElement('div');
  document.body.append(surface);
  const root = surface.attachShadow({ mode: 'open' });
  const dispatch = vi.fn();
  const dom = remoteWidgetDom(root, transport().api, 'session', dispatch);
  const bubble = vi.fn();
  surface.addEventListener('contextmenu', bubble);
  try {
    dom.render(applyRemoteFrame(undefined, {
      ...snapshot(),
      root: {
        id: 1,
        tag: 'main',
        children: [
          {
            id: 2,
            tag: 'article',
            events: { contextmenu: 6 },
            children: [{ id: 3, tag: 'span', text: 'Download' }],
          },
        ],
      },
    }));
    dom.state(true, true);
    const contextMenu = () => new MouseEvent('contextmenu', {
      bubbles: true, composed: true, cancelable: true, clientX: 30, clientY: 40,
    });
    expect(root.querySelector('span')!.dispatchEvent(contextMenu())).toBe(false);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      name: 'contextmenu',
      nodeId: 2,
      bindingId: 6,
      detail: { clientX: 30, clientY: 40 },
    });
    expect(bubble).not.toHaveBeenCalled();
    expect(root.querySelector('main')!.dispatchEvent(contextMenu())).toBe(true);
    expect(bubble).toHaveBeenCalledOnce();
  } finally {
    dom.dispose();
    surface.remove();
  }
});

it('places an opt-in remote icon control in the card header and forwards its event', () => {
  const surface = document.createElement('div');
  const header = document.createElement('span');
  document.body.append(surface, header);
  const root = surface.attachShadow({ mode: 'open' });
  const actions = header.attachShadow({ mode: 'open' });
  const dispatch = vi.fn();
  const dom = remoteWidgetDom(root, transport().api, 'session', dispatch, actions);
  const tree = applyRemoteFrame(undefined, {
    ...snapshot(),
    root: {
      id: 10,
      tag: 'div',
      props: { style: 'display:contents' },
      children: [
        {
          id: 11,
          tag: 'section',
          children: [
            {
              id: 12,
              tag: 'gt-icon-button',
              props: { 'data-widget-header-action': 'true', 'aria-label': '同步' },
              events: { click: 7 },
            },
            { id: 13, tag: 'p', text: '文章列表' },
          ],
        },
      ],
    },
  });
  try {
    dom.state(true, true);
    dom.render(tree);
    const control = actions.querySelector<HTMLElement>('gt-icon-button')!;
    expect(control).not.toBeNull();
    expect(root.querySelector('gt-icon-button')).toBeNull();
    expect(header.hidden).toBe(false);
    control.click();
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'click', bindingId: 7, nodeId: 12 })
    );
    dom.state(true, false);
    expect(header.inert).toBe(true);
    control.click();
    expect(dispatch).toHaveBeenCalledTimes(1);
    dom.clear();
    expect(actions.childElementCount).toBe(0);
    expect(header.hidden).toBe(true);
  } finally {
    dom.dispose();
    surface.remove();
    header.remove();
  }
});

it('renders opt-in platform controls and forwards their values without replacing legacy controls', () => {
  const surface = document.createElement('div');
  document.body.append(surface);
  const root = surface.attachShadow({ mode: 'open' });
  const remote = transport();
  const dispatch = vi.fn();
  const dom = remoteWidgetDom(root, remote.api, 'session', dispatch);
  const tree = applyRemoteFrame(undefined, {
    ...snapshot(),
    root: {
      id: 1,
      tag: 'main',
      children: [
        { id: 2, tag: 'gt-button', text: 'Legacy' },
        {
          id: 3,
          tag: 'section',
          props: { 'data-ui-components': 'guyantools' },
          children: [
            {
              id: 4,
              tag: 'gt-select',
              props: { value: 'a' },
              events: { change: 8 },
              children: [
                { id: 5, tag: 'option', props: { value: 'a' }, text: 'First' },
                { id: 6, tag: 'option', props: { value: 'b', disabled: true }, text: 'Second' },
              ],
            },
            { id: 7, tag: 'gt-input', props: { value: '' }, events: { input: 9 } },
            { id: 8, tag: 'gt-button', text: 'Platform' },
          ],
        },
      ],
    },
  });
  dom.state(true, true);
  dom.render(tree);
  const select = root.querySelector('gt-select')!;
  const input = root.querySelector('gt-input')!;
  expect(root.querySelector('button')?.textContent).toBe('Legacy');
  expect(root.querySelector('gt-button')).not.toBeNull();
  expect(select.options).toEqual([
    { value: 'a', label: 'First', disabled: false },
    { value: 'b', label: 'Second', disabled: true },
  ]);
  expect(select.children).toHaveLength(0);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new CustomEvent('gt-input', { bubbles: true, detail: { value: 'RSS' } }));
  select.dispatchEvent(new CustomEvent('gt-change', { bubbles: true, detail: { value: 'a' } }));
  expect(dispatch.mock.calls.map(([event]) => [event.name, event.value])).toEqual([
    ['input', 'RSS'],
    ['change', 'a'],
  ]);
  const closeOptions = vi.spyOn(select, 'closeOptions').mockResolvedValue();
  dom.state(true, false);
  expect(closeOptions).toHaveBeenCalledOnce();
  select.dispatchEvent(new CustomEvent('gt-change', { bubbles: true, detail: { value: 'b' } }));
  expect(dispatch).toHaveBeenCalledTimes(2);
  dom.dispose();
});
function transport() {
  let receive: (frame: RemoteFrame) => void;
  const unsubscribe = vi.fn();
  const sent: RemoteInput[] = [];
  const api = {
    onRemoteWidgetFrame: vi.fn((listener: (frame: RemoteFrame) => void) => {
      receive = listener;
      return unsubscribe;
    }),
    mountRemoteWidget: vi.fn(async () => {
      receive({ ...snapshot(), sessionId: 'other' });
      receive(snapshot());
      return 'session';
    }),
    sendRemoteWidget: vi.fn(async (message: RemoteInput) => {
      validateRemoteInput(message);
      sent.push(message);
    }),
    readRemoteWidgetAsset: vi.fn(async () => ({ mime: 'image/png', bytes: new Uint8Array([1]) })),
  } satisfies RemoteHostApi;
  return {
    api,
    unsubscribe,
    sent,
    receive: (frame: RemoteFrame) => receive(frame),
    events: () => sent.filter((message) => message.type === 'event'),
  };
}
let unmount: (() => void) | undefined;
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  useContextMenu().close();
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function setup(interactive = true, host = transport()) {
  const menu = useContextMenu();
  const drag = ref(!interactive);
  const contextmenu = vi.fn((event: MouseEvent) =>
    menu.open(event.clientX, event.clientY, [{ id: 'edit', label: 'Edit' }])
  );
  let contributionsChanged: () => void;
  let granted = true;
  let intersect: (show: boolean) => void;
  let resize: (width: number, height: number) => void;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (entries: Partial<IntersectionObserverEntry>[]) => void) {
        intersect = (show) => cb([{ isIntersecting: show }]);
      }
      observe() {
        intersect(true);
      }
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: (entries: Partial<ResizeObserverEntry>[]) => void) {
        resize = (width, height) => cb([{ contentRect: new DOMRect(0, 0, width, height) }]);
      }
      observe() {
        resize(320, 160);
      }
      disconnect() {}
    }
  );
  vi.stubGlobal('pluginHostApi', {
    ...host.api,
    listContributions: async () => ({
      menus: [] as const,
      widgets: !granted
        ? []
        : [
            {
              pluginId: 'demo',
              pluginName: 'Demo',
              contribution: {
                id: 'example',
                title: 'Card',
                target: 'home',
                remoteUiVersion: 1,
                render: 'remote',
                entry: 'dist/card.js',
              },
            } satisfies HomePluginWidget,
          ],
    }),
    onContributionsChanged: (refresh: () => void) => {
      contributionsChanged = refresh;
      return vi.fn();
    },
  });
  const item: GridItem = {
    sourceType: 'plugin',
    color: '',
    col: 1,
    row: 1,
    preferredCol: 1,
    preferredRow: 1,
    priority: 1,
    hidden: false,
    isDragging: false,
    id: 'instance',
    label: 'Card',
    colSpan: 3,
    rowSpan: 2,
    widgetType: 'plugin',
    widgetConfig: { pluginId: 'demo', widgetId: 'example' },
  };
  const wrapper = mount(
    defineComponent({
      setup() {
        providePluginWidgets();
        provideWidgetGrid({ active: () => !menu.visible.value, viewport: () => null });
        return () =>
          h('div', { onContextmenu: contextmenu }, [
            h(PluginWidget, { item, interactive: !drag.value }),
          ]);
      },
    }),
    {
      attachTo: document.body,
      global: {
        stubs: { UiButton: { template: '<button><slot /></button>' }, UiIconButton: true },
      },
    }
  );
  unmount = () => wrapper.unmount();
  await flushPromises();
  await vi.advanceTimersByTimeAsync(48);
  const el = wrapper.get('.remote-plugin-widget').element as HTMLElement;
  return {
    ...host,
    root: el.shadowRoot!,
    setGranted: async (value: boolean) => {
      granted = value;
      contributionsChanged();
      await flushPromises();
      await vi.advanceTimersByTimeAsync(40);
    },
    el,
    menu,
    drag,
    contextmenu,
    intersect: intersect!,
    resize: resize!,
  };
}

it('buffers early frames and keeps controls and local time live through a menu and drag', async () => {
  const { api, el, root, menu, drag, contextmenu, events, sent, resize, unsubscribe } =
    await setup();
  expect(api.mountRemoteWidget).toHaveBeenCalledWith({
    pluginId: 'demo',
    widgetId: 'example',
    instanceId: 'instance',
    width: 320,
    height: 160,
    colSpan: 3,
    rowSpan: 2,
  });
  expect(root.mode).toBe('open');
  const main = root.querySelector('main')!;
  const range = root.querySelector('input')!;
  const path = root.querySelector('path')!;
  expect(path.namespaceURI).toBe('http://www.w3.org/2000/svg');
  range.focus();
  range.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true }));
  expect(contextmenu).toHaveBeenCalledOnce();
  expect(menu.visible.value).toBe(true);
  await nextTick();
  range.blur();
  path.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
  expect(events()).toHaveLength(0);
  expect(sent.at(-1)).toMatchObject({ type: 'visibility', visible: true, interactive: false });
  await vi.advanceTimersByTimeAsync(1200);
  expect(range.valueAsNumber).toBeGreaterThan(1);
  expect(root.querySelector('time')!.textContent).toBe('0:01');
  expect(range.style.getPropertyValue('--fill')).not.toBe('0%');
  menu.close();
  await nextTick();
  expect(root.activeElement).toBe(range);
  path.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
  expect(events()).toEqual([
    { type: 'event', sessionId: 'session', name: 'click', nodeId: 5, bindingId: 15, sequence: 1 },
  ]);
  drag.value = true;
  el.style.transform = 'translateX(16px)';
  resize(0, 0);
  resize(480, 200);
  resize(460, 200);
  await vi.advanceTimersByTimeAsync(32);
  expect(sent.filter((m) => m.type === 'resize')).toEqual([
    expect.objectContaining({ width: 460, height: 200 }),
  ]);
  expect(root.querySelector('main')).toBe(main);
  expect(range.isConnected).toBe(true);
  expect(api.mountRemoteWidget).toHaveBeenCalledOnce();
  unmount!();
  unmount = undefined;
  expect(sent.at(-1)).toEqual({ type: 'dispose', sessionId: 'session' });
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(root.childNodes).toHaveLength(0);
});

it('coalesces paints, acknowledges in order and rejects stale, unsafe and missing revisions atomically', async () => {
  const { root, receive, sent } = await setup();
  const heading = root.querySelector('h1')!;
  receive(patch(2, { op: 'setText', nodeId: 2, value: 'two' }));
  receive(
    patch(
      3,
      { op: 'setText', nodeId: 2, value: 'three' },
      { op: 'move', nodeId: 1, parentId: 0, index: 2 }
    )
  );
  expect(heading.textContent).toBe('Ready');
  await vi.advanceTimersByTimeAsync(20);
  expect(root.querySelector('h1')).toBe(heading);
  expect(heading.textContent).toBe('three');
  expect(sent.flatMap((m) => (m.type === 'ack' ? [m.revision] : []))).toEqual([1, 2, 3]);
  receive({ ...snapshot(9), sessionId: 'stale' });
  receive(snapshot(1));
  receive(
    patch(
      4,
      { op: 'setText', nodeId: 2, value: 'bad' },
      { op: 'setProperty', nodeId: 1, name: 'onclick', value: 'bad' }
    )
  );
  receive(patch(6));
  await vi.advanceTimersByTimeAsync(32);
  expect(heading.textContent).toBe('three');
  expect(sent.filter((m) => m.type === 'resync')).toEqual([
    { type: 'resync', sessionId: 'session', revision: 3 },
  ]);
  receive(snapshot(7));
  await vi.advanceTimersByTimeAsync(20);
  expect(heading.textContent).toBe('Ready');
  receive(patch(9));
  expect(sent.at(-1)).toMatchObject({ type: 'resync', revision: 7 });
});

it('coalesces range input, preserves the thumb through patches, and delivers one final change', async () => {
  const { root, events, receive, el } = await setup();
  const range = root.querySelector('input')!;
  const grid = vi.fn();
  el.addEventListener('pointerdown', grid);
  const pointer = (type: string) =>
    range.dispatchEvent(
      Object.assign(new MouseEvent(type, { bubbles: true, composed: true }), { pointerId: 9 })
    );
  const slide = (value: string) => {
    range.value = value;
    range.dispatchEvent(new Event('input', { bubbles: true }));
  };
  pointer('pointerdown');
  slide('30');
  slide('40');
  expect(grid).not.toHaveBeenCalled();
  receive(patch(2, { op: 'setProperty', nodeId: 4, name: 'value', value: 30 }));
  await vi.advanceTimersByTimeAsync(120);
  expect(range.value).toBe('40');
  slide('50');
  pointer('pointerup');
  range.dispatchEvent(new Event('change', { bubbles: true }));
  await vi.advanceTimersByTimeAsync(30);
  expect(
    events().map(({ name, value, bindingId, sequence }) => [name, value, bindingId, sequence])
  ).toEqual([
    ['input', 40, 11, 1],
    ['input', 50, 11, 2],
    ['change', 50, 12, 3],
  ]);
  receive(patch(3, { op: 'setProperty', nodeId: 4, name: 'value', value: 40 }));
  await vi.advanceTimersByTimeAsync(20);
  expect(range.value).toBe('50');
  receive(patch(4, { op: 'setProperty', nodeId: 4, name: 'value', value: 50 }));
  await vi.advanceTimersByTimeAsync(20);
  pointer('pointerdown');
  slide('52');
  pointer('pointercancel');
  await vi.advanceTimersByTimeAsync(20);
  expect(events()).toHaveLength(3);
  pointer('pointerdown');
  slide('55');
  pointer('pointerup');
  await vi.advanceTimersByTimeAsync(24);
  expect(events().at(-1)).toMatchObject({ name: 'change', value: 55 });
  range.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  expect(events().at(-1)).toMatchObject({ bindingId: 13, key: 'ArrowLeft' });
});

it('respects initial disabled state, focus and text composition', async () => {
  const { root, receive, events } = await setup();
  const field = root.querySelectorAll('input')[1];
  expect(field.disabled).toBe(true);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  expect(events()).toHaveLength(0);
  receive(patch(2, { op: 'setProperty', nodeId: 8, name: 'disabled', value: false }));
  await vi.advanceTimersByTimeAsync(20);
  field.focus();
  field.dispatchEvent(new Event('compositionstart', { bubbles: true }));
  field.value = '文';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  receive(patch(3, { op: 'setProperty', nodeId: 8, name: 'value', value: 'old' }));
  await vi.advanceTimersByTimeAsync(20);
  expect(field.value).toBe('文');
  field.dispatchEvent(new Event('compositionend', { bubbles: true }));
  field.blur();
  expect(events().map((event) => event.name)).toEqual(['focus', 'input', 'blur']);
  expect(events()[1].value).toBe('文');
});

it('defers previews, suspends offscreen clocks and disposes a late mount', async () => {
  const host = transport();
  const { drag, api, intersect, root, sent } = await setup(false, host);
  expect(api.mountRemoteWidget).not.toHaveBeenCalled();
  drag.value = false;
  await vi.advanceTimersByTimeAsync(300);
  const el = root.querySelector('input')!;
  const value = el.value;
  intersect(false);
  await vi.advanceTimersByTimeAsync(1700);
  expect(el.value).toBe(value);
  expect(sent.at(-1)).toMatchObject({ type: 'visibility', visible: false, interactive: false });
  intersect(true);
  expect(sent.at(-1)).toMatchObject({ type: 'visibility', visible: true, interactive: true });
  expect(api.mountRemoteWidget).toHaveBeenCalledOnce();
  unmount!();
  const late = transport();
  let resolve: (value: string) => void;
  late.api.mountRemoteWidget.mockImplementationOnce(
    () =>
      new Promise<string>((done) => {
        resolve = done;
      })
  );
  await setup(true, late);
  unmount!();
  unmount = undefined;
  resolve!('late');
  await flushPromises();
  expect(late.sent).toEqual([{ type: 'dispose', sessionId: 'late' }]);
  expect(late.unsubscribe).toHaveBeenCalledOnce();
});

it('authorizes assets per session, shares references and discards stale reads', async () => {
  const { api } = transport();
  const createObjectURL = vi.fn(() => 'blob:cover');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array([1, 2]).buffer } });
  const one = remoteWidgetAssets(api, 'first'),
    two = remoteWidgetAssets(api, 'second');
  const img = () => document.createElement('img');
  const a = img(),
    b = img(),
    c = img(),
    d = img();
  const asset = 'asset:dist/assets/cover.png';
  one.set(a, 'https://invalid.invalid/a.png');
  one.set(b, 'asset:dist/../file.png');
  expect(api.readRemoteWidgetAsset).not.toHaveBeenCalled();
  one.set(a, asset);
  one.set(b, asset);
  two.set(c, asset);
  await flushPromises();
  expect(api.readRemoteWidgetAsset.mock.calls).toEqual([
    ['first', asset],
    ['second', asset],
  ]);
  expect(a.src).toBe('blob:cover');
  expect(c.src).toBe(a.src);
  expect(remoteWidgetAssetMetrics()).toEqual({ bytes: 1, entries: 1 });
  expect(createObjectURL).toHaveBeenCalledOnce();
  one.dispose();
  expect(remoteWidgetAssetMetrics()).toEqual({ bytes: 1, entries: 1 });
  expect(revokeObjectURL).not.toHaveBeenCalled();
  two.set(d, 'asset:dist/assets/d.png');
  two.dispose();
  expect(remoteWidgetAssetMetrics()).toEqual({ bytes: 0, entries: 0 });
  await flushPromises();
  expect(d.hasAttribute('src')).toBe(false);
  expect(revokeObjectURL).toHaveBeenCalledOnce();
});

const advance = () => vi.advanceTimersByTimeAsync(32);

it('tears down revoked contributions and ignores the previous generation after re-enabling', async () => {
  const { root, el, api, setGranted, unsubscribe, sent, events, receive } = await setup();
  const first = api.onRemoteWidgetFrame.mock.calls[0][0];
  const oldButton = root.querySelector('button')!;
  const parent = el.closest('.plugin-widget')!;
  await setGranted(false);
  expect(parent.textContent).toContain('插件已停用');
  expect(root.childNodes).toHaveLength(0);
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(sent.at(-1)).toEqual({ type: 'dispose', sessionId: 'session' });
  api.mountRemoteWidget.mockImplementationOnce(async () => {
    receive({ ...snapshot(), sessionId: 'restored' });
    return 'restored';
  });
  await setGranted(true);
  first(snapshot(3));
  oldButton.click();
  receive({ type: 'error', sessionId: 'session', message: 'late' });
  await advance();
  const active = parent.querySelector('.remote-plugin-widget')!.shadowRoot!;
  expect(root.childNodes).toHaveLength(0);
  expect(events()).toHaveLength(0);
  active.querySelector('button')!.click();
  expect(events()).toMatchObject([{ sessionId: 'restored', sequence: 1 }]);
});

it('releases assets, pointer capture and timers on worker failure; retry neither leaks details nor replays input', async () => {
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: () => 'blob:authorized',
      revokeObjectURL,
    })
  );
  // Do not race native WebCrypto completion against a single fake-clock turn.
  vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array([5]).buffer } });
  const { api, root, el, receive, events, unsubscribe } = await setup();
  receive(
    patch(2, {
      op: 'insert',
      parentId: 0,
      index: 0,
      node: { id: 10, tag: 'img', props: { src: 'asset:dist/assets/a.png' } },
    })
  );
  await advance();
  await flushPromises();
  expect(root.querySelector('img')?.src).toBe('blob:authorized');
  const slider = root.querySelector('input')!;
  const release = vi.fn();
  Object.assign(slider, { hasPointerCapture: () => true, releasePointerCapture: release });
  root.querySelector('button')!.click();
  slider.dispatchEvent(
    Object.assign(new MouseEvent('pointerdown', { bubbles: true }), { pointerId: 17 })
  );
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  receive(patch(3, { op: 'setText', nodeId: 2, value: 'uncommitted' }));
  receive({ type: 'error', sessionId: 'session', message: 'private worker detail' });
  await advance();
  expect(release).toHaveBeenCalledWith(17);
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:authorized');
  expect(root.childNodes).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(0);
  const surface = el.parentElement!;
  expect(surface.textContent).not.toContain('private worker detail');
  const retry = () => surface.querySelector('[role=alert] button') as HTMLButtonElement;
  api.mountRemoteWidget.mockRejectedValueOnce(new Error('permission denied'));
  retry().click();
  await advance();
  expect(api.mountRemoteWidget).toHaveBeenCalledTimes(2);
  expect(unsubscribe).toHaveBeenCalledTimes(2);
  expect(root.childNodes).toHaveLength(0);
  api.mountRemoteWidget.mockImplementationOnce(async () => {
    receive({ ...snapshot(), sessionId: 'retry' });
    return 'retry';
  });
  retry().click();
  await advance();
  expect(surface.querySelector('[role=alert]')).toBeNull();
  expect(el.shadowRoot).toBe(root);
  expect(root.querySelector('h1')?.textContent).toBe('Ready');
  expect(events()).toHaveLength(1);
  root.querySelector('button')!.click();
  expect(events().at(-1)).toMatchObject({ name: 'click', sessionId: 'retry', sequence: 1 });
});

it('stops the actual interpolation timer and animation state when hidden, then uses the restored time base', async () => {
  const { root, el, receive, api, sent } = await setup();
  const slider = root.querySelector('input')!;
  const hidden = vi.spyOn(document, 'hidden', 'get');
  const show = (value: boolean) => {
    hidden.mockReturnValue(!value);
    document.dispatchEvent(new Event('visibilitychange'));
  };
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(1200);
  const original = slider.value;
  show(false);
  expect(el.inert).toBe(true);
  expect(el.hasAttribute('data-paused')).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(8000);
  expect(slider.value).toBe(original);
  expect(sent.at(-1)).toMatchObject({ type: 'visibility', visible: false });
  show(true);
  await vi.advanceTimersByTimeAsync(400);
  expect(slider.value).toBe(original);
  receive(snapshot(2));
  await vi.advanceTimersByTimeAsync(160);
  expect(slider.valueAsNumber).toBeGreaterThan(0);
  expect(slider.valueAsNumber).toBeLessThan(0.3);
  expect(el.hasAttribute('data-paused')).toBe(false);
  expect(el.inert).toBe(false);
  expect(api.mountRemoteWidget).toHaveBeenCalledOnce();
  receive(patch(3, { op: 'setProperty', nodeId: 4, name: 'progressRate', value: 0 }));
  await advance();
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps inherited theme expressions and container CSS in the shadow tree and removes inline overrides', async () => {
  const { root, receive, el } = await setup();
  const css =
    '@container (min-width: 200px) { main { color: var(--gt-color-text); background: var(--gt-color-surface); } }';
  const main = root.querySelector('main')!;
  receive({ ...snapshot(2), css });
  receive(
    patch(3, {
      op: 'setProperty',
      nodeId: 0,
      name: 'style',
      value: '--accent:var(--gt-color-primary); padding:4px',
    })
  );
  await advance();
  expect(root.querySelector('main')).toBe(main);
  expect(root.querySelectorAll('style')[1].textContent).toBe(css);
  expect(main.style.getPropertyValue('--accent')).toBe('var(--gt-color-primary)');
  expect(el.style.getPropertyValue('--accent')).toBe('');
  expect(document.head.textContent).not.toContain(css);
  receive(patch(4, { op: 'setProperty', nodeId: 0, name: 'style', value: null }));
  await advance();
  expect(main.hasAttribute('style')).toBe(false);
});

const forbidden: [string, RemoteNode, string?][] = [
  ['script', { id: 0, tag: 'script', text: 'bad' }],
  ['unregistered custom element', { id: 0, tag: 'gt-not-registered' }],
  ['inline handler', { id: 0, tag: 'button', props: { onclick: 'bad' } }],
  ['raw HTML', { id: 0, tag: 'div', props: { innerHTML: '<b>bad</b>' } }],
  ['file input', { id: 0, tag: 'input', props: { type: 'file' } }],
  ['foreign URL', { id: 0, tag: 'img', props: { src: 'https://invalid.invalid/a.png' } }],
  ['inline CSS URL', { id: 0, tag: 'section', props: { style: 'background:url(bad.png)' } }],
  ['host selector', { id: 0, tag: 'main' }, ':host {display:none}'],
  ['external stylesheet', { id: 0, tag: 'main' }, '@import url(bad.css);'],
];
it.each(forbidden)(
  'rejects %s before replacing the last safe DOM or reading assets',
  async (_name, node, css = '') => {
    const { root, receive, sent, api } = await setup();
    const original = root.querySelector('main');
    receive({ ...snapshot(2), root: node, css });
    await advance();
    expect(root.querySelector('main')).toBe(original);
    expect(root.querySelector('h1')?.textContent).toBe('Ready');
    expect(sent.at(-1)).toMatchObject({ type: 'resync', revision: 1 });
    expect(api.readRemoteWidgetAsset).not.toHaveBeenCalled();
  }
);

it('maps accessible controls, updates their DOM state, and distinguishes control hits from draggable background', async () => {
  const { root, el, events, receive } = await setup();
  const grid = vi.fn();
  el.addEventListener('pointerdown', grid);
  const down = (node: Element) =>
    node.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
  receive(
    patch(
      2,
      { op: 'setProperty', nodeId: 4, name: 'aria-label', value: 'Elapsed' },
      { op: 'setProperty', nodeId: 5, name: 'label', value: 'Toggle' },
      { op: 'setProperty', nodeId: 5, name: 'aria-pressed', value: false },
      { op: 'setProperty', nodeId: 5, name: 'aria-disabled', value: true },
      { op: 'setProperty', nodeId: 8, name: 'disabled', value: false },
      { op: 'setProperty', nodeId: 8, name: 'readOnly', value: false },
      {
        op: 'insert',
        parentId: 0,
        index: 0,
        node: {
          id: 10,
          tag: 'gt-switch',
          props: { modelValue: true, label: 'Notify' },
          events: { change: 21 },
        },
      }
    )
  );
  await advance();
  const button = root.querySelector('button')!;
  const path = button.querySelector('path')!;
  const slider = root.querySelector<HTMLInputElement>('input[type=range]')!;
  const toggle = root.querySelector<HTMLInputElement>('[role=switch]')!;
  expect(root.querySelector<HTMLInputElement>('input[readonly]')).toBeNull();
  expect(button.getAttribute('aria-label')).toBe('Toggle');
  expect(button.getAttribute('aria-pressed')).toBe('false');
  expect(slider.getAttribute('aria-label')).toBe('Elapsed');
  expect(toggle.checked).toBe(true);
  expect(toggle.getAttribute('aria-label')).toBe('Notify');
  down(path);
  down(toggle);
  down(slider);
  slider.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
  expect(grid).not.toHaveBeenCalled();
  down(root.querySelector('h1')!);
  expect(grid).toHaveBeenCalledOnce();
  path.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(events()).toHaveLength(0);
  expect(
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', cancelable: true, bubbles: true })
    )
  ).toBe(true);
  toggle.click();
  expect(events()).toMatchObject([{ name: 'change', bindingId: 21, value: false }]);
  receive(
    patch(
      3,
      { op: 'setProperty', nodeId: 5, name: 'aria-disabled', value: false },
      { op: 'setProperty', nodeId: 5, name: 'aria-pressed', value: true },
      { op: 'bind', nodeId: 5, name: 'click', bindingId: 27 }
    )
  );
  await vi.advanceTimersByTimeAsync(1100);
  expect(slider.getAttribute('aria-valuetext')).toBe('0:01');
  expect(button.getAttribute('aria-pressed')).toBe('true');
  path.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(events().at(-1)).toMatchObject({ name: 'click', nodeId: 5, bindingId: 27 });
});

it('separates equal asset paths with different authorized bytes and never reuses a denied image', async () => {
  const src = 'asset:dist/assets/shared.png';
  const { api } = transport();
  const createObjectURL = vi.fn().mockReturnValueOnce('blob:one').mockReturnValueOnce('blob:two');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  vi.stubGlobal('crypto', {
    subtle: { digest: async (_algorithm: string, bytes: Uint8Array) => bytes.buffer },
  });
  api.readRemoteWidgetAsset
    .mockResolvedValueOnce({ mime: 'image/png', bytes: new Uint8Array([1]) })
    .mockResolvedValueOnce({ mime: 'image/png', bytes: new Uint8Array([2]) })
    .mockRejectedValueOnce(new Error('denied'));
  const a = remoteWidgetAssets(api, 'plugin-a-session'),
    b = remoteWidgetAssets(api, 'plugin-b-session'),
    c = remoteWidgetAssets(api, 'denied-session');
  const first = document.createElement('img'),
    second = document.createElement('img'),
    denied = document.createElement('img');
  a.set(first, src);
  b.set(second, src);
  c.set(denied, src);
  await flushPromises();
  expect(api.readRemoteWidgetAsset.mock.calls).toEqual([
    ['plugin-a-session', src],
    ['plugin-b-session', src],
    ['denied-session', src],
  ]);
  expect(first.src).toBe('blob:one');
  expect(second.src).toBe('blob:two');
  expect(denied.hasAttribute('src')).toBe(false);
  a.set(first);
  a.dispose();
  c.dispose();
  expect(revokeObjectURL.mock.calls).toEqual([['blob:one']]);
  expect(second.src).toBe('blob:two');
  b.dispose();
  expect(revokeObjectURL.mock.calls).toEqual([['blob:one'], ['blob:two']]);
});

it('multiplexes concurrent early snapshots through a single listener and closes a silent session', async () => {
  const fixture = transport();
  const status = vi.fn();
  const arr = ['alpha', 'bravo', 'silent'].map((id) => {
    const root = document.body
      .appendChild(document.createElement('div'))
      .attachShadow({ mode: 'open' });
    const session = remoteWidgetSession(root, fixture.api, status);
    fixture.api.mountRemoteWidget.mockImplementationOnce(async () => {
      if (id !== 'silent')
        fixture.receive({ ...snapshot(), sessionId: id, root: { id: 1, tag: 'p', text: id } });
      return id;
    });
    return {
      root,
      session,
      operation: session.mount({
        pluginId: 'example',
        widgetId: 'w',
        instanceId: id,
        colSpan: 2,
        rowSpan: 2,
        width: 180,
        height: 100,
      }),
    };
  });
  await Promise.all(arr.map((a) => a.operation));
  await vi.advanceTimersByTimeAsync(50);
  expect(fixture.api.onRemoteWidgetFrame).toHaveBeenCalledOnce();
  expect(arr[0].root.querySelector('p')?.textContent).toBe('alpha');
  expect(arr[1].root.querySelector('p')?.textContent).toBe('bravo');
  expect(arr[2].session.metrics.received).toBe(0);
  await vi.advanceTimersByTimeAsync(15000);
  expect(status).toHaveBeenLastCalledWith('error');
  expect(fixture.sent.filter((e) => e.type === 'dispose')).toEqual([
    { type: 'dispose', sessionId: 'silent' },
  ]);
  arr[0].session.dispose();
  expect(fixture.unsubscribe).not.toHaveBeenCalled();
  arr[1].session.dispose();
  expect(fixture.unsubscribe).toHaveBeenCalledOnce();
});

it('does not turn a transient grid drag intersection into offscreen grace', async () => {
  const { drag, intersect, sent, root } = await setup();
  const original = root.querySelector('main');
  drag.value = true;
  await nextTick();
  intersect(false);
  await vi.advanceTimersByTimeAsync(31000);
  expect(sent.at(-1)).toMatchObject({ type: 'visibility', visible: true, interactive: false });
  expect(root.querySelector('main')).toBe(original);
  drag.value = false;
  await nextTick();
  expect(sent.at(-1)).toMatchObject({ type: 'visibility', visible: false, interactive: false });
});
