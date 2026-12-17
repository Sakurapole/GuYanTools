import type { PoolClock, PoolConfig, PoolLoad, ResolvedConfig } from './types';

const clock: PoolClock = {
  now: () => Date.now(),
  setTimeout(callback, ms) {
    const timer = setTimeout(callback, ms);
    timer.unref?.();
    return timer;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function configure(options: PoolConfig): ResolvedConfig {
  const config: ResolvedConfig = {
    clock,
    random: Math.random,
    maxSlots: 3,
    capacity: 16,
    softLimit: 8,
    queueLimit: 256,
    perPluginQueueLimit: 16,
    waitMs: 30_000,
    startupMs: 10_000,
    agingMs: 5_000,
    cooldownMs: 5_000,
    idleMs: 120_000,
    healthIntervalMs: 10_000,
    probeTimeoutMs: 3_000,
    progressTimeoutMs: 30_000,
    failureWindowMs: 60_000,
    maxRetries: 3,
    backoffMs: 500,
    maxBackoffMs: 30_000,
    recoveryConcurrency: 2,
    recoveryTimeoutMs: 30_000,
    ...options,
  };
  for (const [key, value] of Object.entries(config)) {
    if (key === 'clock' || key === 'random') continue;
    const min = ['cooldownMs', 'maxRetries', 'healthIntervalMs'].includes(key) ? 0 : 1;
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < min ||
      value > 2_147_483_647
    )
      throw new RangeError(key);
  }
  config.maxSlots = Math.min(config.maxSlots, 3);
  config.capacity = Math.min(config.capacity, 16);
  config.softLimit = Math.min(config.softLimit, config.capacity);
  return config;
}

/** Missing samples remain unknown in diagnostics. Never attribute slot cost to workers. */
export function sample(load: PoolLoad = {}): PoolLoad {
  const result: PoolLoad = {};
  for (const key of ['cpuPercent', 'privateMiB', 'queueMs', 'updatesPerSecond'] as const) {
    const value = load[key];
    if (value !== undefined && Number.isFinite(value) && value >= 0) result[key] = value;
  }
  return result;
}

export function pressure(load: PoolLoad): number {
  return (
    (load.cpuPercent ?? 0) / 80 +
    (load.privateMiB ?? 0) / 512 +
    (load.queueMs ?? 0) / 250 +
    (load.updatesPerSecond ?? 0) / 120
  );
}

/** Timeout is enforced even if a transport ignores cancellation. */
export async function bounded<T>(
  config: ResolvedConfig,
  ms: number,
  controller: AbortController,
  run: (signal: AbortSignal) => T | Promise<T>
): Promise<T> {
  const { signal } = controller;
  if (signal.aborted) throw new Error('cancelled');
  const timer = config.clock.setTimeout(() => controller.abort(), ms);
  let abort: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(new Error('cancelled'));
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([
      cancelled,
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        return run(signal);
      }),
    ]);
  } finally {
    config.clock.clearTimeout(timer);
    signal.removeEventListener('abort', abort!);
  }
}
