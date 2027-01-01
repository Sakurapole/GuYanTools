import { isExecutableDomain } from './isolation';
import { bounded, configure, pressure, sample } from './policy';
import { RecoveryController } from './recovery';
import { PoolError } from './types';
import type {
  AcquireOptions,
  PoolConfig,
  PoolContext,
  PoolFailure,
  PoolHooks,
  PoolLease,
  PoolLoad,
  PoolSlot,
  Priority,
  ResolvedConfig,
  WorkerFault,
  WorkerHealth,
} from './types';

interface Slot {
  id: string;
  domain: string;
  phase: 'starting' | 'ready' | 'closing';
  handle?: PoolSlot;
  contexts: Set<Binding>;
  reserved: number;
  load: PoolLoad;
  startup: AbortController;
  timeout?: unknown;
  idle?: unknown;
  idleAt?: number;
  probe?: AbortController;
  scaledAt: number;
}

interface Binding {
  info: PoolContext;
  host: Slot;
  refs: number;
  health: WorkerHealth;
  probe?: AbortController;
  restore?: AbortController;
  current?: () => boolean;
}

interface Request {
  pluginId: string;
  domain: string;
  version: string;
  priority: Priority;
  since: number;
  options: AcquireOptions;
  resolve: (lease: PoolLease) => void;
  reject: (error: PoolError) => void;
  cleanup: () => void;
}

function authorized(check?: () => boolean): boolean {
  try {
    return !check || check() === true;
  } catch {
    return false;
  }
}

const busy = (reason: string) => new PoolError('RUNTIME_BUSY', reason);
const stale = () => new PoolError('STALE_CONTEXT', 'invalidated');
const size = (slot: Slot) => slot.contexts.size + slot.reserved;

/** One instance per application, shared by all windows and trust domains. */
export class RuntimePool {
  private readonly config: ResolvedConfig;
  private readonly recovery: RecoveryController;
  private readonly slots = new Map<string, Slot>();
  private readonly active = new Map<string, Binding>();
  private readonly waiting = new Set<Request>();
  private readonly fences = new Map<string, AbortController>();
  private readonly guards = new WeakMap<PoolFailure, () => boolean>();
  private readonly blocked = new Set<string>();
  private nextId = 0;
  private generation = 0;
  private disposed = false;
  private draining = false;
  private reclaimTimer?: unknown;
  private reclaiming = false;
  private healthTimer?: unknown;
  private readonly counters = {
    acquired: 0,
    queued: 0,
    expired: 0,
    cancelled: 0,
    rejected: 0,
    degraded: 0,
    startupFailures: 0,
    closeFailures: 0,
    workerFailures: 0,
    slotFailures: 0,
    migrations: 0,
    migrationFailures: 0,
    unsafeMigrations: 0,
    cleanupFailures: 0,
  };

  constructor(
    private readonly hooks: PoolHooks,
    options: PoolConfig = {}
  ) {
    this.config = configure(options);
    this.recovery = new RecoveryController(this.config, (event, signal) =>
      this.restore(event, signal)
    );
  }

  /** The host supplies an approved domain, never a renderer or manifest field.
   * Release only after termination (also on failed binding). A shared generation must
   * bind once; generation is a scheduler fence, not an execution credential. */
  acquire(pluginId: string, domain: string, options: AcquireOptions = {}): Promise<PoolLease> {
    return this.request(pluginId, domain, { ...options }, false);
  }

