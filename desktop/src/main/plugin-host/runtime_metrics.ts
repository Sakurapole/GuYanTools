import { app, webContents } from 'electron';
import type { InstalledPluginRecord, PluginHostRuntimeMetrics } from '@/contracts/plugin_host';
import type { NativeRuntimeHandleSummary } from '@/contracts/native_runtime';
import type {
  PluginRuntimeStatus,
  RemoteSessionMetrics,
  RuntimeActivationMetrics,
  RuntimeBlocker,
  RuntimeInfrastructureMetrics,
  RuntimePoolMembership,
  RuntimeProcessUsage,
} from '@/contracts/plugin_runtime_metrics';
import type { PluginActivationSnapshot } from './activation_manager';
import type { RuntimePool } from './pool/runtime_pool';

type RecordSummary = Pick<InstalledPluginRecord, 'enabled' | 'status' | 'error'> & {
  manifest: { id: string; displayName?: string; version?: string; workerRuntime?: string };
};
type Activation = Pick<PluginActivationSnapshot, 'state'> &
  Partial<PluginActivationSnapshot> & { lastError?: string };
type Snapshot = ReturnType<RuntimePool['diagnostics']>;
// The router may enrich empty slots with host facts. Never expose the isolation domain.
type PoolStats = Omit<Snapshot, 'slots'> & {
  slots: readonly (Snapshot['slots'][number] & { pid?: number; isolation?: 'L1' | 'L2' })[];
};

export interface PluginRuntimeMetricsSource {
  records: readonly RecordSummary[];
  getRuntimeContext: (webContentsId: number) => { pluginId: string } | null | undefined;
  getRemoteSessionCount?: (pluginId: string) => number;
  getRemoteSessions?: (pluginId: string) => RemoteSessionMetrics[];
  getActivation?: (pluginId: string) => Activation | undefined;
  nativeRuntimes?: readonly NativeRuntimeHandleSummary[];
  children?: readonly { pluginId: string; pid: number }[];
  externalUsage?: ReadonlyMap<number, RuntimeProcessUsage>;
  appMetrics?: readonly Electron.ProcessMetric[];
  mediaReaderPid?: number;
  /** One logical runtime per item. Old utility inventory had no kind or runtimeId. */
  additionalProcesses?: readonly {
    pluginId: string;
    pid?: number;
    runtimeId?: number;
    kind?: 'pooled' | 'utility' | 'page' | 'widget' | 'worker';
  }[];
  poolStats?: PoolStats;
  playbackPid?: number;
  hasActivePlayback?: (pluginId: string) => boolean;
}

