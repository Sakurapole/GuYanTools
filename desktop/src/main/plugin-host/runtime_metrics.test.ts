import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RuntimePool } from './pool/runtime_pool';
import { samplePluginRuntimeMetrics, type PluginRuntimeMetricsSource } from './runtime_metrics';

const electron = vi.hoisted(() => ({ getAllWebContents: vi.fn(), getAppMetrics: vi.fn() }));
vi.mock('electron', () => ({ app: electron, webContents: electron }));
const view = (id: number, pid: number) => ({
  id,
  isDestroyed: () => false,
  getOSProcessId: () => pid,
});
const metric = (pid: number, cpu: number, memory: number) => ({
  pid,
  cpu: { percentCPUUsage: cpu },
  memory: { workingSetSize: memory },
});
const record = (id: string) => ({ manifest: { id }, enabled: true, status: 'enabled' as const });
const sample = (overrides: Partial<PluginRuntimeMetricsSource> = {}) =>
  samplePluginRuntimeMetrics({
    records: [record('a'), record('b')],
    getRuntimeContext: (id) => (id === 0 ? null : { pluginId: id < 4 ? 'a' : 'b' }),
    ...overrides,
  });

beforeEach(() => {
  vi.clearAllMocks();
  electron.getAllWebContents.mockReturnValue([]);
  electron.getAppMetrics.mockReturnValue([]);
});

