import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decideIsolation } from './isolation';
import { RuntimePool } from './runtime_pool';
import type { PoolConfig, PoolHooks, PoolLease, PoolSlot } from './types';

const domain = 'L1:tools';
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const pools: RuntimePool[] = [];
function setup(hooks: Partial<PoolHooks> = {}, config: PoolConfig = {}) {
  const pool = new RuntimePool(
    { createSlot: async (id) => ({ id }), close: () => {}, ...hooks },
    { healthIntervalMs: 0, random: () => 1, ...config }
  );
  pools.push(pool);
  return pool;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(async () => {
  for (const pool of pools.splice(0)) await pool.dispose();
  vi.useRealTimers();
});

describe('host isolation policy', () => {
  const facts = {
    source: 'internal',
    digest: 'abc',
    verifiedSigner: 'test',
    authorized: true,
    staticOnly: false,
    compatible: true,
    quarantined: false,
    workspaceKey: 'A',
    workspaceEpoch: 1,
    grantRevision: 1,
  };
  const approvals = [
    {
      source: 'internal',
      signer: 'test',
      digest: 'abc',
      cohort: 'approved',
      backendApproved: true,
    },
  ];
  it('requires all host checks and never promotes unsigned or changed packages', () => {
    expect(decideIsolation({ ...facts, staticOnly: true })).toMatchObject({
      level: 'L0',
      executable: false,
    });
    const decision = decideIsolation(facts, approvals);
    expect(decision).toMatchObject({ level: 'L1', executable: true });
    expect(decideIsolation({ ...facts, workspaceEpoch: 2 }, approvals)).not.toEqual(decision);
    for (const change of [
      { digest: 'new' },
      { source: 'market' },
      { verifiedSigner: undefined as string | undefined },
    ]) {
      expect(decideIsolation({ ...facts, ...change }, approvals)).toMatchObject({
        level: 'L2',
        reason: 'ISOLATION_UNAVAILABLE',
      });
    }
    expect(decideIsolation(facts, [{ ...approvals[0], backendApproved: false }])).toMatchObject({
      level: 'L2',
    });
    for (const change of [{ authorized: false }, { compatible: false }, { quarantined: true }]) {
      expect(decideIsolation({ ...facts, ...change }, approvals)).toMatchObject({
        level: 'L3',
        executable: false,
      });
    }
  });
  it('denies unclassified, static, restricted and quarantined code before startup', async () => {
    const pool = setup();
    for (const bad of ['', 'L0', 'trusted', 'L1: ', 'L2:other', 'L3:blocked']) {
      await expect(pool.acquire('test', bad)).rejects.toMatchObject({
        code: 'ISOLATION_UNAVAILABLE',
      });
    }
    expect(pool.diagnostics().slots).toHaveLength(0);
  });
});

describe('RuntimePool capacity and scheduling', () => {
  it('charges concurrent startups globally, caps at 48 and rotates overflow without a fourth slot', async () => {
    let peak = 0;
    let live = 0;
    const pool = setup(
      {
        createSlot: async (id) => {
          peak = Math.max(peak, ++live);
          await Promise.resolve();
          return { id };
        },
        close: () => {
          live--;
        },
      },
      { maxSlots: 20, capacity: 100 }
    );
    const requests = Array.from({ length: 100 }, (_, i) => pool.acquire('p' + i, domain));
    expect(pool.diagnostics().slots).toHaveLength(1);
    const first = await Promise.all(requests.slice(0, 48));
    expect(pool.diagnostics()).toMatchObject({ active: 48, waiting: 52 });
    expect(pool.diagnostics().slots.map((s) => s.active)).toEqual([16, 16, 16]);
    first.forEach((lease) => lease.release());
    (await Promise.all(requests.slice(48, 96))).forEach((lease) => lease.release());
    (await Promise.all(requests.slice(96))).forEach((lease) => lease.release());
    expect(peak).toBe(3);
    expect(pool.diagnostics()).toMatchObject({ acquired: 100, active: 0, waiting: 0 });
  });

  it('reuses a generation with reference counted releases but fences domain and version changes', async () => {
    const pool = setup();
    const [a, b] = await Promise.all([pool.acquire('p', domain), pool.acquire('p', domain)]);
    expect(b.generation).toBe(a.generation);
    a.release();
    a.release();
    expect(pool.diagnostics().active).toBe(1);
    await expect(pool.acquire('p', domain, { version: 'v2' })).rejects.toMatchObject({
      code: 'STALE_CONTEXT',
    });
    await expect(pool.acquire('p', 'L1:other')).rejects.toMatchObject({ code: 'STALE_CONTEXT' });
    await pool.invalidate('p');
    const next = await pool.acquire('p', 'L1:other');
    b.release();
    expect(next.generation).not.toBe(a.generation);
    expect(next.slot).not.toBe(a.slot);
    expect(pool.diagnostics().active).toBe(1);
  });

  it('uses load, soft limit and cooldown; scales down 3 to 2 to 1 to 0', async () => {
    const high = new Set<string>();
    const pool = setup({
      load: (slot) =>
        high.has(slot.id)
          ? { cpuPercent: 20, privateMiB: 128, queueMs: 62.5, updatesPerSecond: 30 }
          : {},
    });
    const a = await pool.acquire('a', domain);
    high.add(a.slot.id);
    const b = await pool.acquire('b', domain);
    expect(b.slot).not.toBe(a.slot);
    high.add(b.slot.id);
    const c = await pool.acquire('c', domain);
    expect(pool.diagnostics().slots).toHaveLength(2);
    await tick(5000);
    const d = await pool.acquire('d', domain);
    expect(pool.diagnostics().slots).toHaveLength(3);
    c.release();
    a.release();
    await tick(100);
    b.release();
    await tick(100);
    d.release();
    await tick(119799);
    expect(pool.diagnostics().slots).toHaveLength(3);
    for (const [ms, count] of [
      [1, 2],
      [100, 1],
      [100, 0],
    ]) {
      await tick(ms);
      expect(pool.diagnostics().slots).toHaveLength(count);
    }
  });

  it('evaluates expansion at 8, cancels idle recycling on reuse and evicts only empty hosts under pressure', async () => {
    const pool = setup();
    const held = await Promise.all(
      Array.from({ length: 8 }, (_, i) => pool.acquire(String(i), domain))
    );
    expect(pool.diagnostics().slots).toHaveLength(1);
    const extra = await pool.acquire('new', domain);
    expect(pool.diagnostics().slots).toHaveLength(2);
    extra.release();
    await tick(119999);
    const again = await pool.acquire('again', domain);
    expect(again.slot).toBe(extra.slot);
    await tick(1);
    await pool.memoryPressure();
    expect(pool.diagnostics().slots).toHaveLength(2);
    held.forEach((lease) => lease.release());
    await pool.memoryPressure();
    expect(pool.diagnostics().slots).toHaveLength(1);
  });

  it('waits for incompatible domain capacity and physical close, never relabels', async () => {
    let closed!: () => void;
    const pool = setup(
      {
        close: () =>
          new Promise<void>((resolve) => {
            closed = resolve;
          }),
      },
      { maxSlots: 1 }
    );
    const a = await pool.acquire('a', domain);
    const b = pool.acquire('b', 'L1:other');
    expect(pool.diagnostics().waiting).toBe(1);
    a.release();
    expect(pool.diagnostics().slots[0].phase).toBe('closing');
    closed();
    expect((await b).slot.id).not.toBe(a.slot.id);
    const stop = pool.dispose();
    closed();
    await stop;
  });

  it('makes room for an isolated foreground page as a home widget becomes idle', async () => {
    let idle = false;
    let closed!: () => void;
    const suspend = vi.fn(async (context, current) => {
      if (!current()) return false;
      expect(context.pluginId).toBe('home');
      home.release();
      return true;
    });
    const pool = setup({
      canSuspend: ({ pluginId }) => pluginId === 'home' && idle,
      suspend,
      close: ({ id }) =>
        id === home.slot.id
          ? new Promise<void>((resolve) => {
              closed = resolve;
            })
          : undefined,
    });
    const resident1 = await pool.acquire('resident1', 'L1:user:one');
    const resident2 = await pool.acquire('resident2', 'L1:user:two');
    const home = await pool.acquire('home', 'L1:user:home');
    const page = pool.acquire('page', 'L1:user:page', { priority: 'foreground' });
    await tick(500);
    expect(suspend).not.toHaveBeenCalled();
    idle = true;
    await tick(500);
    expect(suspend).toHaveBeenCalledOnce();
    expect(pool.diagnostics()).toMatchObject({ active: 2, waiting: 1, expired: 0 });
    expect(pool.diagnostics().slots.map((slot) => slot.phase)).toEqual([
      'ready',
      'ready',
      'closing',
    ]);
    closed();
    const lease = await page;
    expect(lease.slot.id).not.toBe(home.slot.id);
    expect(pool.diagnostics()).toMatchObject({ active: 3, waiting: 0, expired: 0 });
    for (const owned of [resident1, resident2, lease]) owned.release();
  });

  it('does not displace a busy co-tenant or reclaim for a background request', async () => {
    const suspend = vi.fn(async () => false);
    const pool = setup(
      { canSuspend: ({ pluginId }) => pluginId !== 'busy', suspend },
      { maxSlots: 1, waitMs: 1000 }
    );
    const idle = await pool.acquire('idle', domain);
    const busy = await pool.acquire('busy', domain);
    const waiting = expect(
      pool.acquire('page', 'L1:other', { priority: 'foreground' })
    ).rejects.toMatchObject({ reason: 'wait-timeout' });
    await tick(1000);
    await waiting;
    busy.release();
    const bg = expect(pool.acquire('refresh', 'L1:other')).rejects.toMatchObject({
      reason: 'wait-timeout',
    });
    await tick(1000);
    await bg;
    expect(suspend).not.toHaveBeenCalled();
    idle.release();
  });

  it('withdraws pressure if the waiting request is cancelled during a suspension check', async () => {
    const abort = new AbortController();
    let commit!: () => boolean;
    let finish!: (result: boolean) => void;
    const pool = setup(
      {
        canSuspend: () => true,
        suspend: (_context, current) =>
          new Promise<boolean>((resolve) => {
            commit = current;
            finish = resolve;
          }),
      },
      { maxSlots: 1 }
    );
    const home = await pool.acquire('home', domain);
    const waiting = expect(
      pool.acquire('page', 'L1:other', {
        priority: 'foreground',
        signal: abort.signal,
      })
    ).rejects.toMatchObject({ code: 'STALE_CONTEXT' });
    await tick(500);
    expect(commit()).toBe(true);
    abort.abort();
    await waiting;
    expect(commit()).toBe(false);
    finish(false);
    await tick(500);
    expect(pool.diagnostics()).toMatchObject({ active: 1, waiting: 0, cancelled: 1 });
    home.release();
  });

  it('prioritizes interactions with aging and bounds per-plugin queue, cancellation and waiting', async () => {
    const pool = setup({}, { maxSlots: 1, capacity: 1, agingMs: 10, perPluginQueueLimit: 1 });
    const a = await pool.acquire('a', domain);
    const old = pool.acquire('old', domain);
    await expect(pool.acquire('old', domain)).rejects.toMatchObject({ reason: 'queue-full' });
    await tick(11);
    const bg = pool.acquire('bg', domain);
    const fg = pool.acquire('fg', domain, { priority: 'foreground' });
    const controller = new AbortController();
    const cancel = expect(
      pool.acquire('cancel', domain, { signal: controller.signal })
    ).rejects.toMatchObject({ code: 'STALE_CONTEXT' });
    controller.abort();
    await cancel;
    const timeout = expect(pool.acquire('timer', domain, { timeoutMs: 5 })).rejects.toMatchObject({
      reason: 'wait-timeout',
    });
    await tick(5);
    await timeout;
    a.release();
    (await old).release();
    (await fg).release();
    (await bg).release();
    expect(pool.diagnostics()).toMatchObject({ cancelled: 1, expired: 1, waiting: 0 });
  });

  it('rechecks queued grants and fails closed after an activation error', async () => {
    let failed = false;
    const pool = setup(
      {
        createSlot: async (id) => {
          if (!failed) {
            failed = true;
            throw new Error('private payload');
          }
          return { id };
        },
      },
      { maxSlots: 1, capacity: 1 }
    );
    await expect(pool.acquire('p', domain)).rejects.toMatchObject({ reason: 'startup-failed' });
    const lease = await pool.acquire('p', domain);
    let current = true;
    const queued = pool.acquire('q', domain, { isCurrent: () => current });
    current = false;
    lease.release();
    await expect(queued).rejects.toMatchObject({ code: 'STALE_CONTEXT' });
    expect(JSON.stringify(pool.diagnostics())).not.toContain('private payload');
  });

  it('aborts timed out startup, retaining a physical reservation until a late host is closed', async () => {
    let late!: () => void;
    let aborted = false;
    const close = vi.fn();
    const pool = setup(
      {
        close,
        createSlot: (id, _, signal) =>
          new Promise<PoolSlot>((resolve) => {
            signal.addEventListener('abort', () => {
              aborted = true;
            });
            late = () => resolve({ id });
          }),
      },
      { startupMs: 10, maxSlots: 1 }
    );
    const result = expect(pool.acquire('a', domain)).rejects.toMatchObject({
      reason: 'startup-timeout',
    });
    await tick(10);
    await result;
    expect(aborted).toBe(true);
    late();
    await tick();
    expect(close).toHaveBeenCalledOnce();
    expect(pool.diagnostics().slots).toHaveLength(0);
  });
});

describe('fenced recovery', () => {
  it('throttles before independent timeout recovery and skips sleeping, idle and released workers', async () => {
    const throttle = vi.fn();
    const onFailure = vi.fn();
    const recover = vi.fn();
    const probes: string[] = [];
    const pool = setup(
      {
        throttle,
        onFailure,
        canRecover: () => true,
        recover,
        workerHealth: ({ pluginId }) => {
          probes.push(pluginId);
          if (pluginId === 'hung') return new Promise<never>(() => {});
          return pluginId === 'idle' ? 'idle' : 'sleeping';
        },
      },
      { probeTimeoutMs: 10 }
    );
    const [hung, idle, sleep, exited] = await Promise.all(
      ['hung', 'idle', 'sleep', 'exited'].map((id) => pool.acquire(id, domain))
    );
    exited.release();
    const first = pool.checkHealth();
    await tick(10);
    await first;
    expect(throttle).toHaveBeenCalledOnce();
    expect(onFailure).not.toHaveBeenCalled();
    await expect(pool.acquire('hung', domain)).rejects.toMatchObject({ reason: 'throttled' });
    const second = pool.checkHealth();
    await tick(10);
    await second;
    expect(probes).toEqual(['hung', 'idle', 'sleep', 'hung', 'idle']);
    expect(onFailure).toHaveBeenCalledWith(
      expect.objectContaining({ pluginId: 'hung', reason: 'timeout' })
    );
    expect(pool.diagnostics().active).toBe(2);
    await tick(499);
    expect(recover).not.toHaveBeenCalled();
    await tick(1);
    expect(recover).toHaveBeenCalledOnce();
    expect(recover.mock.calls[0][1].generation).not.toBe(hung.generation);
    await pool.workerFailed('hung', hung.generation);
    hung.release();
    expect(pool.diagnostics().active).toBe(3);
    idle.release();
    sleep.release();
  });

  it('coalesces slot loss, keeps other domains alive and restores foreground before background within budget', async () => {
    const order: string[] = [];
    const resume: Array<() => void> = [];
    const failed: string[] = [];
    const pool = setup(
      {
        onFailure: (event) => {
          failed.push(event.pluginId);
        },
        canRecover: (event) => event.pluginId !== 'removed',
        recover: (event) =>
          new Promise<void>((resolve) => {
            order.push(event.pluginId);
            resume.push(resolve);
          }),
        workerHealth: (event) => (event.pluginId === 'sleep' ? 'sleeping' : 'healthy'),
      },
      { recoveryConcurrency: 1, random: () => 0 }
    );
    const a = await pool.acquire('bg', domain);
    await pool.acquire('sleep', domain);
    await pool.acquire('removed', domain);
    await pool.acquire('fg', domain, { priority: 'foreground' });
    const side = await pool.acquire('side', 'L1:side');
    await pool.checkHealth();
    const exit = pool.slotFailed(a.slot.id);
    expect(failed).toEqual(['bg', 'sleep', 'removed', 'fg']);
    await pool.slotFailed(a.slot.id);
    await exit;
    expect(pool.diagnostics()).toMatchObject({ active: 1, slotFailures: 1 });
    await tick(375);
    expect(order).toEqual(['fg']);
    expect((await pool.acquire('side', 'L1:side')).generation).toBe(side.generation);
    resume.shift()!();
    await tick(1);
    expect(order).toEqual(['fg', 'bg']);
    resume.shift()!();
    await tick(1);
    expect(pool.diagnostics().recovery).toMatchObject({ pending: 0, recovered: 2, denied: 1 });
    expect(pool.diagnostics().active).toBe(3);
  });

  it('uses capped exponential backoff, quarantines per installation, and requires manual retry', async () => {
    const calls: number[] = [];
    const pool = setup(
      {
        onFailure: () => {},
        canRecover: () => true,
        recover: () => {
          calls.push(Date.now());
          throw new Error('do not log');
        },
      },
      { backoffMs: 10, maxBackoffMs: 15, maxRetries: 2 }
    );
    const a = await pool.acquire('p', domain, { version: 'v1' });
    await pool.workerFailed('p', a.generation);
    await expect(pool.acquire('p', domain, { version: 'v1' })).rejects.toMatchObject({
      reason: 'backoff',
    });
    await tick(100_000);
    expect(calls).toEqual([10, 25]);
    expect(pool.diagnostics().recovery).toMatchObject({ pending: 0, failed: 2, quarantined: 1 });
    await expect(pool.acquire('p', domain, { version: 'v1' })).rejects.toMatchObject({
      reason: 'quarantined',
    });
    (await pool.acquire('p', domain, { version: 'v2' })).release();
    expect(pool.manualRetry('p', 'v1')).toBe(true);
    (await pool.acquire('p', domain, { version: 'v1' })).release();
  });

  it('cancels both sleeping retries and in-flight authorization when a user disables a plugin', async () => {
    let approve!: (value: boolean) => void;
    const recover = vi.fn();
    const pool = setup({
      onFailure: () => {},
      canRecover: () =>
        new Promise<boolean>((r) => {
          approve = r;
        }),
      recover,
    });
    const a = await pool.acquire('a', domain);
    await pool.acquire('b', domain);
    await pool.slotFailed(a.slot.id);
    await pool.invalidate('a');
    await tick(500);
    await pool.invalidate('b');
    approve(true);
    await tick(5000);
    expect(recover).not.toHaveBeenCalled();
    expect(pool.diagnostics()).toMatchObject({ active: 0, recovery: { pending: 0, running: 0 } });
  });

  it('does not publish after authorization changes while waiting for replacement capacity', async () => {
    let approved = true;
    const recover = vi.fn();
    const pool = setup(
      { onFailure: () => {}, canRecover: () => approved, recover },
      { maxSlots: 1, capacity: 1 }
    );
    const a = await pool.acquire('a', domain);
    await pool.workerFailed('a', a.generation);
    const b = await pool.acquire('b', domain);
    await tick(500);
    expect(pool.diagnostics().waiting).toBe(1);
    approved = false;
    b.release();
    await tick();
    expect(recover).not.toHaveBeenCalled();
    expect(pool.diagnostics().active).toBe(0);
  });

  it('handles missed agent probes, releasing timers without pinging empty slots', async () => {
    const health = vi.fn(async () => false);
    const onFailure = vi.fn();
    const pool = setup({ health, onFailure }, { healthIntervalMs: 10 });
    await pool.acquire('a', domain);
    await tick(30);
    expect(health).toHaveBeenCalledOnce();
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({ reason: 'unresponsive' }));
    expect(pool.diagnostics().slots).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not recover if revocation fails, or if there is no fresh authorization hook', async () => {
    const recover = vi.fn();
    const pool = setup({
      onFailure: () => {
        throw new Error('no cleanup');
      },
      canRecover: () => true,
      recover,
    });
    const a = await pool.acquire('a', domain);
    await pool.workerFailed('a', a.generation);
    await tick(1000);
    await expect(pool.acquire('a', domain)).rejects.toMatchObject({ reason: 'cleanup-failed' });
    const other = setup({ onFailure: () => {}, recover });
    const b = await other.acquire('b', domain);
    await other.workerFailed('b', b.generation);
    await tick(1000);
    expect(recover).not.toHaveBeenCalled();
  });
});