function measurement(value?: number) {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function validPid(pid: unknown): pid is number {
  return typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0;
}
function usage(sample?: Electron.ProcessMetric): RuntimeProcessUsage {
  return {
    cpuPercent: measurement(sample?.cpu?.percentCPUUsage),
    workingSetKiB: measurement(sample?.memory?.workingSetSize),
    privateKiB: measurement(sample?.memory?.privateBytes),
  };
}
function totals(readings: RuntimeProcessUsage[], partial: boolean) {
  const result: RuntimeProcessUsage = {
    cpuPercent: undefined,
    workingSetKiB: undefined,
    privateKiB: undefined,
  };
  for (const reading of readings) {
    for (const field of ['cpuPercent', 'workingSetKiB', 'privateKiB'] as const) {
      const value = reading[field];
      if (value !== undefined) result[field] = (result[field] ?? 0) + value;
      else if (field !== 'privateKiB') partial = true;
    }
  }
  // Private memory is platform-specific. Do not report a subset as the total.
  if (readings.some((item) => item.privateKiB === undefined)) result.privateKiB = undefined;
  return { ...result, partial };
}

function blocker(reason: string, fallback: RuntimeBlocker = 'other'): RuntimeBlocker {
  switch (reason) {
    case 'page':
    case 'widget':
    case 'job':
    case 'resident':
    case 'media':
    case 'visible':
    case 'command':
    case 'capability':
    case 'background':
    case 'interaction':
      return reason;
    case 'playback':
      return 'media';
    default:
      return fallback;
  }
}
function activationMetrics(activity: Activation): RuntimeActivationMetrics {
  const trigger = activity.lastEvent?.split(':', 1)[0];
  const leaseDetails = (activity.leaseDetails ?? []).map(
    ({ kind, reason, createdAt, deadline }) => ({
      reason: blocker(reason, blocker(kind)),
      createdAt,
      deadline: measurement(deadline),
    })
  );
  const blockers = new Set(leaseDetails.map((lease) => lease.reason));
  const leaseReasons = new Set(activity.leaseDetails?.map((lease) => lease.reason));
  for (const reason of activity.blockers ?? []) {
    if (!leaseReasons.has(reason)) blockers.add(blocker(reason));
  }
  return {
    activationCount: measurement(activity.activationCount),
    lastWake:
      trigger === 'manual' ||
      trigger === 'onStartup' ||
      trigger === 'onCommand' ||
      trigger === 'onPage' ||
      trigger === 'onWidgetVisible' ||
      trigger === 'onEvent'
        ? trigger
        : undefined,
    leases: measurement(activity.leases) ?? activity.leaseDetails?.length,
    idle: activity.idle,
    idleDeadline: measurement(activity.idleDeadline),
    leaseDetails,
    blockers: [...blockers],
  };
}

function poolMetrics(
  stats: PoolStats,
  pids: Map<string, Set<number>>,
  members: Map<string, RuntimePoolMembership>,
  records: readonly RecordSummary[]
): RuntimeInfrastructureMetrics['pool'] {
  function membership(id: string) {
    let item = members.get(id);
    if (!item) {
      item = { contexts: [], queue: [], blocked: false };
      members.set(id, item);
    }
    return item;
  }
  for (const id of stats.blocked) membership(id).blocked = true;
  for (const { pluginId, priority, reason, waitMs } of stats.queue) {
    membership(pluginId).queue.push({
      priority,
      reason: reason === 'startup' ? 'startup' : 'capacity',
      waitMs,
    });
  }
  const { recovery } = stats;
  const versions = new Map(records.map(({ manifest }) => [manifest.id, manifest.version]));
  for (const { pluginId, version, reason, failures, nextAt, quarantined } of recovery.failures) {
    // History may outlive an upgrade. Never expose an installation/version key to the UI.
    if (version && versions.get(pluginId) && version !== versions.get(pluginId)) continue;
    membership(pluginId).recovery = { reason, failures, nextAt: measurement(nextAt), quarantined };
  }
  const slots = stats.slots.map((slot) => {
    const plugins = new Set<string>();
    const candidates = new Set<number>();
    for (const { pluginId, generation, health, refs } of slot.contexts) {
      plugins.add(pluginId);
      for (const pid of pids.get(pluginId) ?? []) candidates.add(pid);
      membership(pluginId).contexts.push({ slotId: slot.id, generation, health, refs });
    }
    // During migration two PIDs can be reported for a tenant. Do not guess by array order.
    const pid = validPid(slot.pid)
      ? slot.pid
      : candidates.size === 1
        ? [...candidates][0]
        : undefined;
    return {
      id: slot.id,
      phase: slot.phase,
      isolation: slot.isolation,
      pid,
      pluginCount: plugins.size,
      active: slot.active,
      reserved: slot.reserved,
      idleAt: measurement(slot.idleAt),
      loadCpuPercent: measurement(slot.load.cpuPercent),
      loadPrivateMiB: measurement(slot.load.privateMiB),
      queueMs: measurement(slot.load.queueMs),
      updatesPerSecond: measurement(slot.load.updatesPerSecond),
    };
  });
  return {
    active: stats.active,
    waiting: stats.waiting,
    rejected: stats.rejected,
    expired: stats.expired,
    migrations: stats.migrations,
    migrationFailures: stats.migrationFailures,
    workerFailures: stats.workerFailures,
    slotFailures: stats.slotFailures,
    slots,
    recovery: {
      pending: recovery.pending,
      running: recovery.running,
      retries: recovery.retries,
      recovered: recovery.recovered,
      denied: recovery.denied,
      failed: recovery.failed,
      quarantined: recovery.quarantined,
      hostFailures: recovery.hostFailures.flatMap(
        ({ reason, failures, nextAt, autoRecoveryStopped }) =>
          reason === 'slot-exit' || reason === 'unresponsive'
            ? [{ reason, failures, nextAt, autoRecoveryStopped }]
            : []
      ),
    },
  };
}

/** One on-demand app snapshot. No retained WebContents, process handles or polling. */
export function samplePluginRuntimeMetrics(
  source: PluginRuntimeMetricsSource
): PluginHostRuntimeMetrics[] {
  const sampledAt = Date.now();
  const owners = new Map<string, { count: number; pids: Set<number>; missing: boolean }>();
  const processes = new Map<number, Set<string | undefined>>();
  const pooled = new Map<string, Set<number>>();
  const poolPids = new Set<number>();
  function observe(pluginId: string | undefined, pid?: number, countRuntime = true) {
    if (validPid(pid)) {
      // An unregistered shell view sharing this PID also rules out exclusive attribution.
      const users = processes.get(pid) ?? new Set<string | undefined>();
      users.add(pluginId);
      processes.set(pid, users);
    }
    if (!pluginId) return;
    const owner = owners.get(pluginId) ?? { count: 0, pids: new Set<number>(), missing: false };
    if (countRuntime) owner.count++;
    if (validPid(pid)) owner.pids.add(pid);
    else owner.missing = true;
    owners.set(pluginId, owner);
  }
  const native = new Map(
    (source.nativeRuntimes ?? [])
      .filter((runtime) => !['stopped', 'crashed', 'disabled', 'draining'].includes(runtime.state))
      .map((runtime) => [runtime.pluginId, runtime])
  );
  for (const { pluginId, pid } of native.values()) observe(pluginId, pid);
  const childCounts = new Map<string, Set<number>>();
  for (const { pluginId, pid } of source.children ?? []) {
    observe(pluginId, pid, false);
    const pids = childCounts.get(pluginId) ?? new Set<number>();
    pids.add(pid);
    childCounts.set(pluginId, pids);
  }
  for (const contents of webContents.getAllWebContents()) {
    if (contents.isDestroyed()) continue;
    const pluginId = source.getRuntimeContext(contents.id)?.pluginId;
    let pid: number | undefined;
    try {
      pid = contents.getOSProcessId();
    } catch {
      // A renderer may exit between enumeration and reading the PID.
    }
    observe(pluginId, pid);
  }
  const logical = new Set<string>();
  let missingPoolPid = false;
  for (const { pluginId, pid, kind, runtimeId } of source.additionalProcesses ?? []) {
    if (kind && kind !== 'pooled' && kind !== 'utility') continue;
    // A logical runtime can straddle two physical processes during a hand-off.
    const key = runtimeId === undefined ? undefined : JSON.stringify([pluginId, kind, runtimeId]);
    observe(pluginId, pid, key === undefined || !logical.has(key));
    if (key !== undefined) logical.add(key);
    if (kind !== 'pooled') continue;
    const ids = pooled.get(pluginId) ?? new Set<number>();
    if (validPid(pid)) {
      ids.add(pid);
      poolPids.add(pid);
    } else missingPoolPid = true;
    pooled.set(pluginId, ids);
  }
  const members = new Map<string, RuntimePoolMembership>();
  const pool = source.poolStats && poolMetrics(source.poolStats, pooled, members, source.records);
  for (const slot of pool?.slots ?? []) {
    if (slot.pid !== undefined) poolPids.add(slot.pid);
    else if (slot.phase === 'ready') missingPoolPid = true;
  }
  const infrastructurePids = new Set(poolPids);
  if (validPid(source.playbackPid)) infrastructurePids.add(source.playbackPid);
  if (validPid(source.mediaReaderPid)) infrastructurePids.add(source.mediaReaderPid);
  for (const [pid, users] of processes) if (users.size > 1) infrastructurePids.add(pid);
  const samples = new Map<number, RuntimeProcessUsage>(source.externalUsage);
  try {
    for (const metric of source.appMetrics ?? app.getAppMetrics())
      samples.set(metric.pid, usage(metric));
  } catch {
    // Lifecycle actions should remain available even when process sampling fails.
  }
  const rows = source.records.map((record): PluginHostRuntimeMetrics => {
    const pluginId = record.manifest.id;
    const owner = owners.get(pluginId);
    const runtime = native.get(pluginId);
    const activity = source.getActivation?.(pluginId);
    const activePlayback = source.hasActivePlayback?.(pluginId);
    const activation = activity && activationMetrics(activity);
    const member = members.get(pluginId);
    const isPooled = pooled.has(pluginId) || !!member || record.manifest.workerRuntime === 'pooled';
    let status: PluginRuntimeStatus;
    if (record.status === 'errored') status = 'error';
    else if (runtime?.state === 'starting' || runtime?.state === 'handshaking')
      status = 'activating';
    else if (runtime) status = 'running';
    else if (!record.enabled || record.status === 'incompatible' || record.status === 'disabled')
      status = 'disabled';
    else if (member?.blocked || member?.recovery?.quarantined) status = 'restricted';
    else if (member?.queue.length && !member.contexts.length) status = 'queued';
    else if (activity?.state === 'failed') status = 'error';
    else if (owner && (activity?.state === 'registered' || activity?.state === 'suspended'))
      status = 'running';
    else if (activity?.state === 'registered') status = isPooled ? 'registered' : 'idle';
    else status = activity?.state ?? (owner ? 'running' : 'idle');
    const exclusive: RuntimeProcessUsage[] = [];
    for (const pid of owner?.pids ?? []) {
      if (!infrastructurePids.has(pid) && processes.get(pid)!.size === 1)
        exclusive.push(samples.get(pid) ?? {});
    }
    const remoteSessions = source.getRemoteSessions?.(pluginId) ?? [];
    const error = activity?.lastError ?? record.error;
    const processCount = owner?.pids.size ?? 0;
    return {
      pluginId,
      displayName: record.manifest.displayName ?? pluginId,
      pids: [...(owner?.pids ?? [])],
      nativeState: runtime?.state,
      startedOnStartup: runtime?.startedOnStartup || activity?.lastEvent === 'onStartup',
      childProcessCount: childCounts.get(pluginId)?.size ?? 0,
      sampledAt,
      status,
      remoteSessionCount: source.getRemoteSessionCount?.(pluginId) ?? remoteSessions.length,
      remoteSessions,
      runtimeCount: owner?.count ?? 0,
      processCount,
      sharedProcessCount: processCount - exclusive.length,
      ...totals(exclusive, owner?.missing ?? false),
      activePlayback,
      activation,
      pool: member,
      lastActivatedAt: measurement(activity?.lastActivatedAt),
      lastError:
        isPooled && error
          ? (error.match(
              /\b(?:RUNTIME_BUSY|RUNTIME_INCOMPATIBLE|ISOLATION_UNAVAILABLE|STALE_CONTEXT|PERMISSION_DENIED|MEDIA_SOURCE_EXPIRED|MEDIA_FOCUS_LOST|MEDIA_UNAVAILABLE)\b/
            )?.[0] ?? 'RUNTIME_ERROR')
          : error,
      canToggleSuspension:
        !!activity &&
        !runtime &&
        !member?.blocked &&
        !member?.recovery?.quarantined &&
        member?.recovery?.nextAt === undefined &&
        !member?.queue.length &&
        !activation?.leases &&
        !activation?.blockers.length &&
        (status === 'suspended' ||
          status === 'registered' ||
          (status === 'running' && !activePlayback) ||
          (status === 'error' &&
            isPooled &&
            record.enabled &&
            record.status === 'enabled' &&
            activity?.state === 'failed')),
    };
  });
  if (rows.length && (pool || infrastructurePids.size || missingPoolPid)) {
    const readings = [...infrastructurePids].map((pid) => ({
      pid,
      pooled: poolPids.has(pid),
      playback: pid === source.playbackPid || pid === source.mediaReaderPid,
      pluginCount: [...(processes.get(pid) ?? [])].filter(Boolean).length,
      ...samples.get(pid),
    }));
    rows[0].infrastructure = {
      pool,
      processes: readings,
      totals: totals(readings, missingPoolPid),
    };
  }
  return rows;
}
