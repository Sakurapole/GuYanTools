import { createHash, randomUUID } from 'node:crypto';
import type { RemoteEvent, RemoteNode, RemoteTree } from '@guyantools/plugin-sdk';
import type { LifecycleClock } from './activation_manager';

export interface ColdIntent {
  id: string;
  sessionId: string;
  instanceId: string;
  deadline: number;
  sequence: number;
  name: 'click' | 'change';
  key: string;
  semantics: string;
  value?: number | boolean;
}
function label(node: RemoteNode): string {
  return node.text ?? node.children?.map(label).join('') ?? '';
}
function control(tree: RemoteTree, match: (node: RemoteNode) => boolean) {
  let result: RemoteNode | undefined;
  let count = 0;
  function visit(node: RemoteNode, blocked: boolean) {
    const p = node.props ?? {};
    const unavailable =
      blocked ||
      ['disabled', 'readonly', 'readOnly', 'hidden', 'aria-disabled', 'aria-hidden'].some(
        (k) => p[k] !== undefined && p[k] !== false && p[k] !== 'false'
      );
    if (match(node)) {
      count++;
      if (!unavailable) result = node;
    }
    node.children?.forEach((child) => visit(child, unavailable));
  }
  visit(tree.root, false);
  return count === 1 ? result : undefined;
}
function semantics(node: RemoteNode) {
  const p = node.props ?? {};
  // Retain a bounded fingerprint, not control text or copied business values.
  return createHash('sha256')
    .update(
      JSON.stringify([
        node.tag,
        p.type,
        p.role,
        p['aria-label'],
        p.label,
        p.title,
        label(node),
        p.min,
        p.max,
        p.step,
        p['aria-pressed'],
        p.checked,
        p.modelValue,
        p['model-value'],
        p.value,
      ])
    )
    .digest('hex');
}
export function captureIntent(
  tree: RemoteTree,
  event: RemoteEvent,
  instanceId: string,
  now: number
): ColdIntent | undefined {
  const node = control(tree, (n) => n.id === event.nodeId);
  const key = node?.props?.['data-action-key'];
  if (
    !node ||
    typeof key !== 'string' ||
    !key.trim() ||
    key.length > 128 ||
    control(tree, (n) => n.props?.['data-action-key'] === key) !== node ||
    node.events?.[event.name] === undefined
  )
    return;
  const { name, value, sessionId, sequence } = event;
  if (name === 'change') {
    const range =
      node.tag === 'gt-slider' || (node.tag === 'input' && node.props?.type === 'range');
    const check =
      ['gt-checkbox', 'gt-switch'].includes(node.tag) ||
      (node.tag === 'input' && ['checkbox', 'radio'].includes(String(node.props?.type)));
    if (range) {
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        !(value >= Number(node.props?.min ?? 0) && value <= Number(node.props?.max ?? 100))
      )
        return;
    } else if (!check || typeof value !== 'boolean') return;
  } else if (name !== 'click' || value !== undefined) return;
  return {
    id: randomUUID(),
    sessionId,
    instanceId,
    deadline: now + 10000,
    sequence,
    name,
    key,
    semantics: semantics(node),
    ...(typeof value === 'boolean' || typeof value === 'number' ? { value } : {}),
  };
}
export function rebindIntent(
  tree: RemoteTree,
  intent: ColdIntent,
  now: number
): RemoteEvent | undefined {
  if (now >= intent.deadline) return;
  const node = control(tree, (n) => n.props?.['data-action-key'] === intent.key);
  const bindingId = node?.events?.[intent.name];
  if (!node || bindingId === undefined || semantics(node) !== intent.semantics) return;
  return {
    type: 'event',
    sessionId: intent.sessionId,
    sequence: intent.sequence,
    name: intent.name,
    nodeId: node.id,
    bindingId,
    ...(intent.value !== undefined && { value: intent.value }),
  };
}

const priority = { interaction: 0, visible: 1, scheduled: 2, prefetch: 3 };
export type RestoreReason = keyof typeof priority;
interface Work {
  reason: RestoreReason;
  queuedAt: number;
  run: () => Promise<void>;
}
/** Bound concurrent restores. Jobs waiting a long time eventually outrank newer requests. */
export class WidgetRestoreQueue {
  private readonly waiting = new Map<string, Work>();
  private active = 0;
  private readonly counts = { started: 0, failed: 0, waitedMs: 0, restoreMs: 0 };
  constructor(
    private readonly clock: LifecycleClock,
    private readonly concurrency = 4
  ) {}
  metrics() {
    return { ...this.counts, pending: this.waiting.size, active: this.active };
  }
  cancel(id: string) {
    this.waiting.delete(id);
  }
  enqueue(id: string, reason: RestoreReason, run: Work['run']) {
    const pending = this.waiting.get(id);
    if (pending) {
      if (priority[reason] < priority[pending.reason]) pending.reason = reason;
      return;
    }
    this.waiting.set(id, { reason, queuedAt: this.clock.now(), run });
    void Promise.resolve().then(() => this.drain());
  }
  private drain() {
    while (this.waiting.size && this.active < this.concurrency) {
      const start = this.clock.now();
      const rank = (job: Work) => priority[job.reason] - Math.floor((start - job.queuedAt) / 5000);
      const [id, job] = [...this.waiting].reduce((a, b) => (rank(a[1]) <= rank(b[1]) ? a : b));
      this.waiting.delete(id);
      this.active++;
      this.counts.started++;
      this.counts.waitedMs += start - job.queuedAt;
      void job
        .run()
        .catch(() => {
          this.counts.failed++;
        })
        .finally(() => {
          this.active--;
          this.counts.restoreMs += this.clock.now() - start;
          this.drain();
        });
    }
  }
}
