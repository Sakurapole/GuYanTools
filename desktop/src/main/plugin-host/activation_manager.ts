import {
  matchesActivationEvent,
  validateActivationPolicy,
  type PluginActivationEvent,
  type PluginActivationPolicy,
} from '@guyantools/plugin-sdk';
import { PluginApiError } from './plugin_api_error';

export type PluginWakeEvent = PluginActivationEvent | 'manual';
type MaybePromise<T> = T | Promise<T>;
export interface LifecycleClock {
  now(): number;
  setTimeout(callback: () => void, delay: number): ReturnType<typeof setTimeout>;
  clearTimeout(timer: ReturnType<typeof setTimeout>): void;
}
export const lifecycleClock: LifecycleClock = {
  now: () => Date.now(),
  setTimeout: (callback, delay) => {
    const timer = setTimeout(callback, delay);
    timer.unref?.();
    return timer;
  },
  clearTimeout: (timer) => clearTimeout(timer),
};

// UI and playback are externally guarded. Short operations must not pin a dead worker.
export type LeaseKind =
  'interaction' | 'visible' | 'command' | 'capability' | 'background' | 'media' | 'resident';
const leaseTimeout: Record<LeaseKind, number | undefined> = {
  interaction: 15000,
  visible: undefined,
  command: 60000,
  capability: 60000,
  background: 300000,
  media: undefined,
  resident: undefined,
};
export interface LeaseRequest {
  kind: LeaseKind;
  owner: string;
  reason?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}
export interface LeaseInfo {
  kind: LeaseKind;
  owner: string;
  reason: string;
  createdAt: number;
  deadline?: number;
}
export interface ExecutionLease extends LeaseInfo {
  release(): void;
  cancel(): void;
  signal: AbortSignal;
}
export interface PluginActivationHooks {
  clock?: LifecycleClock;
  hasActivePlayback?: (pluginId: string) => MaybePromise<boolean>;
  authorize: (pluginId: string, event: PluginWakeEvent) => MaybePromise<boolean | void>;
  start: (pluginId: string, event: PluginWakeEvent, signal: AbortSignal) => MaybePromise<void>;
  stop: (pluginId: string) => MaybePromise<void>;
  hasRunningJobs?: (pluginId: string) => MaybePromise<boolean>;
  hasActivePages?: (pluginId: string) => MaybePromise<boolean>;
  isResidentApproved?: (pluginId: string) => MaybePromise<boolean>;
}

export interface PluginActivationSnapshot {
  state: 'registered' | 'activating' | 'running' | 'suspending' | 'suspended' | 'failed';
  activationCount: number;
  lastActivatedAt?: number;
  lastEvent?: PluginWakeEvent;
  leases: number;
  idleDeadline?: number;
  idle: boolean;
  blockers: string[];
  leaseDetails: LeaseInfo[];
}
interface Entry {
  id: string;
  policy: PluginActivationPolicy;
  state: PluginActivationSnapshot['state'];
  activationCount: number;
  lastActivatedAt?: number;
  lastEvent?: PluginWakeEvent;
  leases: Set<ExecutionLease>;
  idleDeadline?: number;
  guards: string[];
  revision: number;
  timer?: NodeJS.Timeout;
  starting?: Promise<void>;
  stopping?: Promise<void>;
  closing?: Promise<void>;
  controller?: AbortController;
  needsStop: boolean;
}
const disabled = () => new PluginApiError('PLUGIN_DISABLED', 'PLUGIN_DISABLED');

/** One entry per enabled plugin. The host keeps ownership of permissions and actual workers. */
export class PluginActivationManager {
  private readonly entries = new Map<string, Entry>();
  private disposed = false;
  private readonly clock: LifecycleClock;
  constructor(
    private readonly hooks: PluginActivationHooks,
    clock = hooks.clock ?? lifecycleClock
  ) {
    this.clock = clock;
  }

  register(pluginId: string, policy: PluginActivationPolicy = {}) {
    if (this.disposed) throw disabled();
    validateActivationPolicy(policy);
    if (this.entries.has(pluginId))
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_ACTIVATION_ALREADY_REGISTERED');
    this.entries.set(pluginId, {
      id: pluginId,
      policy: {
        // Preserve protocol-specific default triggers when no explicit events were listed.
        workerRuntime: policy.workerRuntime,
        activationEvents: policy.activationEvents?.slice(),
        idleTimeoutMs: policy.idleTimeoutMs,
        keepAlive: policy.keepAlive,
      },
      state: 'registered',
      activationCount: 0,
      leases: new Set(),
      guards: [],
      revision: 0,
      needsStop: false,
    });
  }

