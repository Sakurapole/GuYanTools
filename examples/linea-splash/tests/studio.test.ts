import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  applyRemoteFrame,
  validateRemoteInput,
  type RemoteNode,
  type RemoteFrame,
  type RemoteHostMessage,
  type RemoteTree,
} from '../../../packages/plugin-sdk/src/remote_ui';
import { activate } from '../src/worker';
import { Studio, changes, canvas } from '../src/studio';
import { defaults, timeline } from '../src/timeline';

const pluginId = 'org.example.splash-linea';
const mount = (sessionId: string): RemoteHostMessage => ({
  type: 'mount',
  version: 1,
  widgetId: 'page:studio',
  instanceId: sessionId,
  sessionId,
  pluginId,
  visible: true,
  interactive: true,
  width: 1200,
  height: 720,
  colSpan: 12,
  rowSpan: 12,
  theme: 'dark',
  locale: 'zh',
});
const status = (sessionId: string, sequence = 1): RemoteHostMessage => ({
  type: 'event',
  name: 'gt-change',
  nodeId: canvas,
  bindingId: canvas,
  sequence,
  sessionId,
  detail: {
    ...new Studio().status,
    width: 1200,
    height: 675,
    name: 'Demo',
    busy: '',
    settings: { ...defaults, title: 'Recovered' },
  },
});
const click = (sessionId: string, id: number, sequence: number): RemoteHostMessage => ({
  type: 'event',
  sessionId,
  nodeId: id,
  bindingId: id,
  sequence,
  name: 'click',
});
function find(n: RemoteNode, id: number): RemoteNode | undefined {
  if (n.id === id) return n;
  for (const item of n.children ?? []) {
    const hit = find(item, id);
    if (hit) return hit;
  }
}

describe('Linea pooled page', () => {
  afterEach(() => vi.useRealTimers());
  it('hydrates two sessions independently and never streams the tracks with the playback clock', async () => {
    vi.useFakeTimers();
    const life = new AbortController();
    const off = vi.fn();
    const frames: RemoteFrame[] = [];
    const trees = new Map<string, RemoteTree>();
    let input!: (m: RemoteHostMessage) => void;
    const api = {
      lifecycle: { ready: vi.fn(async () => {}) },
      remoteUI: {
        onMessage: (fn: typeof input) => {
          input = fn;
          return off;
        },
        send: async (frame: RemoteFrame) => {
          frames.push(frame);
          if (frame.type === 'error') throw Error(frame.message);
          trees.set(frame.sessionId, applyRemoteFrame(trees.get(frame.sessionId), frame));
        },
      },
    };
    await activate(
      api as unknown as Parameters<typeof activate>[0],
      { pluginId } as Parameters<typeof activate>[1],
      life.signal
    );
    input(mount('first'));
    input(mount('second'));
    await vi.advanceTimersByTimeAsync(50);
    expect(frames).toHaveLength(2);
    const event = status('first');
    validateRemoteInput(event, trees.get('first'));
    input(event);
    await vi.advanceTimersByTimeAsync(100);
    expect(frames).toHaveLength(2);
    input({ type: 'ack', revision: 1, sessionId: 'first' });
    await vi.advanceTimersByTimeAsync(50);
    expect(find(trees.get('first')!.root, 40)?.props?.value).toBe('Recovered');
    expect(find(trees.get('second')!.root, 40)?.props?.value).toBe('GuYanTools');
    input({ type: 'ack', revision: 2, sessionId: 'first' });
    for (let i = 2; i <= 120; i++)
      input({
        type: 'event',
        sessionId: 'first',
        nodeId: 26,
        bindingId: 26,
        name: 'input',
        sequence: i,
        value: i,
      });
    await vi.advanceTimersByTimeAsync(60);
    expect(frames).toHaveLength(4);
    expect(frames.at(-1)).toMatchObject({
      type: 'patch',
      operations: [{ op: 'invoke', name: 'seek', args: 0.78 }],
    });
    expect(JSON.stringify(frames.at(-1))).not.toContain('tracks');
    input({ type: 'ack', revision: 3, sessionId: 'first' });
    input({ type: 'visibility', sessionId: 'first', visible: false, interactive: false });
    input(click('first', 10, 121));
    input({ type: 'resync', sessionId: 'first', revision: 3 });
    await vi.advanceTimersByTimeAsync(80);
    expect(frames).toHaveLength(4);
    input({ type: 'visibility', sessionId: 'first', visible: true, interactive: true });
    await vi.advanceTimersByTimeAsync(80);
    expect(frames.at(-1)).toMatchObject({ type: 'snapshot', revision: 4 });
    expect(find(trees.get('first')!.root, 40)?.props?.value).toBe('Recovered');
    input({ type: 'dispose', sessionId: 'first' });
    input(click('first', 10, 122));
    life.abort();
    await vi.advanceTimersByTimeAsync(100);
    expect(off).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(5);
  });

  it('uses the same canvas and small patches on stage, form and transport changes', () => {
    const s = new Studio();
    const before = s.view();
    s.status = { ...s.status, width: 100, height: 200, busy: '', time: 2.6, playing: true };
    const ops: Parameters<typeof changes>[2] = [];
    changes(before, s.view(), ops);
    expect(ops.length).toBeGreaterThan(0);
    expect(ops.every((op) => op.op === 'setText' || op.op === 'setProperty')).toBe(true);
    expect(JSON.stringify(ops)).not.toContain('timeline');
    expect(timeline.tracks.length % 7).toBe(0);
    expect(timeline.tracks.slice(-7)).toEqual([1, 0, 1, 1, 0, 1.028, 1]);
  });
});
