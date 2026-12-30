import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyRemoteFrame,
  REMOTE_COMPONENT_TAGS,
  remoteComponentDetail,
  validateRemoteInput,
  type RemoteNode,
  type RemoteOperation,
} from '../src/index';

const sessionId = 'parity';
const tree = (root: RemoteNode) =>
  applyRemoteFrame(undefined, { type: 'snapshot', sessionId, revision: 1, root });

describe('Remote UI component catalog', () => {
  it('covers all Stencil tags in the source tree', () => {
    const sources = readdirSync(new URL('../../ui-core/src/components', import.meta.url), {
      withFileTypes: true,
    });
    expect([...REMOTE_COMPONENT_TAGS].sort()).toEqual(
      sources
        .filter((entry) => entry.isDirectory() && entry.name.startsWith('gt-'))
        .map((entry) => entry.name)
        .sort()
    );
    const root = tree({
      id: 0,
      tag: 'main',
      children: REMOTE_COMPONENT_TAGS.map((tag, index) => ({
        id: index + 1,
        tag,
        ...(tag === 'gt-tree-node-item' && { props: { node: { id: 'one', label: 'One' } } }),
      })),
    }).root;
    expect(root.children).toHaveLength(REMOTE_COMPONENT_TAGS.length);
  });

  it('validates structured props, named slots, and transient operations atomically', () => {
    const current = tree({
      id: 0,
      tag: 'main',
      children: [
        {
          id: 1,
          tag: 'gt-tree',
          props: { nodes: [{ id: 'a', label: 'A', children: [{ id: 'b', label: 'B' }] }] },
        },
        {
          id: 2,
          tag: 'gt-toolbar',
          children: [{ id: 3, tag: 'span', props: { slot: 'trailing' } }],
        },
        { id: 4, tag: 'gt-scrollbar' },
      ],
    });
    const apply = (...operations: RemoteOperation[]) =>
      applyRemoteFrame(current, {
        type: 'patch',
        sessionId,
        baseRevision: 1,
        revision: 2,
        operations,
      });
    expect(
      apply({ op: 'invoke', nodeId: 4, name: 'scrollToPosition', args: { top: 50 } }).root
    ).toEqual(current.root);
    expect(() =>
      apply({ op: 'setProperty', nodeId: 1, name: 'nodes', value: [{ id: 'bad' }] })
    ).toThrow('property nodes');
    expect(() => apply({ op: 'move', nodeId: 3, parentId: 0, index: 0 })).toThrow('slot');
    expect(() =>
      apply({ op: 'invoke', nodeId: 4, name: 'scrollToPosition', args: { target: 'body' } })
    ).toThrow('operation');
    expect(() =>
      apply(
        { op: 'invoke', nodeId: 4, name: 'scrollToPosition', args: { top: 10 } },
        { op: 'remove', nodeId: 4 }
      )
    ).toThrow('target');
    expect(() =>
      tree({ id: 0, tag: 'gt-popup-surface', props: { 'teleport-to': '#outside' } })
    ).toThrow('property');
    expect(() =>
      tree({
        id: 0,
        tag: 'gt-popup-surface',
        props: { 'panel-style': { background: 'url(https://example.test/a)' } },
      })
    ).toThrow('style');
    expect(() => tree({ id: 0, tag: 'gt-link', props: { href: 'file:///local' } })).toThrow(
      'property'
    );
  });

  it('projects native detail and checks its schema against the node and binding', () => {
    const current = tree({ id: 1, tag: 'gt-tree', events: { 'gt-contextmenu': 17 } });
    const projected = remoteComponentDetail('gt-tree', 'gt-contextmenu', {
      node: { id: 'a', label: 'A', children: [{ id: 'b', label: 'B' }] },
      event: { clientX: 12, clientY: 34, target: { private: true } },
    });
    expect(projected).toEqual({
      detail: { node: { id: 'a', label: 'A' }, event: { clientX: 12, clientY: 34 } },
    });
    const event = {
      type: 'event',
      sessionId,
      sequence: 1,
      nodeId: 1,
      bindingId: 17,
      name: 'gt-contextmenu',
      ...projected,
    };
    expect(() => validateRemoteInput(event, current)).not.toThrow();
    expect(() =>
      validateRemoteInput({ ...event, detail: { node: { id: 'a' }, event: {} } }, current)
    ).toThrow('component event shape');
    expect(() => tree({ id: 1, tag: 'gt-button', events: { 'gt-contextmenu': 17 } })).toThrow(
      'event binding'
    );
  });
});