  private async request(
    pluginId: string,
    domain: string,
    options: AcquireOptions,
    recovery: boolean
  ): Promise<PoolLease> {
    const { clock, waitMs, queueLimit, perPluginQueueLimit } = this.config;
    const { signal, version = '', priority = 'background' } = options;
    const timeout = Math.min(options.timeoutMs ?? waitMs, waitMs);
    try {
      if (this.disposed || signal?.aborted || !pluginId.trim()) throw stale();
      if (!isExecutableDomain(domain))
        throw new PoolError('ISOLATION_UNAVAILABLE', 'unapproved-domain');
      if (this.blocked.has(pluginId)) throw new PoolError('PERMISSION_DENIED', 'cleanup-failed');
      if (this.fences.has(pluginId)) throw busy('revoking');
      if (!recovery) {
        const state = this.recovery.status(pluginId, version);
        if (state === 'quarantined') throw new PoolError('RUNTIME_INCOMPATIBLE', state);
        if (state || this.recovery.has(pluginId)) throw busy(state ?? 'recovering');
      }
      if (!Number.isFinite(timeout) || timeout <= 0) throw busy('wait-timeout');
      const same = [...this.waiting].filter((item) => item.pluginId === pluginId);
      if (same.some((item) => item.version !== version || item.domain !== domain)) throw stale();
      if (same.length >= perPluginQueueLimit || this.waiting.size >= queueLimit)
        throw busy('queue-full');
      return await new Promise<PoolLease>((resolve, reject) => {
        const item: Request = {
          pluginId,
          domain,
          version,
          priority,
          since: clock.now(),
          options,
          resolve,
          reject,
          cleanup: () => {
            clock.clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            this.waiting.delete(item);
            if (!this.waiting.size) this.cancelReclaim();
          },
        };
        const abort = () => {
          this.counters.cancelled++;
          this.reject(item, stale());
        };
        const timer = clock.setTimeout(() => {
          this.counters.expired++;
          this.reject(item, busy('wait-timeout'));
        }, timeout);
        signal?.addEventListener('abort', abort, { once: true });
        this.waiting.add(item);
        this.drain();
        if (this.waiting.has(item)) this.counters.queued++;
      });
    } catch (error) {
      this.counters.rejected++;
      throw error;
    }
  }

  private reject(item: Request, error: PoolError) {
    item.cleanup();
    item.reject(error);
    if (![...this.waiting].some((other) => other.domain === item.domain)) {
      for (const host of this.slots.values()) {
        if (host.domain === item.domain && host.phase === 'starting') void this.close(host);
      }
    }
  }

  private candidates(domain: string) {
    const hosts = [...this.slots.values()].filter(
      (host) =>
        host.domain === domain && host.phase === 'ready' && size(host) < this.config.capacity
    );
    for (const host of hosts) {
      try {
        host.load = sample(this.hooks.load?.(host.handle!));
      } catch {
        host.load = {};
      }
    }
    const score = (host: Slot) => size(host) / this.config.softLimit + pressure(host.load);
    return hosts.sort((a, b) => score(a) - score(b));
  }

  private drain(checkIdle = false) {
    if (this.draining || this.disposed) return;
    this.draining = true;
    try {
      const now = this.config.clock.now();
      const rank = (item: Request) =>
        item.since - (item.priority === 'foreground' ? this.config.agingMs : 0);
      for (const item of [...this.waiting].sort((a, b) => rank(a) - rank(b))) {
        const { pluginId, domain, version, options } = item;
        if (!this.waiting.has(item)) continue;
        const binding = this.active.get(pluginId);
        if (
          options.signal?.aborted ||
          !authorized(options.isCurrent) ||
          this.fences.has(pluginId) ||
          (binding &&
            (binding.info.version !== version ||
              binding.info.domain !== domain ||
              !authorized(binding.current)))
        ) {
          this.reject(item, stale());
          continue;
        }
        if (binding) {
          if (
            binding.health === 'blocked' ||
            binding.health === 'overload' ||
            binding.host.phase !== 'ready' ||
            binding.restore
          ) {
            this.reject(item, busy('throttled'));
          } else {
            if (binding.health === 'sleeping') binding.health = 'healthy';
            if (item.priority === 'foreground')
              binding.info = { ...binding.info, priority: item.priority };
            this.grant(item, binding);
          }
          continue;
        }
        const best = this.candidates(domain)[0];
        const all = [...this.slots.values()];
        const starting = all.some((host) => host.domain === domain && host.phase === 'starting');
        const cooled = !all.some(
          (host) => host.domain === domain && now - host.scaledAt < this.config.cooldownMs
        );
        const expand =
          !best || (cooled && (size(best) >= this.config.softLimit || pressure(best.load) >= 1));
        const cooling = this.recovery.hostBackoff(domain);
        if (cooling && !best) {
          this.reject(item, busy('host-backoff'));
          continue;
        }
        if (expand && !cooling && all.length < this.config.maxSlots) {
          if (!starting) this.start(item);
          continue;
        }
        if (!best) {
          // Empty foreign hosts must be destroyed, never relabelled or shared across domains.
          if (!starting && !all.some((host) => host.phase === 'closing')) {
            const empty = all.find(
              (host) =>
                !size(host) &&
                host.phase === 'ready' &&
                host.domain !== domain &&
                ![...this.waiting].some((other) => other.domain === host.domain)
            );
            if (empty) void this.close(empty);
            else if (item.priority === 'foreground' && this.hooks.suspend && !this.reclaiming) {
              if (checkIdle) {
                checkIdle = false;
                this.reclaimIdle(item, all);
              } else this.scheduleReclaim();
            }
          }
          continue;
        }
        this.grant(item, this.bind(best, item, options.isCurrent));
      }
    } finally {
      this.draining = false;
    }
  }

