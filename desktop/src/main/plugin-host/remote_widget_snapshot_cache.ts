import { REMOTE_UI_LIMITS, type RemoteTree, type RemoteNode } from '@guyantools/plugin-sdk';
import { lifecycleClock, type LifecycleClock } from './activation_manager';

export interface SnapshotScope {
  workspace: string;
  pluginId: string;
  widgetId: string;
  instanceId: string;
  version: string;
}
export interface SnapshotBudget {
  instanceBytes: number;
  pluginBytes: number;
  totalBytes: number;
  entries: number;
  ttlMs: number;
}
const defaults: SnapshotBudget = {
  instanceBytes: REMOTE_UI_LIMITS.snapshotBytes,
  pluginBytes: 2 * 1024 * 1024,
  totalBytes: 16 * 1024 * 1024,
  entries: 256,
  ttlMs: 300000,
};
const keyOf = (s: SnapshotScope) =>
  JSON.stringify([s.workspace, s.pluginId, s.widgetId, s.instanceId]);
interface Cached {
  pluginId: string;
  version: string;
  tree: RemoteTree;
  bytes: number;
  visible: boolean;
  committedAt: number;
  expiresAt: number;
  scheduled: boolean;
}
const yes = (value: unknown) => value === 'true' || value === true;
// Remote Vue wraps the component in its own display:contents mount node.
function rootProps(root: RemoteNode) {
  if (
    root.props?.['data-restorable'] === undefined &&
    root.tag === 'div' &&
    root.props?.style === 'display:contents' &&
    root.children?.length === 1
  )
    return root.children[0].props;
  return root.props;
}
const safeData = new Set([
  'data-restorable',
  'data-action-key',
  'data-update-mode',
  'data-cache-ttl-ms',
  'data-sensitive',
]);

// Only display data from an SDK-validated, ACKed tree. No opaque data bags, editable
// fields, temporary URLs or worker bindings. 1 denotes a local event slot, not a worker ID.
function sanitize(node: RemoteNode): boolean {
  const props = node.props ?? {};
  if (
    (props['data-sensitive'] !== undefined &&
      props['data-sensitive'] !== false &&
      props['data-sensitive'] !== 'false') ||
    ['textarea', 'gt-input', 'gt-textarea', 'select', 'gt-select'].includes(node.tag) ||
    (node.tag === 'input' && !['range', 'checkbox', 'radio'].includes(String(props.type))) ||
    (props.src !== undefined && !String(props.src).startsWith('asset:dist/')) ||
    Object.keys(props).some(
      (key) =>
        key.startsWith('data-') &&
        !safeData.has(key) &&
        !(props[key] === '' && /^data-v-[a-f0-9]+$/.test(key))
    )
  )
    return false;
  if (node.events) {
    const { click, change } = node.events;
    node.events = {
      ...(click !== undefined && { click: 1 }),
      ...(change !== undefined && { change: 1 }),
    };
  }
  return !node.children || node.children.every(sanitize);
}