describe('safe point migration', () => {
  it('reserves first, observes cooldown and freezes before revocation, then publishes one replacement', async () => {
    const order: string[] = [];
    let moved!: PoolLease;
    let finish!: () => void;
    const pool = setup(
      {
        onFailure: (event) => {
          if (event.reason !== 'migration') return;
          order.push('revoke');
          return new Promise<void>((resolve) => {
            finish = resolve;
          });
        },
        canRecover: () => true,
        recover: (_, lease) => {
          order.push('publish');
          moved = lease;
        },
      },
      { softLimit: 1, capacity: 2, maxSlots: 2 }
    );
    const a = await pool.acquire('a', domain);
    const b = await pool.acquire('b', domain);
    const safe = () => {
      order.push('freeze');
      return true;
    };
    expect(await pool.migrate('a', a.generation, safe)).toBe(false);
    await tick(5000);
    expect(await pool.migrate('a', a.generation, () => false)).toBe(false);
    expect(order).toEqual([]);
    const moving = pool.migrate('a', a.generation, safe);
    expect(order).toEqual(['freeze', 'revoke']);
    expect(pool.diagnostics().slots.find((s) => s.id === b.slot.id)?.reserved).toBe(1);
    await expect(pool.acquire('a', domain)).rejects.toMatchObject({ reason: 'revoking' });
    finish();
    expect(await moving).toBe(true);
    expect(order).toEqual(['freeze', 'revoke', 'publish']);
    expect(moved.slot).toBe(b.slot);
    expect(moved.generation).not.toBe(a.generation);
    a.release();
    expect(pool.diagnostics().active).toBe(2);
    await tick(120_000);
    expect(pool.diagnostics().slots).toHaveLength(1);
  });

  it('never revives an old writer or leaves a partial replacement if restoration fails', async () => {
    const onFailure = vi.fn();
    const pool = setup(
      {
        onFailure,
        canRecover: () => true,
        recover: () => {
          throw new Error('bind failed');
        },
      },
      { softLimit: 1, cooldownMs: 0 }
    );
    const a = await pool.acquire('a', domain);
    await pool.acquire('b', domain);
    expect(await pool.migrate('a', a.generation, () => true)).toBe(false);
    expect(onFailure.mock.calls.map(([event]) => event.reason)).toEqual([
      'migration',
      'invalidated',
    ]);
    expect(pool.diagnostics()).toMatchObject({ active: 1, migrationFailures: 1 });
  });
});