  private cancelReclaim() {
    if (this.reclaimTimer === undefined) return;
    this.config.clock.clearTimeout(this.reclaimTimer);
    this.reclaimTimer = undefined;
  }

  // Navigation can queue a new page just before the old surface releases its lease.
  // Only recheck while a foreground request is actually blocked on capacity.
  private scheduleReclaim() {
    if (this.reclaimTimer !== undefined || this.disposed) return;
    this.reclaimTimer = this.config.clock.setTimeout(() => {
      this.reclaimTimer = undefined;
      this.drain(true);
    }, 200);
  }

  private reclaimIdle(item: Request, slots: Slot[]) {
    const idle = (binding: Binding) =>
      binding.refs === 1 &&
      !binding.restore &&
      (binding.health === 'healthy' || binding.health === 'idle') &&
      this.hooks.canSuspend?.(binding.info) === true;
    // A foreign slot helps only if every occupant can sleep. Never evict an idle
    // neighbour of a protected worker just to leave the requester still blocked.
    const eligible = (slot: Slot) =>
      slot.phase === 'ready' &&
      !slot.reserved &&
      slot.contexts.size > 0 &&
      (slot.domain === item.domain ||
        (![...this.waiting].some((other) => other.domain === slot.domain) &&
          [...slot.contexts].every(idle)));
    for (const slot of slots.sort((a, b) => size(a) - size(b))) {
      if (!eligible(slot)) continue;
      const binding = [...slot.contexts].find(idle);
      if (!binding) continue;
      const { info } = binding;
      const current = () =>
        this.waiting.has(item) &&
        authorized(item.options.isCurrent) &&
        this.active.get(info.pluginId) === binding &&
        this.slots.size === this.config.maxSlots &&
        ![...this.slots.values()].some(
          (other) =>
            other.phase === 'closing' ||
            !size(other) ||
            (other.domain === item.domain && size(other) < this.config.capacity)
        ) &&
        eligible(slot) &&
        idle(binding);
      this.reclaiming = true;
      void this.hooks.suspend!(info, current)
        .catch(() => false)
        .finally(() => {
          this.reclaiming = false;
          this.drain();
        });
      return;
    }
    this.scheduleReclaim();
  }

  private bind(
    host: Slot,
    source: Pick<PoolContext, 'domain' | 'pluginId' | 'version' | 'priority'>,
    current?: () => boolean
  ): Binding {
    this.cancelIdle(host);
    const { pluginId, domain, version, priority } = source;
    const info = {
      pluginId,
      domain,
      version,
      priority,
      slot: host.handle!,
      generation: ++this.generation,
    };
    const binding: Binding = { host, info, current, refs: 0, health: 'healthy' };
    this.active.set(pluginId, binding);
    host.contexts.add(binding);
    this.scheduleHealth();
    return binding;
  }

  private grant(item: Request, binding: Binding) {
    item.cleanup();
    this.counters.acquired++;
    item.resolve(this.lease(binding));
  }

  private lease(binding: Binding): PoolLease {
    binding.refs++;
    const { slot, generation, pluginId } = binding.info;
    let released = false;
    return {
      slot,
      generation,
      release: () => {
        if (released || this.active.get(pluginId) !== binding) return;
        released = true;
        if (--binding.refs === 0) {
          this.detach(binding);
          this.drain();
        }
      },
    };
  }

  private detach(binding: Binding) {
    this.active.delete(binding.info.pluginId);
    binding.host.contexts.delete(binding);
    binding.probe?.abort();
    binding.restore?.abort();
    this.idle(binding.host);
    if (!this.active.size && this.healthTimer !== undefined) {
      this.config.clock.clearTimeout(this.healthTimer);
      this.healthTimer = undefined;
    }
  }