  snapshot(pluginId: string): PluginActivationSnapshot | undefined {
    const entry = this.entries.get(pluginId);
    if (!entry) return undefined;
    const { state, activationCount, lastActivatedAt, lastEvent, leases } = entry;
    const leaseDetails = Array.from(leases, ({ kind, owner, reason, createdAt, deadline }) => ({
      kind,
      owner,
      reason,
      createdAt,
      deadline,
    }));
    return {
      state,
      activationCount,
      lastActivatedAt,
      lastEvent,
      leases: leases.size,
      idleDeadline: entry.idleDeadline,
      idle: entry.idleDeadline !== undefined && !entry.guards.length,
      leaseDetails,
      blockers: [...entry.guards, ...leaseDetails.map((lease) => lease.reason)],
    };
  }

  private current(id: string, expected?: Entry) {
    const entry = this.entries.get(id);
    if (this.disposed || !entry || entry.closing || (expected && entry !== expected))
      throw disabled();
    return entry;
  }

  async wake(pluginId: string, event: PluginWakeEvent, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const entry = this.current(pluginId);
    if ((await this.hooks.authorize(pluginId, event)) === false)
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_ACTIVATION_DENIED');
    this.current(pluginId, entry);
    if (entry.stopping) await entry.stopping;
    signal?.throwIfAborted();
    this.current(pluginId, entry);
    if (entry.state === 'running') {
      this.refresh(pluginId);
      return;
    }
    if (event !== 'manual' && !matchesActivationEvent(entry.policy, event))
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_ACTIVATION_EVENT_DENIED');
    if (!entry.starting) {
      const controller = new AbortController();
      entry.controller = controller;
      entry.state = 'activating';
      entry.starting = Promise.resolve()
        .then(() => this.activate(entry, event, controller))
        .finally(() => {
          entry.starting = undefined;
          entry.controller = undefined;
        });
    }
    await entry.starting;
    if (this.current(pluginId, entry).state !== 'running')
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE');
  }

  private async activate(entry: Entry, event: PluginWakeEvent, controller: AbortController) {
    const { signal } = controller;
    let onAbort: (() => void) | undefined;
    const timer = this.clock.setTimeout(
      () => controller.abort(new PluginApiError('TOOL_FAILED', 'PLUGIN_WORKER_READY_TIMEOUT')),
      // The pool owns a separate 30s capacity deadline. Do not turn contention into a startup failure.
      entry.policy.workerRuntime === 'pooled' ? 40_000 : 10_000
    );
    try {
      // A prior stop failure must be cleaned up before launching a replacement.
      if (entry.needsStop) await this.stop(entry);
      signal.throwIfAborted();
      entry.needsStop = true;
      await new Promise<void>((resolve, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        Promise.resolve(this.hooks.start(entry.id, event, signal)).then(resolve, reject);
      });
      signal.throwIfAborted();
      this.current(entry.id, entry);
      entry.state = 'running';
      entry.activationCount++;
      entry.lastActivatedAt = this.clock.now();
      entry.lastEvent = event;
      this.refresh(entry.id);
    } catch (error) {
      try {
        await this.stop(entry);
      } finally {
        entry.state = 'failed';
      }
      throw error;
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
      this.clock.clearTimeout(timer);
    }
  }

  // Existing command/capability consumers expect a callable, idempotent release.
  async acquire(
    pluginId: string,
    event: PluginWakeEvent,
    request?: LeaseRequest
  ): Promise<() => void> {
    const kind = event.startsWith('onEvent') ? 'background' : 'command';
    return (await this.acquireLease(pluginId, event, request ?? { kind, owner: pluginId })).release;
  }

  async acquireLease(
    pluginId: string,
    event: PluginWakeEvent,
    request: LeaseRequest
  ): Promise<ExecutionLease> {
    const entry = this.current(pluginId);
    const { kind, owner, reason = kind, signal } = request;
    const timeout = request.timeoutMs ?? leaseTimeout[kind];
    if (
      !owner ||
      !Object.hasOwn(leaseTimeout, kind) ||
      (timeout !== undefined &&
        (!Number.isSafeInteger(timeout) || timeout <= 0 || timeout > 2147483647))
    )
      throw new PluginApiError('INVALID_INPUT', 'PLUGIN_LEASE_INVALID');
    signal?.throwIfAborted();
    if (
      kind === 'resident' &&
      !(entry.policy.keepAlive && (await this.hooks.isResidentApproved?.(pluginId)))
    )
      throw new PluginApiError('PERMISSION_DENIED', 'PLUGIN_RESIDENCY_DENIED');
    this.current(pluginId, entry);
    await this.wake(pluginId, event, signal);
    signal?.throwIfAborted();
    if (this.current(pluginId, entry).state !== 'running')
      throw new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE');
    const controller = new AbortController();
    const createdAt = this.clock.now();
    let timer: NodeJS.Timeout | undefined;
    const lease: ExecutionLease = {
      kind,
      owner,
      reason,
      createdAt,
      deadline: timeout === undefined ? undefined : createdAt + timeout,
      signal: controller.signal,
      release: () => {
        if (!entry.leases.delete(lease)) return;
        if (timer !== undefined) this.clock.clearTimeout(timer);
        signal?.removeEventListener('abort', lease.cancel);
        if (this.entries.get(pluginId) === entry) this.refresh(pluginId);
      },
      cancel: () => {
        if (!entry.leases.has(lease)) return;
        lease.release();
        controller.abort();
      },
    };
    entry.leases.add(lease);
    this.invalidate(entry);
    signal?.addEventListener('abort', lease.cancel, { once: true });
    if (timeout !== undefined) timer = this.clock.setTimeout(lease.cancel, timeout);
    return lease;
  }