describe('recovery boundaries', () => {
  it('uses injected time for deadlines, stalls and overload, without probing inactive workers', async () => {
    let now = 100;
    const workerHealth = vi.fn(() => 'overload' as const);
    const throttle = vi.fn();
    const onFailure = vi.fn();
    const pool = setup(
      {
        workerHealth,
        throttle,
        onFailure,
        activity: ({ pluginId }) => {
          if (pluginId === 'idle' || pluginId === 'sleeping') return pluginId;
          return {
            deadlineAt: pluginId === 'expired' ? 100 : 1000,
            lastProgressAt: pluginId === 'stalled' ? 0 : 100,
          };
        },
      },
      {
        progressTimeoutMs: 50,
        clock: {
          now: () => now,
          setTimeout: (fn, ms) => setTimeout(fn, ms),
          clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
        },
      }
    );
    await Promise.all(
      ['expired', 'stalled', 'idle', 'sleeping', 'noisy'].map((id) => pool.acquire(id, domain))
    );
    await pool.checkHealth();
    expect(workerHealth).toHaveBeenCalledOnce();
    expect(throttle).toHaveBeenCalledTimes(3);
    now++;
    await pool.checkHealth();
    expect(onFailure.mock.calls.map(([e]) => e.reason).sort()).toEqual([
      'overload',
      'timeout',
      'timeout',
    ]);
    expect(pool.diagnostics().active).toBe(2);
  });

  it('backs off repeated whole-host exits and stops automatic restarts without blaming its workers', async () => {
    let latest!: PoolLease;
    const pool = setup(
      {
        onFailure: () => {},
        canRecover: () => true,
        recover: (_, lease) => {
          latest = lease;
        },
      },
      { maxRetries: 2, backoffMs: 10 }
    );
    latest = await pool.acquire('a', domain);
    for (const delay of [10, 20]) {
      const old = latest;
      await pool.slotFailed(old.slot.id);
      await expect(pool.acquire('other', domain)).rejects.toMatchObject({ reason: 'host-backoff' });
      await tick(delay - 1);
      expect(latest).toBe(old);
      await tick(1);
      expect(latest.slot.id).not.toBe(old.slot.id);
      expect(pool.isCurrent('a', old.generation)).toBe(false);
      expect(pool.isCurrent('a', latest.generation)).toBe(true);
    }
    await pool.slotFailed(latest.slot.id);
    await tick(500);
    expect(pool.diagnostics()).toMatchObject({
      active: 0,
      recovery: {
        retries: 2,
        failures: [],
        hostFailures: [{ failures: 3, autoRecoveryStopped: true }],
      },
    });
    (await pool.acquire('a', domain)).release();
  });

  it('fences a second exit during publication exactly once and ignores the late completion', async () => {
    let partial!: PoolLease;
    let complete!: () => void;
    const onFailure = vi.fn();
    const pool = setup({
      onFailure,
      canRecover: () => true,
      recover: (_, lease) => {
        partial = lease;
        return new Promise<void>((resolve) => {
          complete = resolve;
        });
      },
    });
    const a = await pool.acquire('a', domain);
    await pool.workerFailed('a', a.generation);
    await tick(500);
    await pool.slotFailed(partial.slot.id);
    complete();
    await pool.invalidate('a');
    await tick(2000);
    expect(onFailure).toHaveBeenCalledTimes(2);
    expect(pool.diagnostics()).toMatchObject({ active: 0, recovery: { pending: 0, recovered: 0 } });
  });

  it('aborts a hung recovery and never leaks its reservation or its old generation', async () => {
    let cancelled = false;
    const pool = setup(
      {
        onFailure: () => {},
        canRecover: () => true,
        recover: (_, __, signal) => {
          signal.addEventListener('abort', () => {
            cancelled = true;
          });
          return new Promise<never>(() => {});
        },
      },
      { maxRetries: 1, recoveryTimeoutMs: 10 }
    );
    const a = await pool.acquire('a', domain);
    await pool.workerFailed('a', a.generation);
    await tick(510);
    expect(cancelled).toBe(true);
    expect(pool.diagnostics()).toMatchObject({
      active: 0,
      recovery: { pending: 0, running: 0, quarantined: 1 },
    });
  });

  it('sheds pressure only at a safe point and suppresses oscillation during cooldown', async () => {
    let hot = '';
    let moved!: PoolLease;
    const pool = setup({
      load: (slot) => ({ cpuPercent: slot.id === hot ? 100 : 0 }),
      onFailure: () => {},
      canRecover: () => true,
      recover: (_, lease) => {
        moved = lease;
      },
    });
    const a = await pool.acquire('a', domain);
    hot = a.slot.id;
    const b = await pool.acquire('b', domain);
    await tick(5000);
    expect(await pool.rebalance(() => false)).toBe(false);
    expect(pool.isCurrent('a', a.generation)).toBe(true);
    expect(await pool.rebalance(() => true)).toBe(true);
    expect(moved.slot).toBe(b.slot);
    hot = b.slot.id;
    expect(await pool.rebalance(() => true)).toBe(false);
  });
});