describe('samplePluginRuntimeMetrics', () => {
  it('samples playback per owner independently of the output PID and stale blockers', () => {
    const active = new Set(['a']);
    const hasActivePlayback = vi.fn((id: string) => active.has(id));
    const [a, b] = sample({
      playbackPid: 42,
      hasActivePlayback,
      getActivation: (id) => ({ state: 'running', blockers: id === 'b' ? ['media'] : [] }),
    });
    expect(hasActivePlayback.mock.calls).toEqual([['a'], ['b']]);
    expect(a).toMatchObject({ activePlayback: true, canToggleSuspension: false, processCount: 0 });
    expect(b.activePlayback).toBe(false);
    active.delete('a');
    active.add('b');
    const [stopped, buffering] = sample({
      hasActivePlayback,
      getActivation: () => ({ state: 'running' }),
    });
    expect(stopped).toMatchObject({ activePlayback: false, canToggleSuspension: true });
    expect(buffering.activePlayback).toBe(true);
  });

  it('leaves playback unknown on legacy hosts even with a playback PID and media lease', () => {
    const [a] = sample({
      playbackPid: 42,
      getActivation: () => ({ state: 'running', blockers: ['media'] }),
    });
    expect(a.activePlayback).toBeUndefined();
  });

  it('reports logical sessions separately from the shared worker process', () => {
    electron.getAllWebContents.mockReturnValue([view(1, 10)]);
    const detail = {
      instanceId: 'card',
      visible: true,
      firstFrameMs: 0,
      bytes: 80,
      nodeCount: 1,
      snapshots: 1,
      patches: 0,
      resyncs: 0,
      discarded: 0,
    };
    const [a, b] = sample({
      getRemoteSessionCount: (id) => (id === 'a' ? 3 : 0),
      getRemoteSessions: (id) => (id === 'a' ? [detail] : []),
    });
    expect(a.remoteSessions).toEqual([detail]);
    expect(b.remoteSessions).toEqual([]);
    expect(a).toMatchObject({ remoteSessionCount: 3, runtimeCount: 1, processCount: 1 });
    expect(b).toMatchObject({ remoteSessionCount: 0, runtimeCount: 0, processCount: 0 });
  });

  it('keeps native plugin processes in the plugin row even when Electron cannot sample them', () => {
    const [a, b] = sample({
      nativeRuntimes: [{ pluginId: 'a', pid: 88, generation: 4, backend: 'slint', state: 'ready' }],
    });
    expect(a).toMatchObject({
      pluginId: 'a',
      status: 'running',
      canToggleSuspension: false,
      pids: [88],
      runtimeCount: 1,
      processCount: 1,
      cpuPercent: undefined,
      workingSetKiB: undefined,
      partial: true,
    });
    expect(b).toMatchObject({ runtimeCount: 0, processCount: 0, status: 'idle' });
  });

  it('samples once and counts each owner PID once across pages, cards and workers', () => {
    electron.getAllWebContents.mockReturnValue([
      view(1, 10),
      view(2, 10),
      view(3, 11),
      view(4, 20),
    ]);
    electron.getAppMetrics.mockReturnValue([
      metric(10, 1.5, 100),
      metric(11, 2, 200),
      metric(20, 0, 0),
      metric(33, 3, 400),
      metric(40, 99, 999),
    ]);
    const [a, b] = sample({ additionalProcesses: [{ pluginId: 'a', pid: 33 }] });
    expect(electron.getAppMetrics).toHaveBeenCalledOnce();
    expect(electron.getAllWebContents).toHaveBeenCalledOnce();
    expect(a).toMatchObject({
      pluginId: 'a',
      runtimeCount: 4,
      processCount: 3,
      sharedProcessCount: 0,
      cpuPercent: 6.5,
      workingSetKiB: 700,
      partial: false,
      status: 'running',
    });
    expect(b).toMatchObject({
      pluginId: 'b',
      runtimeCount: 1,
      processCount: 1,
      cpuPercent: 0,
      workingSetKiB: 0,
      partial: false,
    });
    expect(a.sampledAt).toBe(b.sampledAt);
  });

  it('excludes processes shared with another plugin or shell regardless of lookup order', () => {
    electron.getAllWebContents.mockReturnValue([
      view(0, 8),
      view(1, 7),
      view(2, 8),
      view(3, 9),
      view(4, 7),
    ]);
    electron.getAppMetrics.mockReturnValue([
      metric(7, 88, 100),
      metric(8, 11, 40),
      metric(9, 1, 7),
    ]);
    const [a, b] = sample();
    expect(a).toMatchObject({
      processCount: 3,
      sharedProcessCount: 2,
      cpuPercent: 1,
      workingSetKiB: 7,
    });
    expect(b).toMatchObject({
      sharedProcessCount: 1,
      cpuPercent: undefined,
      workingSetKiB: undefined,
    });
  });

  it('keeps absent fields distinct from zero and drops closed views between samples', () => {
    electron.getAllWebContents.mockReturnValueOnce([
      { ...view(1, 5), isDestroyed: () => true },
      view(2, 10),
      view(3, 11),
      view(4, 0),
      {
        ...view(5, 3),
        getOSProcessId: () => {
          throw Error('exited');
        },
      },
      view(6, 22),
    ]);
    electron.getAppMetrics.mockReturnValue([metric(10, NaN, 120), metric(11, 2, -1)]);
    const [a, b] = sample();
    expect(a).toMatchObject({ runtimeCount: 2, cpuPercent: 2, workingSetKiB: 120, partial: true });
    expect(b).toMatchObject({
      runtimeCount: 3,
      processCount: 1,
      cpuPercent: undefined,
      workingSetKiB: undefined,
      partial: true,
    });
    expect(sample()[0]).toMatchObject({
      status: 'idle',
      runtimeCount: 0,
      processCount: 0,
      cpuPercent: undefined,
      workingSetKiB: undefined,
    });
  });

  it('retains lifecycle facts during sampling failure without inferring activation from install time', () => {
    electron.getAllWebContents.mockReturnValue([view(1, 10)]);
    electron.getAppMetrics.mockImplementationOnce(() => {
      throw Error('unavailable');
    });
    const [a, b] = sample({
      getActivation: (id) =>
        id === 'a'
          ? { state: 'running', leases: 1, lastActivatedAt: 124 }
          : { state: 'suspended', leases: 0 },
    });
    expect(a).toMatchObject({
      partial: true,
      status: 'running',
      lastActivatedAt: 124,
      canToggleSuspension: false,
    });
    expect(b).toMatchObject({
      status: 'suspended',
      canToggleSuspension: true,
      lastActivatedAt: undefined,
    });
  });

  it('keeps disabled and failed plugins visible and prevents invalid actions', () => {
    const [a, b, c] = sample({
      records: [
        { ...record('a'), enabled: false },
        { ...record('b'), status: 'errored', error: 'Unable to start' },
        record('c'),
      ],
      getActivation: (id) => ({ state: id === 'c' ? 'suspending' : 'running', leases: 0 }),
    });
    expect(a).toMatchObject({ status: 'disabled', canToggleSuspension: false });
    expect(b).toMatchObject({
      status: 'error',
      lastError: 'Unable to start',
      canToggleSuspension: false,
    });
    expect(c).toMatchObject({ status: 'suspending', canToggleSuspension: false });
  });
});