  private start(owner: Request) {
    const { clock, startupMs } = this.config;
    const id = 'pool-' + ++this.nextId;
    const host: Slot = {
      id,
      domain: owner.domain,
      phase: 'starting',
      contexts: new Set(),
      reserved: 0,
      load: {},
      startup: new AbortController(),
      scaledAt: this.slots.size ? clock.now() : -Infinity,
    };
    this.slots.set(id, host); // Count pending and closing transports against the same hard limit.
    const fail = (reason: string) => {
      if (host.phase !== 'starting') return;
      host.phase = 'closing';
      this.counters.startupFailures++;
      host.startup.abort();
      for (const item of this.waiting) {
        if (item.domain === owner.domain && item.pluginId === owner.pluginId)
          this.reject(item, busy(reason));
      }
    };
    host.timeout = clock.setTimeout(() => {
      fail('startup-timeout');
      this.drain();
    }, startupMs);
    void Promise.resolve()
      .then(() => {
        host.startup.signal.throwIfAborted();
        return this.hooks.createSlot(id, host.domain, host.startup.signal);
      })
      .then(
        (handle) => {
          clock.clearTimeout(host.timeout);
          host.handle = handle;
          if (handle.id !== id || host.phase !== 'starting' || this.disposed) {
            fail('invalid-slot');
            void this.close(host);
            return;
          }
          host.phase = 'ready';
          this.drain();
          this.idle(host);
        },
        () => {
          clock.clearTimeout(host.timeout);
          fail('startup-failed');
          this.slots.delete(id);
          this.drain();
        }
      );
  }

  private cancelIdle(host: Slot) {
    if (host.idle !== undefined) this.config.clock.clearTimeout(host.idle);
    host.idle = host.idleAt = undefined;
  }

  private idle(host: Slot) {
    if (size(host) || host.phase !== 'ready' || host.idle !== undefined) return;
    host.probe?.abort();
    host.probe = undefined;
    const { clock, idleMs } = this.config;
    host.idleAt = clock.now() + idleMs;
    host.idle = clock.setTimeout(() => {
      if (!size(host)) void this.close(host);
    }, idleMs);
  }

  private async close(host: Slot) {
    host.phase = 'closing';
    this.cancelIdle(host);
    host.probe?.abort();
    if (host.timeout !== undefined) this.config.clock.clearTimeout(host.timeout);
    if (!host.handle) {
      host.startup.abort();
      return; // Late startup resolves through close above.
    }
    try {
      const closing = this.hooks.close(host.handle);
      if (closing) {
        const finished = closing.then(() => {
          this.slots.delete(host.id);
          this.drain();
        });
        await bounded(
          this.config,
          this.config.recoveryTimeoutMs,
          new AbortController(),
          () => finished
        );
        return;
      }
      this.slots.delete(host.id);
    } catch {
      // Never spend the same physical slot twice when termination is uncertain.
      this.counters.closeFailures++;
    }
    // Even a synchronous close may happen inside drain; resume the queue after unwinding.
    if (this.draining) void Promise.resolve().then(() => this.drain());
    else this.drain();
  }

  async memoryPressure() {
    const empty = [...this.slots.values()].filter((host) => host.phase === 'ready' && !size(host));
    await Promise.all(empty.map((host) => this.close(host)));
  }

  private scheduleHealth() {
    const { healthIntervalMs, clock } = this.config;
    if (
      this.disposed ||
      !this.active.size ||
      this.healthTimer !== undefined ||
      !healthIntervalMs ||
      !(this.hooks.health || this.hooks.workerHealth || this.hooks.activity)
    )
      return;
    this.healthTimer = clock.setTimeout(() => {
      this.healthTimer = undefined;
      void this.checkHealth().finally(() => this.scheduleHealth());
    }, healthIntervalMs);
  }

  async checkHealth() {
    await Promise.all(
      [...this.slots.values()].map(async (host) => {
        if (host.phase !== 'ready' || !host.contexts.size || host.probe) return;
        const controller = (host.probe = new AbortController());
        try {
          if (this.hooks.health) {
            const healthy = await bounded(
              this.config,
              this.config.probeTimeoutMs,
              controller,
              (signal) => this.hooks.health!(host.handle!, signal)
            ).catch(() => false);
            if (
              !healthy &&
              host.probe === controller &&
              host.phase === 'ready' &&
              host.contexts.size
            ) {
              await this.slotFailed(host.id, 'unresponsive');
              return;
            }
          }
          if ((this.hooks.workerHealth || this.hooks.activity) && !controller.signal.aborted) {
            await Promise.all([...host.contexts].map((binding) => this.probeWorker(binding)));
          }
        } finally {
          if (host.probe === controller) host.probe = undefined;
        }
      })
    );
  }