it('cancels the last startup waiter without launching a replacement', async () => {
  const controller = new AbortController();
  let stopped = false;
  const pool = setup({
    createSlot: (_, __, signal) =>
      new Promise<PoolSlot>((_, reject) => {
        signal.addEventListener('abort', () => {
          stopped = true;
          reject(new Error('aborted'));
        });
      }),
  });
  const waiting = expect(
    pool.acquire('a', domain, { signal: controller.signal })
  ).rejects.toMatchObject({ code: 'STALE_CONTEXT' });
  await tick();
  controller.abort();
  await waiting;
  await tick();
  expect(stopped).toBe(true);
  expect(pool.diagnostics().slots).toHaveLength(0);
});

it('does not retire a reused slot on an old probe response', async () => {
  let finish!: (ok: boolean) => void;
  const pool = setup({
    health: () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
  });
  const a = await pool.acquire('a', domain);
  const checking = pool.checkHealth();
  await tick();
  a.release();
  const b = await pool.acquire('b', domain);
  finish(false);
  await checking;
  expect(pool.isCurrent('b', b.generation)).toBe(true);
  expect(pool.diagnostics().slotFailures).toBe(0);
});

it('does not let a generic recovery hook override a stale installation guard', async () => {
  let authorized = true;
  const recover = vi.fn();
  const pool = setup({ onFailure: () => {}, canRecover: () => true, recover });
  const a = await pool.acquire('a', domain, { isCurrent: () => authorized });
  await pool.workerFailed('a', a.generation);
  authorized = false;
  await tick(500);
  expect(recover).not.toHaveBeenCalled();
  expect(pool.diagnostics().active).toBe(0);
});

