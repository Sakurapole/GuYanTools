import { cpus } from 'node:os';
import { readProcessCounters, type ProcessCounters } from '@guyantools/core';
import type { RuntimeProcessUsage } from '@/contracts/plugin_runtime_metrics';

type Reading = RuntimeProcessUsage & { creationTime: number };

// Electron does not enumerate spawn() children. Sample only current host-owned
// PIDs and keep one baseline per live PID, without a background polling loop.
export class ChildProcessSampler {
  private previous = new Map<number, { at: number; counters: ProcessCounters; usage: Reading }>();
  constructor(
    private readonly read = readProcessCounters,
    private readonly processors = Math.max(1, cpus().length),
    private readonly clock = () => performance.now()
  ) {}

  sample(pids: number[]) {
    const result = new Map<number, Reading>();
    const requested = new Set(pids.filter((pid) => Number.isSafeInteger(pid) && pid > 0));
    const before = this.previous;
    this.previous = new Map();
    if (!requested.size || !this.read) return result;
    const at = this.clock();
    let rows: ProcessCounters[];
    try {
      rows = this.read([...requested]);
    } catch {
      return result;
    }
    for (const counters of rows) {
      const { pid, cpuMs, creationMs, workingSetKib, privateKib } = counters;
      if (!requested.has(pid)) continue;
      const last = before.get(pid);
      const usage: Reading = {
        creationTime: creationMs,
        workingSetKiB: workingSetKib,
        privateKiB: privateKib,
      };
      if (last && last.counters.creationMs === creationMs && cpuMs >= last.counters.cpuMs) {
        // Multiple surfaces can request a snapshot on the same turn.
        if (at - last.at < 250) {
          this.previous.set(pid, last);
          result.set(pid, { ...usage, cpuPercent: last.usage.cpuPercent });
          continue;
        }
        usage.cpuPercent = Math.min(
          100,
          (100 * (cpuMs - last.counters.cpuMs)) / (at - last.at) / this.processors
        );
      }
      result.set(pid, usage);
      this.previous.set(pid, { at, counters, usage });
    }
    return result;
  }
}
