export type PluginRuntimeStatus =
  | 'registered'
  | 'queued'
  | 'restricted'
  | 'running'
  | 'idle'
  | 'activating'
  | 'suspending'
  | 'suspended'
  | 'disabled'
  | 'error';

/** Live Remote UI counters only. Never include session handles, trees or inputs. */
export interface RemoteSessionMetrics {
  instanceId: string;
  visible: boolean;
  /** Mount request to first acknowledged render, including worker activation. */
  firstFrameMs?: number;
  nodeCount: number;
  /** Cumulative UTF-8 JSON bytes of forwarded snapshots and patches. */
  bytes: number;
  snapshots: number;
  patches: number;
  resyncs: number;
  discarded: number;
}

/** Host-defined categories only: never expose lease owners, event targets or raw reasons. */
export type RuntimeBlocker =
  | 'interaction'
  | 'visible'
  | 'command'
  | 'capability'
  | 'background'
  | 'media'
  | 'resident'
  | 'job'
  | 'page'
  | 'widget'
  | 'other';
export interface RuntimeActivationMetrics {
  activationCount?: number;
  lastWake?: 'manual' | 'onStartup' | 'onPage' | 'onWidgetVisible' | 'onCommand' | 'onEvent';
  idle?: boolean;
  idleDeadline?: number;
  leases?: number;
  leaseDetails: { reason: RuntimeBlocker; createdAt: number; deadline?: number }[];
  blockers: RuntimeBlocker[];
}

export interface RuntimePoolMembership {
  contexts: {
    slotId: string;
    generation: number;
    health: 'healthy' | 'idle' | 'sleeping' | 'blocked' | 'overload';
    refs: number;
  }[];
  queue: {
    priority: 'foreground' | 'background';
    reason: 'startup' | 'capacity';
    waitMs: number;
  }[];
  blocked: boolean;
  recovery?: {
    reason:
      | 'worker-exit'
      | 'timeout'
      | 'overload'
      | 'slot-exit'
      | 'unresponsive'
      | 'migration'
      | 'invalidated';
    failures: number;
    nextAt?: number;
    quarantined: boolean;
  };
}

export interface RuntimeProcessUsage {
  cpuPercent?: number;
  workingSetKiB?: number;
  privateKiB?: number;
}

/** Physical measurements live in one list per sample, never in each slot or tenant. */
export interface RuntimeInfrastructureMetrics {
  /** Totals of distinct pool/playback PIDs; missing measurements remain unknown. */
  totals: RuntimeProcessUsage & { partial: boolean };
  processes: (RuntimeProcessUsage & {
    pid: number;
    pooled: boolean;
    playback: boolean;
    pluginCount: number;
  })[];
  pool?: {
    active: number;
    waiting: number;
    rejected: number;
    expired: number;
    migrations: number;
    migrationFailures: number;
    workerFailures: number;
    slotFailures: number;
    slots: {
      id: string;
      pid?: number;
      phase: 'starting' | 'ready' | 'closing';
      isolation?: 'L1' | 'L2';
      pluginCount: number;
      active: number;
      reserved: number;
      idleAt?: number;
      /** Scheduler load samples may be older than app metrics. Never sum these across slots. */
      loadCpuPercent?: number;
      loadPrivateMiB?: number;
      queueMs?: number;
      updatesPerSecond?: number;
    }[];
    recovery: {
      pending: number;
      running: number;
      retries: number;
      recovered: number;
      denied: number;
      failed: number;
      quarantined: number;
      hostFailures: {
        reason: 'slot-exit' | 'unresponsive';
        failures: number;
        nextAt: number;
        autoRecoveryStopped: boolean;
      }[];
    };
  };
}

export interface PluginRuntimeMetrics extends RuntimeProcessUsage {
  pluginId: string;
  displayName?: string;
  pids?: number[];
  startedOnStartup?: boolean;
  nativeState?: import('./native_runtime').NativeRuntimeState;
  childProcessCount?: number;
  status: PluginRuntimeStatus;
  /** Unix timestamps in milliseconds. */
  sampledAt: number;
  lastActivatedAt?: number;
  lastError?: string;
  runtimeCount: number;
  /** Logical cards, separate from runtimes and processes. Details may be capped. */
  remoteSessionCount: number;
  remoteSessions: RemoteSessionMetrics[];
  processCount: number;
  /** Included in processCount but excluded from CPU and memory totals. */
  sharedProcessCount: number;
  /** Per-plugin playback or buffering, independent of shared output PID and idle blockers. */
  activePlayback?: boolean;
  activation?: RuntimeActivationMetrics;
  pool?: RuntimePoolMembership;
  /** Present on the first row only. Does not belong to that plugin. */
  infrastructure?: RuntimeInfrastructureMetrics;
  partial: boolean;
  /** Whether the current lifecycle state supports the suspend or resume action. */
  canToggleSuspension: boolean;
}

/** Shell only. This interface is never exposed through the plugin preload. */
export interface PluginRuntimeMetricsApi {
  listPluginRuntimeMetrics: () => Promise<PluginRuntimeMetrics[]>;
  setPluginSuspended: (pluginId: string, suspended: boolean) => Promise<void>;
  /** Only hosts that authorize and implement these actions should expose them. */
  stopPluginPlayback?: (pluginId: string) => Promise<void>;
  retryPluginRuntime?: (pluginId: string) => Promise<void>;
}