it('bounds hung teardown and never allocates uncertain worker capacity', async () => {
  const pool = setup(
    { onFailure: () => new Promise<never>(() => {}) },
    { recoveryTimeoutMs: 10, capacity: 1, maxSlots: 1 }
  );
  await pool.acquire('a', domain);
  const stop = pool.invalidate('a');
  await tick(10);
  await stop;
  expect(pool.diagnostics()).toMatchObject({ blocked: ['a'], slots: [{ reserved: 1 }] });
  const waiting = expect(pool.acquire('b', domain, { timeoutMs: 5 })).rejects.toMatchObject({
    reason: 'wait-timeout',
  });
  await tick(5);
  await waiting;
});

it('honors global domain capacity during concurrent startup without starving the first waiter', async () => {
  const pool = setup();
  const leases = ['A', 'B', 'C', 'D'].map((id) => pool.acquire(id, 'L1:' + id));
  expect(pool.diagnostics().slots).toHaveLength(3);
  const [first] = await Promise.all(leases.slice(0, 3));
  expect(pool.diagnostics()).toMatchObject({ active: 3, waiting: 1 });
  first.release();
  const last = await leases[3];
  expect(last.slot.id).not.toBe(first.slot.id);
  expect(pool.diagnostics().slots).toHaveLength(3);
});

it('does not leak timers or contexts across 20 activation cycles', async () => {
  const pool = setup({ health: () => true }, { healthIntervalMs: 10 });
  for (let i = 0; i < 20; i++) {
    const lease = await pool.acquire('p', domain);
    lease.release();
    expect(pool.diagnostics().active).toBe(0);
  }
  await tick(120000);
  expect(vi.getTimerCount()).toBe(0);
  expect(pool.diagnostics().slots).toHaveLength(0);
});