  private async progress(info: PoolContext, controller: AbortController): Promise<WorkerHealth> {
    const activity = this.hooks.activity?.(info);
    if (activity === 'idle' || activity === 'sleeping') return activity;
    if (activity) {
      const now = this.config.clock.now();
      if (
        now >= activity.deadlineAt ||
        now - activity.lastProgressAt >= this.config.progressTimeoutMs
      )
        return 'blocked';
    }
    if (!this.hooks.workerHealth) return 'healthy';
    return bounded(this.config, this.config.probeTimeoutMs, controller, (signal) =>
      this.hooks.workerHealth!(info, signal)
    );
  }

  private async probeWorker(binding: Binding) {
    if (binding.probe || binding.restore || binding.health === 'sleeping') return;
    if (!authorized(binding.current)) {
      await this.invalidate(binding.info.pluginId);
      return;
    }
    const { pluginId, generation } = binding.info;
    const controller = (binding.probe = new AbortController());
    const state = await this.progress(binding.info, controller).catch(() => 'blocked' as const);
    binding.probe = undefined;
    if (this.active.get(pluginId) !== binding) return;
    const previouslyThrottled = binding.health === 'blocked' || binding.health === 'overload';
    binding.health = state;
    if (state === 'blocked' || state === 'overload') {
      if (!previouslyThrottled) {
        this.counters.degraded++;
        try {
          this.hooks.throttle?.(binding.info);
        } catch {
          /* Recheck on the next probe. */
        }
      } else
        await this.workerFailed(pluginId, generation, state === 'blocked' ? 'timeout' : 'overload');
    }
  }

  private get recoverable() {
    return !!(this.hooks.onFailure && this.hooks.canRecover && this.hooks.recover);
  }

  private async revoke(binding: Binding, event: PoolFailure, fence: AbortController) {
    const { pluginId } = event;
    this.fences.set(pluginId, fence);
    // Hold the capacity until the transport confirms termination. No new route before cleanup.
    binding.host.reserved++;
    this.detach(binding);
    for (const item of this.waiting) if (item.pluginId === pluginId) this.reject(item, stale());
    try {
      // Call synchronously so transport fencing precedes any asynchronous teardown.
      const cleanup = this.hooks.onFailure?.(event);
      if (cleanup)
        await bounded(
          this.config,
          this.config.recoveryTimeoutMs,
          new AbortController(),
          () => cleanup
        );
      return !this.disposed && !fence.signal.aborted;
    } catch {
      this.counters.cleanupFailures++;
      this.blocked.add(pluginId);
      return false;
    } finally {
      // If teardown failed, do not promise that capacity to a new worker.
      if (!this.blocked.has(pluginId)) binding.host.reserved--;
      this.idle(binding.host);
      this.drain();
    }
  }

  private async retire(binding: Binding, reason: PoolFailure['reason'], retry: boolean) {
    const event = { ...binding.info, reason };
    const fence = new AbortController();
    if (retry && reason !== 'slot-exit' && reason !== 'unresponsive') this.recovery.record(event);
    if (binding.current) this.guards.set(event, binding.current);
    const cleanup = this.revoke(binding, event, fence);
    if (retry) this.recovery.cancel(event.pluginId);
    const clean = await cleanup;
    this.fences.delete(event.pluginId);
    if (
      clean &&
      !fence.signal.aborted &&
      retry &&
      this.recoverable &&
      binding.health !== 'sleeping'
    ) {
      this.recovery.enqueue(event);
    }
  }

  /** For rejecting stale host callbacks, not a substitute for the execution identity guard. */
  isCurrent(pluginId: string, generation: number) {
    const binding = this.active.get(pluginId);
    return (
      !!binding &&
      binding.info.generation === generation &&
      binding.host.phase === 'ready' &&
      authorized(binding.current) &&
      !this.disposed
    );
  }

  async workerFailed(pluginId: string, generation: number, reason: WorkerFault = 'worker-exit') {
    const binding = this.active.get(pluginId);
    if (!binding || binding.info.generation !== generation) return;
    this.counters.workerFailures++;
    await this.retire(binding, reason, true);
  }

