import { bounded } from './policy';
import type { PoolFailure, ResolvedConfig } from './types';

interface History {
  times: number[];
  reason: PoolFailure['reason'];
  nextAt: number;
}

interface Pending {
  event: PoolFailure;
  due: number;
  attempt: number;
  controller?: AbortController;
}

const key = (id: string, version: string) => JSON.stringify([id, version]);

/** Only context reconstruction is retried. There is deliberately no operation payload. */
export class RecoveryController {
  private readonly history = new Map<string, History>();
  private readonly hosts = new Map<string, History>();
  private readonly pending = new Map<string, Pending>();
  private timer?: unknown;
  private running = 0;
  readonly counts = { retries: 0, recovered: 0, denied: 0, failed: 0, quarantined: 0 };

  constructor(
    private readonly config: ResolvedConfig,
    private readonly restore: (event: PoolFailure, signal: AbortSignal) => Promise<boolean>
  ) {}

  private prune() {
    const cutoff = this.config.clock.now() - this.config.failureWindowMs;
    for (const [domain, entry] of this.hosts) {
      entry.times = entry.times.filter((time) => time > cutoff);
      if (!entry.times.length && entry.nextAt <= this.config.clock.now()) this.hosts.delete(domain);
    }
    for (const [id, entry] of this.history) {
      if (entry.times.length > this.config.maxRetries) continue; // explicit manual retry only
      entry.times = entry.times.filter((time) => time > cutoff);
      if (!entry.times.length && entry.nextAt <= this.config.clock.now()) this.history.delete(id);
    }
  }

  status(id: string, version: string) {
    this.prune();
    const entry = this.history.get(key(id, version));
    if (!entry) return;
    if (entry.times.length > this.config.maxRetries) return 'quarantined';
    if (entry.nextAt > this.config.clock.now()) return 'backoff';
  }

  has(id: string) {
    return this.pending.has(id);
  }

  private backoff(count: number) {
    const cap = Math.min(this.config.maxBackoffMs, this.config.backoffMs * 2 ** (count - 1));
    const jitter = Math.max(0, Math.min(1, this.config.random()));
    return Math.ceil(cap * (0.75 + 0.25 * jitter));
  }

  /** Charge one domain crash, not a worker fault for each innocent co-resident. */
  recordHost(domain: string, reason: 'slot-exit' | 'unresponsive') {
    this.prune();
    const now = this.config.clock.now();
    const times = this.hosts.get(domain)?.times ?? [];
    times.push(now);
    if (times.length > this.config.maxRetries + 1) times.shift();
    this.hosts.set(domain, { reason, times, nextAt: now + this.backoff(times.length) });
  }

  hostBackoff(domain: string) {
    const entry = this.hosts.get(domain);
    return !!entry && this.config.clock.now() < entry.nextAt;
  }

  record(event: PoolFailure) {
    this.prune();
    const id = key(event.pluginId, event.version);
    const now = this.config.clock.now();
    const times = this.history.get(id)?.times ?? [];
    if (times.length > this.config.maxRetries) return;
    times.push(now);
    const nextAt = now + this.backoff(times.length);
    this.history.set(id, { times, reason: event.reason, nextAt });
    if (times.length > this.config.maxRetries) this.counts.quarantined++;
  }

  enqueue(event: PoolFailure, attempt = 1) {
    const entry = this.history.get(key(event.pluginId, event.version));
    const host = this.hosts.get(event.domain);
    if (
      attempt > this.config.maxRetries ||
      (entry && entry.times.length > this.config.maxRetries) ||
      (host && host.times.length > this.config.maxRetries)
    )
      return;
    const due = Math.max(host?.nextAt ?? 0, entry?.nextAt ?? 0);
    this.pending.set(event.pluginId, { event, due, attempt });
    this.schedule();
  }

  cancel(id: string) {
    const item = this.pending.get(id);
    if (!item) return;
    this.pending.delete(id);
    item.controller?.abort();
    this.schedule();
  }

  /** Host user action resets the circuit, not authorization. A fresh acquire is required. */
  reset(id: string, version: string) {
    if (this.has(id)) return false;
    return this.history.delete(key(id, version));
  }

  private schedule() {
    const { clock, recoveryConcurrency } = this.config;
    if (this.timer !== undefined) clock.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.running >= recoveryConcurrency) return;
    const waiting = [...this.pending.values()].filter((item) => !item.controller);
    if (!waiting.length) return;
    const due = Math.min(...waiting.map((item) => item.due));
    this.timer = clock.setTimeout(
      () => {
        const ready = waiting.filter((item) => item.due <= clock.now());
        ready.sort(
          (a, b) =>
            Number(b.event.priority === 'foreground') - Number(a.event.priority === 'foreground') ||
            a.due - b.due
        );
        for (const item of ready) {
          if (this.running >= recoveryConcurrency) break;
          void this.run(item);
        }
        this.schedule();
      },
      Math.max(0, due - clock.now())
    );
  }

  private async run(item: Pending) {
    const { event } = item;
    const controller = (item.controller = new AbortController());
    this.running++;
    this.counts.retries++;
    try {
      const ok = await bounded(this.config, this.config.recoveryTimeoutMs, controller, (signal) =>
        this.restore(event, signal)
      );
      if (ok) this.counts.recovered++;
      else this.counts.denied++;
    } catch {
      if (this.pending.get(event.pluginId) === item) {
        this.counts.failed++;
        this.record(event);
        this.enqueue(event, item.attempt + 1);
      }
    } finally {
      this.running--;
      if (this.pending.get(event.pluginId) === item) this.pending.delete(event.pluginId);
      this.schedule();
    }
  }

  diagnostics() {
    this.prune();
    return {
      ...this.counts,
      running: this.running,
      pending: this.pending.size,
      hostFailures: [...this.hosts.values()].map((entry) => ({
        reason: entry.reason,
        failures: entry.times.length,
        nextAt: entry.nextAt,
        autoRecoveryStopped: entry.times.length > this.config.maxRetries,
      })),
      failures: [...this.history].map(([id, entry]) => {
        const [pluginId, version] = JSON.parse(id) as [string, string];
        return {
          pluginId,
          version,
          reason: entry.reason,
          failures: entry.times.length,
          nextAt: this.pending.get(pluginId)?.due,
          quarantined: entry.times.length > this.config.maxRetries,
        };
      }),
    };
  }

  dispose() {
    for (const id of this.pending.keys()) this.cancel(id);
    this.hosts.clear();
    this.history.clear();
  }
}
