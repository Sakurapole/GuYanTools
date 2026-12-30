import os from 'node:os';
import type { PluginSystemResourceUsage } from '@guyantools/plugin-sdk';

interface CpuReading {
  cores: number;
  idle: number;
  total: number;
}

type Source = Pick<typeof os, 'cpus' | 'totalmem' | 'freemem'>;

function cpuReading(source: Source): CpuReading | undefined {
  try {
    const cores = source.cpus();
    if (!cores.length) return;
    let idle = 0;
    let total = 0;
    for (const { times } of cores) {
      idle += times.idle;
      total += times.idle + times.user + times.nice + times.sys + times.irq;
    }
    if (Number.isFinite(total) && idle >= 0 && total >= idle) {
      return { cores: cores.length, idle, total };
    }
  } catch {
    // Some hosts do not expose processor counters.
  }
}

function usedPercent(idle: number, total: number): number | null {
  return Number.isFinite(total) && total > 0 && idle >= 0 && idle <= total
    ? Math.round(((total - idle) / total) * 100)
    : null;
}

function memoryPercent(source: Source): number | null {
  try {
    return usedPercent(source.freemem(), source.totalmem());
  } catch {
    return null;
  }
}

/** One cache per host. No timers, process list, device names or per-core data leave this service. */
export function createResourceSampler(source: Source = os, clock: () => number = Date.now) {
  let previous: CpuReading | undefined;
  let last: PluginSystemResourceUsage | undefined;
  return (): PluginSystemResourceUsage => {
    const sampledAt = clock();
    const elapsed = last ? sampledAt - last.sampledAt : Infinity;
    if (last && elapsed >= 0 && elapsed < 1000) return last;
    const current = cpuReading(source);
    const cpuPercent =
      current && previous && current.cores === previous.cores && elapsed >= 1000 && elapsed <= 5000
        ? usedPercent(current.idle - previous.idle, current.total - previous.total)
        : null;
    previous = current;
    last = Object.freeze({ sampledAt, cpuPercent, memoryPercent: memoryPercent(source) });
    return last;
  };
}