  async slotFailed(id: string, reason: 'slot-exit' | 'unresponsive' = 'slot-exit') {
    const host = this.slots.get(id);
    if (!host || host.phase === 'closing') return;
    this.counters.slotFailures++;
    this.recovery.recordHost(host.domain, reason);
    const starting = host.phase === 'starting';
    host.phase = 'closing';
    if (starting) {
      for (const item of this.waiting)
        if (item.domain === host.domain) this.reject(item, busy('startup-failed'));
    }
    const cleanup = [...host.contexts].map((binding) => this.retire(binding, reason, true));
    await Promise.all([...cleanup, this.close(host)]);
  }

  async invalidate(pluginId: string) {
    this.fences.get(pluginId)?.abort();
    for (const item of this.waiting) if (item.pluginId === pluginId) this.reject(item, stale());
    const binding = this.active.get(pluginId);
    const cleanup = binding && this.retire(binding, 'invalidated', false);
    this.recovery.cancel(pluginId);
    await cleanup;
  }

  manualRetry(pluginId: string, version = '') {
    if (
      this.disposed ||
      this.active.has(pluginId) ||
      this.fences.has(pluginId) ||
      this.blocked.has(pluginId)
    )
      return false;
    return this.recovery.reset(pluginId, version);
  }

  private async restore(event: PoolFailure, signal: AbortSignal) {
    const isCurrent = this.guards.get(event);
    if (
      this.disposed ||
      this.blocked.has(event.pluginId) ||
      !authorized(isCurrent) ||
      (await this.hooks.canRecover!(event, signal)) !== true ||
      signal.aborted ||
      !authorized(isCurrent)
    )
      return false;
    const lease = await this.request(
      event.pluginId,
      event.domain,
      { version: event.version, priority: event.priority, signal, isCurrent },
      true
    );
    return this.publish(event, lease, signal);
  }

  private async publish(event: PoolFailure, lease: PoolLease, signal: AbortSignal) {
    const binding = this.active.get(event.pluginId);
    if (!binding || binding.info.generation !== lease.generation || signal.aborted) {
      lease.release();
      return false;
    }
    const controller = (binding.restore = new AbortController());
    const cancel = () => {
      controller.abort();
      if (this.active.get(event.pluginId) === binding)
        void this.retire(binding, 'invalidated', false);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      // Queueing or stopping the old generation can outlive a grant revision.
      if (
        (await this.hooks.canRecover!(event, controller.signal)) !== true ||
        controller.signal.aborted ||
        !authorized(binding.current)
      ) {
        lease.release();
        return false;
      }
      await this.hooks.recover!(event, lease, controller.signal);
      if (this.active.get(event.pluginId) === binding && !authorized(binding.current)) {
        await this.retire(binding, 'invalidated', false);
        return false;
      }
      return !controller.signal.aborted && this.active.get(event.pluginId) === binding;
    } catch (error) {
      if (this.active.get(event.pluginId) === binding) {
        binding.restore = undefined;
        // Fence a partially published replacement before allowing another attempt.
        const fence = new AbortController();
        const ok = await this.revoke(binding, { ...binding.info, reason: 'invalidated' }, fence);
        this.fences.delete(event.pluginId);
        if (!ok || fence.signal.aborted) return false;
      }
      throw error;
    } finally {
      signal.removeEventListener('abort', cancel);
      binding.restore = undefined;
    }
  }

  /** A host safe-point tick can move at most one generation. Consolidate light
   * slots, or shed load if the destination is measurably less busy. */
  async rebalance(freezeIfSafe: (context: PoolContext) => boolean): Promise<boolean> {
    const { softLimit, cooldownMs, clock } = this.config;
    const hosts = [...this.slots.values()].filter(
      (host) => host.phase === 'ready' && host.contexts.size
    );
    for (const source of hosts.sort((a, b) => size(a) - size(b))) {
      const target = this.candidates(source.domain).find((other) => other !== source);
      if (!target || clock.now() - Math.max(source.scaledAt, target.scaledAt) < cooldownMs)
        continue;
      try {
        source.load = sample(this.hooks.load?.(source.handle!));
      } catch {
        source.load = {};
      }
      const consolidate =
        size(target) >= size(source) &&
        size(source) + size(target) <= softLimit &&
        pressure(target.load) < 1;
      const shed =
        pressure(source.load) >= 1 && pressure(source.load) - pressure(target.load) >= 0.5;
      if (!consolidate && !shed) continue;
      for (const binding of source.contexts) {
        if (binding.refs !== 1 || binding.restore || binding.health === 'sleeping') continue;
        return this.migrate(binding.info.pluginId, binding.info.generation, freezeIfSafe);
      }
    }
    return false;
  }

