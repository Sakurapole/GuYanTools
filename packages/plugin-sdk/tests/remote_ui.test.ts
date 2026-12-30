import { describe, it, expect } from 'vitest';
import {
  applyRemoteFrame,
  validateRemoteInput,
  validateRemoteCss,
  isRemoteAsset,
  type RemoteNode,
  type RemoteOperation,
  type RemoteInput,
} from '../src/remote_ui';
import { createPluginMock } from '../src/testing';
const root: RemoteNode = {
  tag: 'div',
  id: 1,
  children: [
    { id: 2, tag: 'button', events: { click: 12 }, text: 'start' },
    { id: 3, tag: 'span' },
  ],
};
const start = { sessionId: 'one', revision: 1, type: 'snapshot' as const, root };
const base = applyRemoteFrame(undefined, start);
const update = (operations: RemoteOperation[]) =>
  applyRemoteFrame(base, {
    type: 'patch',
    sessionId: 'one',
    revision: 2,
    baseRevision: 1,
    operations,
  });
const click: RemoteInput = {
  sessionId: 'one',
  nodeId: 2,
  type: 'event',
  bindingId: 12,
  name: 'click',
  sequence: 1,
};
describe('Remote UI contract', () => {
  it('updates a complete revision without mutating the previous frame', () => {
    const next = update([
      { op: 'setText', nodeId: 2, value: 'pause' },
      { op: 'setProperty', nodeId: 2, name: 'class', value: 'active' },
      { op: 'move', nodeId: 2, parentId: 3, index: 0 },
      { op: 'insert', node: { id: 4, tag: 'span' }, index: 1, parentId: 1 },
      { op: 'remove', nodeId: 4 },
    ]);
    expect(next.root.children![0].children![0]).toMatchObject({
      id: 2,
      text: 'pause',
      props: { class: 'active' },
    });
    expect(base.root).toEqual(root);
    validateRemoteInput(click, next);
  });
  it('discards whole invalid batches including cycles and stale revisions', () => {
    expect(() =>
      update([
        { op: 'remove', nodeId: 2 },
        { op: 'setText', nodeId: 2, value: 'invalid' },
      ])
    ).toThrow();
    expect(() => update([{ op: 'move', nodeId: 3, parentId: 3, index: 0 }])).toThrow();
    expect(() =>
      update([{ op: 'insert', parentId: 1, index: 2, node: { id: 2, tag: 'span' } }])
    ).toThrow();
    expect(() => applyRemoteFrame(base, start)).toThrow();
    expect(() =>
      applyRemoteFrame(base, {
        type: 'patch',
        sessionId: 'one',
        revision: 3,
        baseRevision: 2,
        operations: [],
      })
    ).toThrow();
    expect(base.root).toEqual(root);
  });
  it('only forwards live binding ids and minimal fields', () => {
    const next = update([{ op: 'bind', nodeId: 2, name: 'click', bindingId: null }]);
    expect(() => validateRemoteInput(click, next)).toThrow();
    expect(() => validateRemoteInput({ ...click, commandId: 'test' }, base)).toThrow();
    expect(() => validateRemoteInput({ ...click, bindingId: 21 }, base)).toThrow();
    expect(() => validateRemoteInput({ ...click, value: Number.NaN }, base)).toThrow();
  });
  it('forwards contextual pointer coordinates only to the active menu binding', () => {
    const next = update([{ op: 'bind', nodeId: 2, name: 'contextmenu', bindingId: 21 }]);
    const menu = { ...click, name: 'contextmenu', bindingId: 21 };
    const detail = { clientX: 10.5, clientY: 80 };
    expect(() => validateRemoteInput({ ...menu, detail }, next)).not.toThrow();
    expect(() => validateRemoteInput({ ...menu, detail }, base)).toThrow('inactive binding');
    expect(() => validateRemoteInput(menu, next)).toThrow();
    expect(() =>
      validateRemoteInput({ ...menu, detail: { ...detail, clientX: Infinity } }, next)
    ).toThrow('context menu position');
    expect(() =>
      validateRemoteInput({ ...menu, detail: { ...detail, target: 'raw mouse target' } }, next)
    ).toThrow('unexpected field');
  });
  it('accepts named platform slots and scalar option trees', () => {
    const tree = applyRemoteFrame(undefined, {
      ...start,
      root: {
        id: 1,
        tag: 'main',
        props: { 'data-ui-components': 'guyantools' },
        children: [
          { id: 2, tag: 'gt-tabs', children: [{ id: 3, tag: 'option', text: 'All' }] },
          {
            id: 4,
            tag: 'gt-input',
            props: { type: 'number' },
            children: [{ id: 5, tag: 'span', props: { slot: 'prefix' } }],
          },
          { id: 6, tag: 'gt-scrollbar', props: { 'smooth-wheel': 'true', x: 'false' } },
          { id: 7, tag: 'gt-textarea', props: { rows: 4 } },
        ],
      },
    });
    expect(tree.root.children).toHaveLength(4);
    expect(() =>
      applyRemoteFrame(undefined, {
        ...start,
        root: { id: 1, tag: 'gt-input', props: { type: 'file' } },
      })
    ).toThrow('input type');
    expect(() =>
      applyRemoteFrame(undefined, {
        ...start,
        root: { id: 1, tag: 'span', props: { slot: 'option-0' } },
      })
    ).toThrow('slot');
  });
  it.each(['script', 'iframe', 'object', 'foreignObject', 'style', 'webview', 'gt-unregistered'])(
    'rejects %s',
    (tag) => {
      expect(() => applyRemoteFrame(undefined, { ...start, root: { id: 3, tag } })).toThrow();
    }
  );
  it.each([
    '@import "style.css"',
    'body {background:url(icon)}',
    'a{background:image-set("thumbnail" 1x)}',
    'div:host{all:initial}',
    'a{position: fixed}',
  ])('does not accept %s', (css) => expect(() => validateRemoteCss(css)).toThrow());
  it('allows local raster assets only', () => {
    expect(isRemoteAsset('asset:dist/assets/photo-2.webp')).toBe(true);
    for (const src of [
      'https://example.org/photo.png',
      'asset:dist/../photo.png',
      'asset:dist/file.svg',
      'asset:private/photo.png',
    ])
      expect(isRemoteAsset(src)).toBe(false);
  });
  it('bounds text, depth and overall nodes', () => {
    let node: RemoteNode = { tag: 'p', id: 100 };
    for (let i = 0; i < 32; i++) node = { tag: 'div', id: i + 1, children: [node] };
    expect(() => applyRemoteFrame(undefined, { ...start, root: node })).toThrow();
    expect(() =>
      applyRemoteFrame(undefined, {
        ...start,
        root: {
          id: 1,
          tag: 'p',
          children: Array.from({ length: 1024 }, (_, i) => ({ tag: 'div', id: i + 2 })),
        },
      })
    ).toThrow();
    expect(() => update([{ op: 'setText', nodeId: 2, value: 'a'.repeat(8193) }])).toThrow();
  });
  it('exercises the actual frame reducer and revocation in the offline SDK', async () => {
    const mock = createPluginMock({ pluginId: 'demo', permissions: ['ui.contribute'] });
    const delivered: string[] = [];
    const off = mock.api.remoteUI.onMessage((message) => delivered.push(message.type));
    mock.dispatchRemote({
      type: 'mount',
      version: 1,
      pluginId: 'demo',
      sessionId: 'one',
      widgetId: 'counter',
      instanceId: 'a',
      visible: true,
      interactive: true,
      theme: 'light',
      locale: 'en',
      width: 300,
      height: 150,
      colSpan: 4,
      rowSpan: 2,
    });
    await mock.api.remoteUI.send(start);
    mock.dispatchRemote(click);
    expect(mock.remoteTree('one')).toEqual(base);
    mock.setPermission('ui.contribute', false);
    expect(mock.remoteTree('one')).toBeUndefined();
    expect(delivered).toEqual(['mount', 'ack', 'event', 'dispose']);
    await expect(mock.api.remoteUI.send(start)).rejects.toThrow();
    off();
    mock.dispose();
  });
});
