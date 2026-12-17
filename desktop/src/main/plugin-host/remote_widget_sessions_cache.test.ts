import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RemoteTree } from '@guyantools/plugin-sdk';
import { lifecycleClock } from './activation_manager';
import { WidgetRestoreQueue } from './remote_widget_lifecycle';
import { RemoteWidgetSnapshotCache } from './remote_widget_snapshot_cache';

const scope = (instanceId: string, pluginId = 'one', version = 'v1') => ({
  pluginId,
  widgetId: 'w',
  instanceId,
  workspace: 'A',
  version,
});
const tree: RemoteTree = {
  revision: 1,
  css: '',
  root: {
    id: 1,
    tag: 'button',
    props: { 'data-restorable': true, 'data-action-key': 'play' },
    events: { click: 9876 },
  },
};
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('measures UTF-8 bytes, strips bindings, isolates copies, marks stale and invalidates version changes', () => {
  const cache = new RemoteWidgetSnapshotCache({ ttlMs: 30 });
  const a = scope('a');
  expect(cache.put(a, tree, true)).toBe(true);
  const copy = cache.get(a);
  expect(copy.tree.root.events).toEqual({ click: 1 });
  expect(copy.stale).toBe(false);
  copy.tree.root.text = 'changed';
  vi.advanceTimersByTime(30);
  expect(cache.get(a).tree.root.text).toBeUndefined();
  expect(cache.get(a).stale).toBe(true);
  expect(cache.get({ ...a, workspace: 'other' })).toBeUndefined();
  expect(cache.get({ ...a, version: 'v2' })).toBeUndefined();
  expect(cache.metrics()).toMatchObject({ entries: 0, bytes: 0, invalidated: 1 });
});
it('uses scoped LRU before global eviction and protects visible items when under pressure', () => {
  const probe = new RemoteWidgetSnapshotCache();
  const a = scope('a'),
    b = scope('b'),
    c = scope('c'),
    other = scope('x', 'two');
  probe.put(a, tree, false);
  const { bytes } = probe.metrics();
  const cache = new RemoteWidgetSnapshotCache({ pluginBytes: bytes * 2, totalBytes: bytes * 3 });
  cache.put(other, tree, false);
  cache.put(a, tree, false);
  cache.put(b, tree, false);
  cache.get(a);
  expect(cache.put(c, tree, true)).toBe(true);
  expect(cache.get(b)).toBeUndefined();
  expect(cache.get(other)).toBeDefined();
  expect(cache.put(scope('y', 'two'), tree, false)).toBe(true);
  expect(cache.get(a)).toBeUndefined();
  cache.pressure();
  expect(cache.get(c)).toBeDefined();
  expect(cache.metrics()).toMatchObject({ bytes, entries: 1, pressure: 2, capacity: 2 });
  cache.visible(c, false);
  cache.pressure();
  expect(cache.metrics().bytes).toBe(0);
  const tight = new RemoteWidgetSnapshotCache({ instanceBytes: bytes + 12, entries: 1 });
  expect(tight.put(a, { ...tree, root: { ...tree.root, text: '中文' } }, true)).toBe(false);
  expect(tight.put(a, tree, true)).toBe(true);
  expect(tight.put(b, tree, false)).toBe(false);
  expect(tight.metrics()).toMatchObject({ entries: 1, rejected: 2 });
});
it('prefers expired entries over fresh entries even after a recent read', () => {
  const cache = new RemoteWidgetSnapshotCache({ entries: 2, ttlMs: 200 });
  cache.put(scope('a'), tree, false);
  vi.advanceTimersByTime(100);
  cache.put(scope('b'), tree, false);
  vi.advanceTimersByTime(100);
  cache.get(scope('a'));
  cache.put(scope('c'), tree, false);
  expect(cache.metrics().expired).toBe(1);
  expect(cache.get(scope('a'))).toBeUndefined();
  expect(cache.get(scope('b'))).toBeDefined();
});
it('cannot cache a sensitive descendant, credentials, editable fields, realtime subscriptions or missing opt-in', () => {
  const cache = new RemoteWidgetSnapshotCache();
  const a = scope('a');
  for (const child of [
    { id: 2, tag: 'div', props: { 'data-sensitive': 'true' } },
    { id: 2, tag: 'div', props: { 'data-token': 'do-not-store' } },
    { id: 2, tag: 'input', props: { type: 'password', value: 'secret' } },
    { id: 2, tag: 'textarea' },
  ]) {
    cache.put(a, tree, true);
    expect(cache.put(a, { ...tree, root: { ...tree.root, children: [child] } }, true)).toBe(false);
    expect(cache.get(a)).toBeUndefined();
  }
  expect(
    cache.put(
      a,
      {
        ...tree,
        root: { ...tree.root, props: { 'data-restorable': true, 'data-update-mode': 'live' } },
      },
      true
    )
  ).toBe(false);
  expect(cache.put(a, { ...tree, root: { id: 0, tag: 'div' } }, true)).toBe(false);
});
it('prioritizes input over stale, scheduled and prefetch, coalesces work and ages held requests', async () => {
  const queue = new WidgetRestoreQueue(lifecycleClock, 1);
  const order: string[] = [];
  const job = (id: string) => async () => {
    order.push(id);
  };
  for (const reason of ['prefetch', 'scheduled', 'visible', 'interaction'] as const)
    queue.enqueue(reason, reason, job(reason));
  queue.enqueue('interaction', 'interaction', job('duplicate'));
  queue.enqueue('cancel', 'interaction', job('cancel'));
  queue.cancel('cancel');
  await vi.advanceTimersByTimeAsync(0);
  expect(order).toEqual(['interaction', 'visible', 'scheduled', 'prefetch']);
  queue.enqueue('old', 'prefetch', job('old'));
  vi.setSystemTime(Date.now() + 21000);
  queue.enqueue('new', 'interaction', job('new'));
  await vi.advanceTimersByTimeAsync(0);
  expect(order.slice(-2)).toEqual(['old', 'new']);
  expect(queue.metrics()).toMatchObject({
    started: 6,
    failed: 0,
    waitedMs: 21000,
    active: 0,
    pending: 0,
  });
});
