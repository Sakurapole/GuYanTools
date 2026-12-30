import { describe, expect, it } from 'vitest';
import {
  applyRemoteFrame,
  validateRemoteInput,
  type RemoteNode,
  type RemoteOperation,
} from '../src/remote_ui';

const sessionId = 'one';
const settings = {
  duration: 6.5,
  detail: 50,
  thickness: 1,
  zoom: true,
  showTitle: true,
  title: 'GuYanTools',
  subtitle: '',
  position: 'auto',
};
const sample = { id: 'sky', name: 'Sky', type: 'image' };
const timeline = {
  tracks: [0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1.04, 1],
  colorAt: 0.3,
  hold: 0.2,
  inspect: 0.4,
};
const canvas: RemoteNode = {
  id: 1,
  tag: 'gt-motion-canvas',
  props: { samples: [sample], settings, timeline },
  events: { 'gt-change': 5 },
};
const snapshot = (root: RemoteNode) =>
  applyRemoteFrame(undefined, { type: 'snapshot', sessionId, revision: 1, root });
const original = snapshot(canvas);
const update = (...operations: RemoteOperation[]) =>
  applyRemoteFrame(original, {
    type: 'patch',
    sessionId,
    baseRevision: 1,
    revision: 2,
    operations,
  });
describe('remote media primitive', () => {
  it('accepts finite track data, typed user controls and a bounded metadata event', () => {
    expect(
      update(
        { op: 'invoke', nodeId: 1, name: 'seek', args: 1.25 },
        { op: 'invoke', nodeId: 1, name: 'save' },
        { op: 'invoke', nodeId: 1, name: 'exportFile', args: 'image' }
      ).revision
    ).toBe(2);
    const detail = {
      settings,
      time: 0,
      start: 0,
      sourceDuration: 0,
      width: 120,
      height: 90,
      strokes: 2,
      name: 'Sky',
      sample: 'sky',
      type: 'image',
      busy: '',
      message: '',
      playing: false,
      dirty: false,
      anchor: 'top',
    };
    const event = {
      type: 'event',
      sessionId,
      nodeId: 1,
      bindingId: 5,
      name: 'gt-change',
      sequence: 1,
      detail,
    };
    expect(() => validateRemoteInput(event, original)).not.toThrow();
    expect(() =>
      validateRemoteInput({ ...event, detail: { ...detail, path: '/local' } }, original)
    ).toThrow();
    expect(() =>
      validateRemoteInput({ ...event, detail: { ...detail, width: NaN } }, original)
    ).toThrow();
  });
  it('rejects missing, nested and repeated canvases or unapproved method arguments', () => {
    for (const bad of [
      { ...canvas, events: {} },
      { ...canvas, props: { settings } },
      { ...canvas, children: [{ tag: 'span', id: 2 }] },
      { id: 3, tag: 'main', children: [canvas, { ...canvas, id: 2 }] },
    ])
      expect(() => snapshot(bad)).toThrow();
    for (const [name, args] of [
      ['loadUrl', 'file:///'],
      ['exportFile', 'js'],
      ['seek', '3'],
      ['save', 'path'],
    ])
      expect(() => update({ op: 'invoke', nodeId: 1, name, args })).toThrow();
  });
  it('rejects invalid media revisions before they can displace the current scene', () => {
    for (const [name, value] of [
      ['timeline', { ...timeline, tracks: [0] }],
      ['timeline', { ...timeline, hold: 1.01 }],
      ['timeline', { ...timeline, tracks: Array(1015).fill(1) }],
      ['timeline', { ...timeline, tracks: Array(14).fill(-1) }],
      ['settings', { ...settings, title: 'a'.repeat(29) }],
      ['settings', { ...settings, position: 'offscreen' }],
      ['settings', { ...settings, duration: 0 }],
      ['samples', [{ ...sample, id: '../sky' }]],
      ['samples', [sample, sample]],
      ['samples', []],
    ] as [string, import('../src/remote_ui').RemoteData][])
      expect(() => update({ op: 'setProperty', nodeId: 1, name, value })).toThrow();
    expect(original.root).toEqual(canvas);
  });
});
