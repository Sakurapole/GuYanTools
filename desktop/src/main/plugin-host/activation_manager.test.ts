import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { PluginActivationManager, type PluginActivationHooks } from './activation_manager';

const id = 'demo.plugin';
const trigger = 'onCommand:demo.plugin.run';
const lazy = { activationEvents: ['onCommand'], idleTimeoutMs: 100 } as const;
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function setup(extra: Partial<PluginActivationHooks> = {}) {
  const authorize = vi.fn<PluginActivationHooks['authorize']>(() => true);
  const start = vi.fn(async () => {});
  const stop = vi.fn(async () => {});
  const manager = new PluginActivationManager({ authorize, start, stop, ...extra });
  manager.register(id, lazy);
  return { manager, authorize, start, stop };
}

describe('PluginActivationManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it('registers a batch without launching it and checks authorization for every request', async () => {
    const { manager, start, authorize } = setup();
    for (let i = 0; i < 100; i++) manager.register('p' + i, lazy);
    expect(manager.snapshot(id)?.state).toBe('registered');
    expect(vi.getTimerCount()).toBe(0);
    await expect(manager.wake(id, 'onPage:home')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    authorize.mockReturnValueOnce(false);
    await expect(manager.wake(id, trigger)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(start).not.toHaveBeenCalled();
    await manager.wake(id, trigger);
    authorize.mockReturnValueOnce(false);
    await expect(manager.wake(id, trigger)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(start).toHaveBeenCalledOnce();
    await manager.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('keeps implicit pooled page and widget triggers without granting startup', async () => {
    const { manager, start } = setup();
    await manager.unregister(id);
    manager.register(id, { workerRuntime: 'pooled' });
    await expect(manager.wake(id, 'onStartup')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await Promise.all([manager.wake(id, 'onPage:main'), manager.wake(id, 'onWidgetVisible:clock')]);
    expect(start).toHaveBeenCalledOnce();
    expect(manager.snapshot(id).idle).toBe(true);
    await manager.dispose();
  });
  it('coalesces simultaneous wake requests and records one successful activation', async () => {
    const { manager, start } = setup();
    const ready = deferred();
    start.mockReturnValueOnce(ready.promise);
    const all = Promise.all(Array.from({ length: 20 }, () => manager.wake(id, trigger)));
    await vi.advanceTimersByTimeAsync(0);
    expect(start).toHaveBeenCalledOnce();
    expect(manager.snapshot(id)).toMatchObject({ state: 'activating', activationCount: 0 });
    ready.resolve();
    await all;
    expect(manager.snapshot(id)).toMatchObject({
      state: 'running',
      activationCount: 1,
      lastActivatedAt: Date.now(),
      lastEvent: trigger,
    });
    await manager.dispose();
  });
  it('rolls back a failed launch once and retries on the next request', async () => {
    const { manager, start, stop } = setup();
    start.mockRejectedValueOnce(new Error('not ready'));
    await expect(
      Promise.all([manager.wake(id, trigger), manager.wake(id, trigger)])
    ).rejects.toThrow('not ready');
    expect(stop).toHaveBeenCalledOnce();
    expect(manager.snapshot(id)).toMatchObject({ state: 'failed', activationCount: 0 });
    await manager.wake(id, trigger);
    expect(manager.snapshot(id)).toMatchObject({ state: 'running', activationCount: 1 });
    await manager.dispose();
  });
  it('bounds readiness and ignores late completion', async () => {
    const ready = deferred();
    let signal!: AbortSignal;
    const { manager, stop } = setup({
      start: (_, __, s) => {
        signal = s;
        return ready.promise;
      },
    });
    const check = expect(manager.wake(id, trigger)).rejects.toThrow('PLUGIN_WORKER_READY_TIMEOUT');
    await vi.advanceTimersByTimeAsync(10000);
    await check;
    expect(signal.aborted).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
    ready.resolve();
    await Promise.resolve();
    expect(manager.snapshot(id)?.state).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('cancels startup during disable, with one cleanup even for parallel unregister', async () => {
    const { manager, start, stop } = setup();
    start.mockReturnValueOnce(deferred().promise);
    const check = expect(manager.wake(id, trigger)).rejects.toMatchObject({
      code: 'PLUGIN_DISABLED',
    });
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all([manager.unregister(id), manager.unregister(id), check]);
    expect(stop).toHaveBeenCalledOnce();
    expect(manager.snapshot(id)).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    await expect(manager.wake(id, trigger)).rejects.toMatchObject({ code: 'PLUGIN_DISABLED' });
  });
  it('protects operations until the final release and suspends after a fresh delay', async () => {
    const { manager, start, stop } = setup();
    const [a, b] = await Promise.all([manager.acquire(id, trigger), manager.acquire(id, trigger)]);
    a();
    a();
    await vi.advanceTimersByTimeAsync(200);
    expect(await manager.suspend(id)).toBe(false);
    expect(manager.snapshot(id)?.leases).toBe(1);
    b();
    await vi.advanceTimersByTimeAsync(99);
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(stop).toHaveBeenCalledOnce();
    expect(manager.snapshot(id)?.state).toBe('suspended');
    await manager.wake(id, 'manual');
    expect(start).toHaveBeenCalledTimes(2);
    await manager.dispose();
  });
  it('protects running jobs, active pages, and approved residence', async () => {
    let busy = true,
      pages = true,
      approved = true;
    const { manager, stop } = setup({
      hasRunningJobs: async () => busy,
      hasActivePages: () => pages,
      isResidentApproved: () => approved,
    });
    await manager.unregister(id);
    manager.register(id, { ...lazy, keepAlive: true });
    await manager.wake(id, trigger);
    await vi.advanceTimersByTimeAsync(100);
    busy = false;
    manager.refresh(id);
    await vi.advanceTimersByTimeAsync(100);
    pages = false;
    manager.refresh(id);
    await vi.advanceTimersByTimeAsync(100);
    expect(stop).not.toHaveBeenCalled();
    approved = false;
    manager.refresh(id);
    await vi.advanceTimersByTimeAsync(100);
    expect(stop).toHaveBeenCalledOnce();
    await manager.dispose();
  });
  it('rechecks the pool request after async guards and preserves the original idle timer', async () => {
    const gate = deferred();
    const { manager, stop } = setup({
      hasRunningJobs: async () => {
        await gate.promise;
        return false;
      },
    });
    await manager.wake(id, trigger);
    const deadline = manager.snapshot(id)?.idleDeadline;
    let needed = true;
    const suspension = manager.suspend(id, () => needed);
    needed = false;
    gate.resolve();
    expect(await suspension).toBe(false);
    expect(stop).not.toHaveBeenCalled();
    expect(manager.snapshot(id)?.idleDeadline).toBe(deadline);
    await vi.advanceTimersByTimeAsync(100);
    expect(stop).toHaveBeenCalledOnce();
    await manager.dispose();
  });
  it('prevents sleep after activity during asynchronous job checks', async () => {
    const gate = deferred();
    const { manager, stop } = setup({
      hasRunningJobs: async () => {
        await gate.promise;
        return false;
      },
    });
    await manager.wake(id, trigger);
    await vi.advanceTimersByTimeAsync(100);
    const release = await manager.acquire(id, trigger);
    gate.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(stop).not.toHaveBeenCalled();
    release();
    await manager.dispose();
  });
  it('serializes wake behind an in-flight stop and coalesces cleanup', async () => {
    const gate = deferred();
    const { manager, start, stop } = setup();
    stop.mockReturnValueOnce(gate.promise);
    await manager.wake(id, trigger);
    const stopping = Promise.all([manager.suspend(id), manager.suspend(id)]);
    await vi.advanceTimersByTimeAsync(0);
    const waking = manager.wake(id, trigger);
    await vi.advanceTimersByTimeAsync(0);
    expect(stop).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledOnce();
    gate.resolve();
    await stopping;
    await waking;
    expect(start).toHaveBeenCalledTimes(2);
    await Promise.all([manager.dispose(), manager.dispose()]);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('invalidates stale leases after a worker exit without granting undeclared residency', async () => {
    const { manager, stop } = setup();
    await manager.unregister(id);
    manager.register(id, {});
    const stale = await manager.acquire(id, 'onStartup');
    manager.markStopped(id);
    const current = await manager.acquire(id, trigger);
    stale();
    expect(manager.snapshot(id)?.leases).toBe(1);
    current();
    await vi.advanceTimersByTimeAsync(60000);
    expect(stop).toHaveBeenCalledOnce();
    await manager.dispose();
    expect(() => manager.register(id, lazy)).toThrow('PLUGIN_DISABLED');
  });
  it('does not grant residency without approval or without an explicit request', async () => {
    const { manager, stop } = setup();
    await manager.unregister(id);
    manager.register(id, { ...lazy, keepAlive: true });
    await manager.wake(id, trigger);
    await vi.advanceTimersByTimeAsync(100);
    expect(stop).toHaveBeenCalledOnce();
    await manager.dispose();
    const other = setup({ isResidentApproved: () => true });
    await other.manager.wake(id, trigger);
    await vi.advanceTimersByTimeAsync(100);
    expect(other.stop).toHaveBeenCalledOnce();
    await other.manager.dispose();
  });
  it('rejects a stale authorization when an installation has been replaced', async () => {
    const gate = deferred();
    const { manager, start } = setup({ authorize: () => gate.promise });
    const pending = manager.acquire(id, trigger);
    await manager.unregister(id);
    manager.register(id, lazy);
    gate.resolve();
    await expect(pending).rejects.toMatchObject({ code: 'PLUGIN_DISABLED' });
    expect(start).not.toHaveBeenCalled();
    expect(manager.snapshot(id)?.leases).toBe(0);
    await manager.dispose();
  });
  it('retries failed cleanup before allowing a new launch', async () => {
    const { manager, start, stop } = setup();
    await manager.wake(id, trigger);
    stop.mockRejectedValueOnce(new Error('close failed'));
    await expect(manager.suspend(id)).rejects.toThrow('close failed');
    expect(manager.snapshot(id)?.state).toBe('failed');
    await manager.wake(id, trigger);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(stop.mock.invocationCallOrder[1]).toBeLessThan(start.mock.invocationCallOrder[1]);
    await manager.dispose();
  });
  it.each(['onPage:editor', 'onWidgetVisible:stats', 'onEvent:app.started'] as const)(
    'wakes on %s and resumes after the default idle period',
    async (event) => {
      const { manager, start, stop } = setup();
      await manager.unregister(id);
      manager.register(id, { activationEvents: [event] });
      await manager.wake(id, event);
      await vi.advanceTimersByTimeAsync(59999);
      expect(stop).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(manager.snapshot(id)?.state).toBe('suspended');
      await manager.wake(id, event);
      expect(start).toHaveBeenCalledTimes(2);
      await manager.dispose();
    }
  );
  it('reports separate owners, enforces deadlines and cancels outstanding work on disable', async () => {
    const { manager } = setup();
    const owner = new AbortController();
    const command = await manager.acquireLease(id, trigger, {
      kind: 'command',
      owner: 'one',
      timeoutMs: 40,
    });
    const media = await manager.acquireLease(id, trigger, {
      kind: 'media',
      owner: 'service',
      reason: 'playback',
    });
    const task = await manager.acquireLease(id, trigger, {
      kind: 'background',
      owner: 'job',
      signal: owner.signal,
    });
    const active = manager.snapshot(id);
    expect(active.blockers).toEqual(['command', 'playback', 'background']);
    expect(active.leaseDetails[0]).toMatchObject({
      owner: 'one',
      createdAt: Date.now(),
      deadline: Date.now() + 40,
    });
    expect(active.idleDeadline).toBeUndefined();
    owner.abort();
    expect(task.signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(40);
    expect(command.signal.aborted).toBe(true);
    command.release();
    command.cancel();
    expect(await manager.suspend(id)).toBe(false);
    expect(manager.snapshot(id).blockers).toEqual(['playback']);
    await manager.unregister(id);
    expect(media.signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('requires approval for resident holds and checks playback separately from widgets', async () => {
    let playing = true;
    const { manager, stop } = setup({ hasActivePlayback: () => playing });
    await expect(
      manager.acquireLease(id, trigger, { kind: 'resident', owner: 'worker' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await manager.wake(id, trigger);
    await vi.advanceTimersByTimeAsync(100);
    expect(manager.snapshot(id).blockers).toEqual(['media']);
    playing = false;
    manager.refresh(id);
    await vi.advanceTimersByTimeAsync(100);
    expect(stop).toHaveBeenCalledOnce();
    await manager.dispose();
  });
  it('merges overdue idle checks on OS resume and ignores a stale timer after re-registration', async () => {
    let now = 0;
    const timers: Array<() => void> = [];
    const { manager, stop } = setup({
      clock: {
        now: () => now,
        setTimeout: (callback, delay) => {
          timers.push(callback);
          return setTimeout(callback, delay);
        },
        clearTimeout: (timer) => clearTimeout(timer),
      },
    });
    await manager.wake(id, trigger);
    const stale = timers.at(-1)!;
    now = 5000;
    manager.resume();
    manager.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(stop).toHaveBeenCalledOnce();
    await manager.unregister(id);
    manager.register(id, lazy);
    await manager.wake(id, trigger);
    stale();
    await vi.advanceTimersByTimeAsync(0);
    expect(stop).toHaveBeenCalledOnce();
    expect(manager.snapshot(id).idleDeadline).toBe(5100);
    await manager.dispose();
  });
  it('does not restart an expired owner after stop and wake overlap', async () => {
    const gate = deferred();
    const { manager, stop, start } = setup();
    await manager.wake(id, trigger);
    stop.mockReturnValueOnce(gate.promise);
    const stopping = manager.suspend(id);
    await vi.advanceTimersByTimeAsync(0);
    const owner = new AbortController();
    const queued = manager.acquire(id, trigger, {
      kind: 'visible',
      owner: 'widget',
      signal: owner.signal,
    });
    await vi.advanceTimersByTimeAsync(0);
    owner.abort();
    gate.resolve();
    await stopping;
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    expect(manager.snapshot(id).state).toBe('suspended');
    expect(start).toHaveBeenCalledOnce();
    await manager.dispose();
  });
  it('keeps the acquired lease valid if a worker exits during authorization', async () => {
    const gate = deferred();
    const { manager, authorize } = setup();
    await manager.wake(id, trigger);
    authorize.mockImplementationOnce(() => gate.promise);
    const pending = manager.acquire(id, trigger);
    manager.markStopped(id);
    gate.resolve();
    const release = await pending;
    expect(manager.snapshot(id)).toMatchObject({ state: 'running', leases: 1 });
    await vi.advanceTimersByTimeAsync(100);
    expect(manager.snapshot(id)?.state).toBe('running');
    release();
    await manager.dispose();
  });
});