  private invalidate(entry: Entry) {
    entry.revision++;
    if (entry.timer !== undefined) this.clock.clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.idleDeadline = undefined;
    entry.guards = [];
  }

  refresh(pluginId: string) {
    const entry = this.entries.get(pluginId);
    if (!entry || entry.closing || this.disposed) return;
    this.invalidate(entry);
    if (entry.state !== 'running' || entry.leases.size) return;
    const revision = entry.revision;
    const delay = entry.policy.idleTimeoutMs ?? 60000;
    entry.idleDeadline = this.clock.now() + delay;
    entry.timer = this.clock.setTimeout(() => this.expire(entry, revision), delay);
  }

  private expire(entry: Entry, revision: number) {
    if (this.entries.get(entry.id) !== entry || entry.revision !== revision) return;
    this.invalidate(entry);
    const expected = entry.revision;
    void this.suspend(entry.id).catch(() => {
      if (entry.revision === expected) this.refresh(entry.id);
    });
  }

  // Wall clock may jump while the OS sleeps. Consume each overdue deadline only once.
  resume() {
    const now = this.clock.now();
    for (const entry of this.entries.values()) {
      for (const lease of entry.leases)
        if (lease.deadline !== undefined && lease.deadline <= now) lease.cancel();
      if (entry.idleDeadline !== undefined && entry.idleDeadline <= now)
        this.expire(entry, entry.revision);
    }
  }

  async suspend(pluginId: string, stillNeeded?: () => boolean): Promise<boolean> {
    const entry = this.entries.get(pluginId);
    if (!entry || entry.closing || entry.leases.size || entry.state !== 'running') return false;
    const revision = entry.revision;
    const guards: string[] = [];
    if (await this.hooks.hasRunningJobs?.(pluginId)) guards.push('job');
    if (await this.hooks.hasActivePages?.(pluginId)) guards.push('page');
    if (entry.policy.keepAlive && (await this.hooks.isResidentApproved?.(pluginId)))
      guards.push('resident');
    if (await this.hooks.hasActivePlayback?.(pluginId)) guards.push('media');
    if (entry.revision !== revision || entry.state !== 'running' || entry.closing) return false;
    if (stillNeeded && !stillNeeded()) return false;
    if (guards.length) {
      this.refresh(pluginId);
      entry.guards = guards;
      return false;
    }
    this.invalidate(entry);
    entry.state = 'suspending';
    await this.stop(entry);
    return true;
  }

  private stop(entry: Entry): Promise<void> {
    if (entry.stopping) return entry.stopping;
    if (!entry.needsStop) return Promise.resolve();
    entry.stopping = Promise.resolve()
      .then(() => this.hooks.stop(entry.id))
      .then(
        () => {
          entry.needsStop = false;
          entry.state = 'suspended';
        },
        (error) => {
          entry.state = 'failed';
          throw error;
        }
      )
      .finally(() => {
        entry.stopping = undefined;
      });
    return entry.stopping;
  }

  markRecovered(pluginId: string) {
    const entry = this.entries.get(pluginId);
    if (!entry || entry.closing || entry.stopping || entry.state !== 'failed') return;
    entry.state = 'running';
    entry.needsStop = true;
    entry.activationCount++;
    entry.lastActivatedAt = this.clock.now();
    this.refresh(pluginId);
  }

  markStopped(pluginId: string) {
    const entry = this.entries.get(pluginId);
    if (!entry || entry.closing || entry.stopping) return;
    this.invalidate(entry);
    entry.state = 'failed';
    for (const lease of entry.leases) lease.cancel();
    entry.needsStop = false;
    entry.controller?.abort(new PluginApiError('TOOL_UNAVAILABLE', 'PLUGIN_RUNTIME_UNAVAILABLE'));
  }

  unregister(pluginId: string): Promise<void> {
    const entry = this.entries.get(pluginId);
    if (!entry) return Promise.resolve();
    if (entry.closing) return entry.closing;
    this.invalidate(entry);
    entry.closing = Promise.resolve()
      .then(async () => {
        await entry.starting?.catch((): void => {});
        await this.stop(entry);
        this.entries.delete(pluginId);
      })
      .catch((error) => {
        entry.closing = undefined;
        throw error;
      });
    for (const lease of entry.leases) lease.cancel();
    entry.controller?.abort(disabled());
    return entry.closing;
  }

  async dispose() {
    this.disposed = true;
    await Promise.all([...this.entries.keys()].map((id) => this.unregister(id)));
  }
}