/** LRU entries are independent of mounted DOM and contain only package image paths. */
export class RemoteWidgetSnapshotCache {
  private readonly items = new Map<string, Cached>();
  private readonly budget: SnapshotBudget;
  private bytes = 0;
  private readonly counters = {
    hits: 0,
    misses: 0,
    stale: 0,
    invalidated: 0,
    pressure: 0,
    expired: 0,
    capacity: 0,
    rejected: 0,
  };
  constructor(
    limits: Partial<SnapshotBudget> = {},
    private readonly clock: LifecycleClock = lifecycleClock
  ) {
    this.budget = { ...defaults, ...limits };
    for (const n of Object.values(this.budget))
      if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('REMOTE_CACHE_LIMIT');
  }
  metrics() {
    return { ...this.counters, entries: this.items.size, bytes: this.bytes };
  }
  private remove(key: string, reason?: 'pressure' | 'capacity' | 'expired' | 'invalidated') {
    const item = this.items.get(key);
    if (!item) return;
    this.items.delete(key);
    this.bytes -= item.bytes;
    if (reason) this.counters[reason]++;
  }
  delete(scope: SnapshotScope) {
    if (this.has(scope)) this.remove(keyOf(scope), 'invalidated');
  }
  clear(pluginId?: string) {
    for (const [key, item] of this.items)
      if (pluginId === undefined || item.pluginId === pluginId) this.remove(key, 'invalidated');
  }
  pressure() {
    for (const [key, item] of this.items)
      if (!item.visible)
        this.remove(key, item.expiresAt <= this.clock.now() ? 'expired' : 'pressure');
  }
  visible(scope: SnapshotScope, visible: boolean) {
    const item = this.items.get(keyOf(scope));
    if (item?.version === scope.version) item.visible = visible;
  }
  has(scope: SnapshotScope) {
    return this.items.get(keyOf(scope))?.version === scope.version;
  }
  peek(scope: SnapshotScope) {
    const item = this.items.get(keyOf(scope));
    if (item?.version !== scope.version) return;
    const { committedAt, expiresAt, scheduled } = item;
    return { committedAt, expiresAt, scheduled };
  }
  get(scope: SnapshotScope) {
    const key = keyOf(scope);
    const item = this.items.get(key);
    if (!item || item.version !== scope.version) {
      if (item) this.remove(key, 'invalidated');
      this.counters.misses++;
      return;
    }
    this.items.delete(key);
    this.items.set(key, item);
    const stale = this.clock.now() >= item.expiresAt;
    if (stale) this.counters.stale++;
    this.counters.hits++;
    return { ...item, tree: structuredClone(item.tree), stale };
  }
  put(scope: SnapshotScope, committed: RemoteTree, visible: boolean) {
    const key = keyOf(scope);
    this.remove(key);
    const props = rootProps(committed.root);
    const mode = props?.['data-update-mode'] ?? 'static';
    if (!yes(props?.['data-restorable']) || (mode !== 'static' && mode !== 'scheduled'))
      return false;
    const tree = structuredClone(committed);
    if (!sanitize(tree.root)) return false;
    const now = this.clock.now();
    const limit = this.budget;
    const ttl = Math.min(limit.ttlMs, Number(props?.['data-cache-ttl-ms'] ?? limit.ttlMs));
    const bytes = Buffer.byteLength(
      JSON.stringify({ type: 'snapshot', sessionId: '0'.repeat(36), ...tree })
    );
    const reject = () => {
      this.counters.rejected++;
      return false;
    };
    if (
      !Number.isSafeInteger(ttl) ||
      ttl <= 0 ||
      (mode === 'scheduled' && ttl < 1000) ||
      !limit.entries ||
      bytes >
        Math.min(
          limit.totalBytes,
          limit.instanceBytes,
          limit.pluginBytes,
          REMOTE_UI_LIMITS.snapshotBytes
        )
    )
      return reject();
    let pluginBytes = bytes;
    const candidates: [string, Cached][] = [];
    for (const entry of this.items) {
      const item = entry[1];
      if (item.pluginId === scope.pluginId) pluginBytes += item.bytes;
      if (!item.visible) candidates.push(entry);
    }
    candidates.sort((a, b) => Number(a[1].expiresAt > now) - Number(b[1].expiresAt > now));
    // Plan before eviction: a pinned entry must not cause unrelated evictions on rejection.
    const victims = new Map<string, Cached>();
    let total = bytes + this.bytes;
    for (const [id, item] of candidates) {
      if (pluginBytes <= limit.pluginBytes) break;
      if (item.pluginId !== scope.pluginId) continue;
      victims.set(id, item);
      pluginBytes -= item.bytes;
      total -= item.bytes;
    }
    const full = () => total > limit.totalBytes || this.items.size - victims.size >= limit.entries;
    for (const [id, item] of candidates) {
      if (!full()) break;
      if (victims.has(id)) continue;
      victims.set(id, item);
      total -= item.bytes;
    }
    if (pluginBytes > limit.pluginBytes || full()) return reject();
    for (const [id, item] of victims)
      this.remove(id, item.expiresAt <= now ? 'expired' : 'capacity');
    this.items.set(key, {
      pluginId: scope.pluginId,
      version: scope.version,
      tree,
      bytes,
      visible,
      committedAt: now,
      expiresAt: now + ttl,
      scheduled: mode === 'scheduled',
    });
    this.bytes += bytes;
    return true;
  }
}