function pooled(pluginId: string, pid: number | undefined, runtimeId: number) {
  return { pluginId, pid, runtimeId, kind: 'pooled' as const };
}
function diagnostics() {
  // Use the scheduler's actual snapshot shape, without starting a physical host.
  return new RuntimePool({ createSlot: async (id) => ({ id }), close: () => {} }).diagnostics();
}

describe('shared infrastructure accounting', () => {
  it('joins real scheduler slots to inventory, without interpreting logical ids as WebContents or PIDs', async () => {
    const pool = new RuntimePool(
      { createSlot: async (id) => ({ id }), close: () => {} },
      { healthIntervalMs: 0 }
    );
    try {
      const first = await pool.acquire('a', 'L1:private-workspace');
      const second = await pool.acquire('b', 'L1:private-workspace');
      expect(first.slot).toBe(second.slot);
      electron.getAllWebContents.mockReturnValue([view(0, 41), view(1, 42)]);
      electron.getAppMetrics.mockReturnValue([
        metric(41, 12, 2048),
        metric(42, 1, 256),
        metric(43, 2, 512),
        metric(4444, 90, 10000),
      ]);
      const getRuntimeContext = vi.fn((id: number) => (id === 1 ? { pluginId: 'a' } : undefined));
      const [a, b] = sample({
        getRuntimeContext,
        poolStats: pool.diagnostics(),
        additionalProcesses: [
          pooled('a', 41, 4444),
          pooled('a', 41, 4444),
          pooled('b', 41, 5555),
          { pluginId: 'a', pid: 43, kind: 'utility', runtimeId: 99 },
        ],
      });
      expect(getRuntimeContext.mock.calls).toEqual([[0], [1]]);
      expect(electron.getAppMetrics).toHaveBeenCalledOnce();
      expect(a).toMatchObject({
        runtimeCount: 3,
        processCount: 3,
        sharedProcessCount: 1,
        cpuPercent: 3,
        workingSetKiB: 768,
      });
      expect(b).toMatchObject({
        runtimeCount: 1,
        processCount: 1,
        sharedProcessCount: 1,
        cpuPercent: undefined,
        workingSetKiB: undefined,
      });
      expect(a.infrastructure?.processes).toHaveLength(1);
      expect(a.infrastructure?.totals).toMatchObject({
        cpuPercent: 12,
        workingSetKiB: 2048,
        partial: false,
      });
      expect(a.infrastructure?.pool?.slots).toMatchObject([
        { id: first.slot.id, pid: 41, active: 2, pluginCount: 2 },
      ]);
      expect(b.infrastructure).toBeUndefined();
      expect(b.pool?.contexts).toMatchObject([
        { slotId: second.slot.id, generation: second.generation, refs: 1 },
      ]);
      expect(JSON.stringify([a, b])).not.toContain('private-workspace');
    } finally {
      await pool.dispose();
    }
  });

  it('does not charge a single tenant for a pool or playback service, even when both share a PID', () => {
    electron.getAppMetrics.mockReturnValue([
      { ...metric(11, 0, 0), memory: { workingSetSize: 0, privateBytes: 0 } },
      { ...metric(12, 5, 10), memory: { workingSetSize: 10, privateBytes: 7 } },
    ]);
    const [a] = sample({
      additionalProcesses: [pooled('a', 11, 100), pooled('a', 11, 101), pooled('a', 12, 102)],
      playbackPid: 11,
    });
    expect(a).toMatchObject({
      runtimeCount: 3,
      processCount: 2,
      sharedProcessCount: 2,
      cpuPercent: undefined,
      privateKiB: undefined,
    });
    expect(a.infrastructure?.processes).toMatchObject([
      { pid: 11, pooled: true, playback: true, pluginCount: 1, cpuPercent: 0, privateKiB: 0 },
      { pid: 12, pooled: true, playback: false, pluginCount: 1 },
    ]);
    expect(a.infrastructure?.totals).toEqual({
      cpuPercent: 5,
      workingSetKiB: 10,
      privateKiB: 7,
      partial: false,
    });
    const [next] = sample({ playbackPid: 12 });
    expect(next.runtimeCount).toBe(0);
    expect(next.infrastructure?.processes).toMatchObject([
      { pid: 12, pooled: false, playback: true },
    ]);
    expect(sample()[0].infrastructure).toBeUndefined();
  });

  it('does not invent a PID for an idle slot or pick one arbitrarily during migration', () => {
    const stats = diagnostics();
    stats.slots.push(
      {
        id: 'pool-1',
        phase: 'ready',
        reserved: 0,
        active: 1,
        idleAt: undefined,
        load: { queueMs: 0, cpuPercent: 0, privateMiB: 900 },
        contexts: [{ pluginId: 'a', generation: 1, refs: 1, health: 'healthy' }],
      },
      { id: 'pool-2', phase: 'ready', reserved: 0, active: 0, idleAt: 500, load: {}, contexts: [] }
    );
    const [a, b] = sample({
      poolStats: stats,
      additionalProcesses: [pooled('a', 11, 1), pooled('a', 12, 1), pooled('b', 0, 3)],
    });
    expect(a).toMatchObject({ runtimeCount: 1, processCount: 2, sharedProcessCount: 2 });
    expect(a.infrastructure?.pool?.slots).toMatchObject([
      { pid: undefined, queueMs: 0, loadCpuPercent: 0, loadPrivateMiB: 900 },
      { pid: undefined, idleAt: 500 },
    ]);
    expect(a.infrastructure?.totals).toMatchObject({
      partial: true,
      workingSetKiB: undefined,
      cpuPercent: undefined,
    });
    expect(b).toMatchObject({ runtimeCount: 1, processCount: 0, partial: true });
  });

  it('keeps valid zeros during partial sampling and excludes playback from legacy totals', () => {
    electron.getAllWebContents.mockReturnValue([view(1, 18)]);
    electron.getAppMetrics.mockReturnValue([metric(18, 0, 0), metric(19, Number.NaN, -1)]);
    const [a] = sample({ playbackPid: 18, additionalProcesses: [pooled('b', 19, 100)] });
    expect(a).toMatchObject({ cpuPercent: undefined, sharedProcessCount: 1 });
    expect(a.infrastructure?.totals).toEqual({
      cpuPercent: 0,
      workingSetKiB: 0,
      privateKiB: undefined,
      partial: true,
    });
  });

  it('projects lifecycle reasons and idle deadlines, never lease handles, free text or trigger targets', () => {
    const [a, b] = sample({
      getActivation: (id) =>
        id === 'a'
          ? {
              state: 'running',
              leases: 2,
              activationCount: 3,
              lastEvent: 'onCommand:private-target',
              blockers: ['page', 'private-reason', 'playback', 'job'],
              leaseDetails: [
                {
                  kind: 'interaction',
                  owner: 'private-token',
                  createdAt: 0,
                  reason: 'private-reason',
                  deadline: 15,
                },
                { kind: 'media', owner: 'private-stream', createdAt: 1, reason: 'playback' },
              ],
            }
          : { state: 'running', idle: true, leases: 0, activationCount: 0, idleDeadline: 0 },
    });
    expect(a.activation).toMatchObject({
      activationCount: 3,
      lastWake: 'onCommand',
      leases: 2,
      blockers: ['interaction', 'media', 'page', 'job'],
      leaseDetails: [{ reason: 'interaction', createdAt: 0, deadline: 15 }, { reason: 'media' }],
    });
    expect(a.canToggleSuspension).toBe(false);
    expect(JSON.stringify(a)).not.toContain('private-');
    expect(b.activation).toMatchObject({ idle: true, idleDeadline: 0, activationCount: 0 });
    expect(b.canToggleSuspension).toBe(true);
    expect(
      sample({ getActivation: () => ({ state: 'running', leases: 0, blockers: ['resident'] }) })[0]
        .canToggleSuspension
    ).toBe(false);
  });

  it('separates queue, quarantine, and host recovery without leaking package or workspace secrets', () => {
    const stats = diagnostics();
    stats.waiting = 1;
    stats.queue.push({ pluginId: 'a', priority: 'foreground', reason: 'startup', waitMs: 70 });
    stats.recovery.failures.push({
      pluginId: 'b',
      version: 'private-version',
      reason: 'timeout',
      failures: 4,
      quarantined: true,
      nextAt: undefined,
    });
    stats.recovery.hostFailures.push({
      reason: 'slot-exit',
      failures: 2,
      nextAt: 900,
      autoRecoveryStopped: false,
    });
    const [a, b] = sample({
      poolStats: stats,
      getActivation: () => ({ state: 'running', lastError: 'RUNTIME_BUSY: private-payload' }),
    });
    expect(a).toMatchObject({
      status: 'queued',
      canToggleSuspension: false,
      pool: { queue: [{ reason: 'startup', priority: 'foreground', waitMs: 70 }] },
    });
    expect(b).toMatchObject({
      status: 'restricted',
      canToggleSuspension: false,
      pool: { recovery: { quarantined: true, failures: 4 } },
    });
    expect(a.infrastructure?.pool?.recovery.hostFailures).toMatchObject([
      { reason: 'slot-exit', nextAt: 900 },
    ]);
    expect(a.lastError).toBe('RUNTIME_BUSY');
    expect(JSON.stringify([a, b])).not.toContain('private-');
  });

  it('respects manual wake, stale quarantine, queued recovery, and teardown guards', () => {
    const stats = diagnostics();
    stats.blocked.push('b');
    stats.recovery.failures.push({
      pluginId: 'a',
      version: 'old',
      reason: 'timeout',
      failures: 4,
      quarantined: true,
      nextAt: undefined,
    });
    const records = ['a', 'b'].map((id) => ({
      ...record(id),
      manifest: { id, workerRuntime: 'pooled', version: 'new' },
    }));
    const [a, b] = sample({
      records,
      poolStats: stats,
      getActivation: () => ({ state: 'registered' }),
    });
    expect(a).toMatchObject({ status: 'registered', canToggleSuspension: true });
    expect(b).toMatchObject({ status: 'restricted', canToggleSuspension: false });
    stats.recovery.failures.push({
      pluginId: 'a',
      version: 'new',
      reason: 'timeout',
      failures: 1,
      quarantined: false,
      nextAt: 500,
    });
    expect(
      sample({ records, poolStats: stats, getActivation: () => ({ state: 'failed' }) })[0]
    ).toMatchObject({
      status: 'error',
      canToggleSuspension: false,
      pool: { recovery: { nextAt: 500 } },
    });
  });
});

it('accepts router-supplied slot facts for an idle host without inventing a logical owner', () => {
  electron.getAppMetrics.mockReturnValue([metric(76, 0, 320)]);
  const [a] = sample({
    poolStats: {
      ...diagnostics(),
      slots: [
        {
          id: 'pool-7',
          pid: 76,
          isolation: 'L1',
          phase: 'ready',
          active: 0,
          reserved: 0,
          idleAt: 500,
          load: {},
          contexts: [],
        },
      ],
    },
  });
  expect(a).toMatchObject({ runtimeCount: 0, processCount: 0, cpuPercent: undefined });
  expect(a.infrastructure?.processes).toMatchObject([
    { pid: 76, pluginCount: 0, workingSetKiB: 320 },
  ]);
  expect(a.infrastructure?.pool?.slots).toMatchObject([{ id: 'pool-7', isolation: 'L1', pid: 76 }]);
});
