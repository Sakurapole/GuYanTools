/** Main process only. Neither a slot id nor a generation authorizes a plugin call. */
export interface PoolSlot {
  readonly id: string;
  readonly pid?: number;
}

export type Priority = 'foreground' | 'background';
export interface AcquireOptions {
  /** Opaque, non-sensitive installation/version key; never a path or worker-provided value. */
  version?: string;
  priority?: Priority;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Recheck package, workspace and authorization. Must survive worker generation changes. */
  isCurrent?: () => boolean;
}

export interface PoolLease {
  readonly slot: PoolSlot;
  readonly generation: number;
  readonly release: () => void;
}

export interface PoolLoad {
  cpuPercent?: number;
  privateMiB?: number;
  queueMs?: number;
  updatesPerSecond?: number;
}

export interface PoolContext {
  readonly pluginId: string;
  readonly version: string;
  readonly domain: string;
  readonly slot: PoolSlot;
  readonly generation: number;
  readonly priority: Priority;
}

export type WorkerFault = 'worker-exit' | 'timeout' | 'overload';
export interface PoolFailure extends PoolContext {
  readonly reason: WorkerFault | 'slot-exit' | 'unresponsive' | 'migration' | 'invalidated';
}

export type WorkerHealth = 'healthy' | 'idle' | 'sleeping' | 'blocked' | 'overload';
type MaybeAsync<T> = T | Promise<T>;
export interface PoolHooks {
  /** Abort startup and release partial resources before rejecting. */
  createSlot(id: string, domain: string, signal: AbortSignal): Promise<PoolSlot>;
  /** Resolve only after termination. Must be safe for an already-exited host. */
  close(slot: PoolSlot): MaybeAsync<void>;
  load?(slot: PoolSlot): PoolLoad;
  health?(slot: PoolSlot, signal: AbortSignal): MaybeAsync<boolean>;
  /** Passive host bookkeeping. Never send pings to idle or sleeping workers. */
  activity?(
    context: PoolContext
  ): 'idle' | 'sleeping' | { deadlineAt: number; lastProgressAt: number };
  /** Probe an active binding only. Report overload only for attributable worker costs. */
  workerHealth?(context: PoolContext, signal: AbortSignal): MaybeAsync<WorkerHealth>;
  throttle?(context: PoolContext): void;
  /** The activation manager owns suspension and releases its lease on success.
   * Recheck demand and the exact binding immediately before committing the stop. */
  canSuspend?(context: PoolContext): boolean;
  suspend?(context: PoolContext, current: () => boolean): Promise<boolean>;
  /** Synchronously fence identity and routes, then clean up leases, ports, tasks and media. */
  onFailure?(event: PoolFailure): MaybeAsync<void>;
  /** Must positively reauthorize this exact installation/workspace and confirm live demand. */
  canRecover?(event: PoolFailure, signal: AbortSignal): MaybeAsync<boolean>;
  /** Takes ownership of the new lease on success. Bind a fresh identity and subscriptions only.
   * Check signal before publishing. Never replay writes or resume media. */
  recover?(event: PoolFailure, lease: PoolLease, signal: AbortSignal): MaybeAsync<void>;
}

export interface PoolClock {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface PoolConfig {
  clock?: PoolClock;
  random?: () => number;
  maxSlots?: number;
  capacity?: number;
  softLimit?: number;
  queueLimit?: number;
  perPluginQueueLimit?: number;
  waitMs?: number;
  startupMs?: number;
  agingMs?: number;
  cooldownMs?: number;
  idleMs?: number;
  healthIntervalMs?: number;
  probeTimeoutMs?: number;
  progressTimeoutMs?: number;
  failureWindowMs?: number;
  maxRetries?: number;
  backoffMs?: number;
  maxBackoffMs?: number;
  recoveryConcurrency?: number;
  recoveryTimeoutMs?: number;
}

export type PoolErrorCode =
  | 'RUNTIME_BUSY'
  | 'RUNTIME_INCOMPATIBLE'
  | 'ISOLATION_UNAVAILABLE'
  | 'STALE_CONTEXT'
  | 'PERMISSION_DENIED';
export class PoolError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly code: PoolErrorCode,
    readonly reason: string
  ) {
    super(code + ': ' + reason);
    this.name = 'PoolError';
    this.retryable = code === 'RUNTIME_BUSY';
  }
}

export type ResolvedConfig = Required<PoolConfig>;