  /** Safe-point callback must synchronously freeze admissions only if there is no
   * write, playback or uninterruptible task. The source is never resumed after fencing. */
  async migrate(
    pluginId: string,
    generation: number,
    freezeIfSafe: (context: PoolContext) => boolean
  ): Promise<boolean> {
    const binding = this.active.get(pluginId);
    if (
      !binding ||
      binding.info.generation !== generation ||
      binding.host.phase !== 'ready' ||
      binding.refs !== 1 ||
      binding.restore ||
      binding.health === 'sleeping' ||
      !this.recoverable ||
      this.fences.has(pluginId) ||
      this.recovery.has(pluginId)
    )
      return false;
    const now = this.config.clock.now();
    const source = binding.host;
    const target = this.candidates(source.domain).find((host) => host !== source);
    if (!target || now - Math.max(source.scaledAt, target.scaledAt) < this.config.cooldownMs)
      return false;
    this.cancelIdle(target);
    target.reserved++;
    let reserved = true;
    const fence = new AbortController();
    try {
      if (
        !authorized(binding.current) ||
        freezeIfSafe(binding.info) !== true ||
        !this.isCurrent(pluginId, generation)
      ) {
        this.counters.unsafeMigrations++;
        this.hooks.throttle?.(binding.info);
        return false;
      }
      const event: PoolFailure = { ...binding.info, reason: 'migration' };
      source.scaledAt = target.scaledAt = now;
      if (
        !(await this.revoke(binding, event, fence)) ||
        fence.signal.aborted ||
        target.phase !== 'ready' ||
        !authorized(binding.current)
      ) {
        this.counters.migrationFailures++;
        return false;
      }
      target.reserved--;
      reserved = false;
      const lease = this.lease(this.bind(target, event, binding.current));
      const ok = await bounded(this.config, this.config.recoveryTimeoutMs, fence, (signal) => {
        // Keep the admission fence through the microtask that starts publication.
        if (this.fences.get(pluginId) !== fence) return false;
        this.fences.delete(pluginId);
        return this.publish(event, lease, signal);
      });
      if (ok) this.counters.migrations++;
      else this.counters.migrationFailures++;
      return ok;
    } catch {
      this.counters.migrationFailures++;
      return false;
    } finally {
      if (this.fences.get(pluginId) === fence) this.fences.delete(pluginId);
      if (reserved) target.reserved--;
      this.idle(target);
      this.drain();
    }
  }

  diagnostics() {
    const now = this.config.clock.now();
    return {
      ...this.counters,
      blocked: [...this.blocked],
      waiting: this.waiting.size,
      active: this.active.size,
      queue: [...this.waiting].map((item) => ({
        pluginId: item.pluginId,
        priority: item.priority,
        waitMs: now - item.since,
        reason: [...this.slots.values()].some(
          (host) => host.domain === item.domain && host.phase === 'starting'
        )
          ? 'startup'
          : 'capacity',
      })),
      slots: [...this.slots.values()].map((host) => ({
        id: host.id,
        ...(host.domain.startsWith('L2:') ? { isolation: 'L2' as 'L1' | 'L2' } : {}),
        ...(host.handle?.pid ? { pid: host.handle.pid } : {}),
        phase: host.phase,
        reserved: host.reserved,
        active: host.contexts.size,
        idleAt: host.idleAt,
        load: { ...host.load },
        contexts: [...host.contexts].map(({ info, health, refs }) => ({
          pluginId: info.pluginId,
          generation: info.generation,
          health,
          refs,
        })),
      })),
      recovery: this.recovery.diagnostics(),
    };
  }

  async dispose() {
    this.disposed = true;
    this.cancelReclaim();
    for (const fence of this.fences.values()) fence.abort();
    for (const item of this.waiting) this.reject(item, stale());
    const cleanup = [...this.active.values()].map((binding) =>
      this.retire(binding, 'invalidated', false)
    );
    this.recovery.dispose();
    const hosts = [...this.slots.values()].filter((host) => host.phase !== 'closing');
    await Promise.all([...cleanup, ...hosts.map((host) => this.close(host))]);
  }
}
