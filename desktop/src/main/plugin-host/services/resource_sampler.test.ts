import type { CpuInfo } from 'node:os';
import { expect, it, vi } from 'vitest';
import { createResourceSampler } from './resource_sampler';

function core(idle: number, user: number): CpuInfo {
  return { model: 'private', speed: 100, times: { idle, user, nice: 0, sys: 0, irq: 0 } };
}

it('coalesces a burst across consumers and measures CPU deltas without exposing counters', () => {
  let now = 100;
  const source = {
    cpus: vi.fn(() => [core(80, 20), core(20, 80)]),
    totalmem: vi.fn(() => 1024),
    freemem: vi.fn(() => 256),
  };
  const sample = createResourceSampler(source, () => now);
  const first = sample();
  expect(first).toEqual({ sampledAt: 100, cpuPercent: null, memoryPercent: 75 });
  expect(Object.isFrozen(first)).toBe(true);
  now += 999;
  for (let i = 0; i < 100; i++) expect(sample()).toBe(first);
  expect(source.cpus).toHaveBeenCalledTimes(1);
  expect(source.freemem).toHaveBeenCalledTimes(1);
  now++;
  source.cpus.mockReturnValue([core(110, 90), core(30, 170)]);
  expect(sample()).toEqual({ sampledAt: 1100, cpuPercent: 80, memoryPercent: 75 });
  now += 5001;
  source.cpus.mockReturnValue([core(120, 100), core(40, 180)]);
  expect(sample().cpuPercent).toBeNull();
  now -= 6000;
  expect(sample().cpuPercent).toBeNull();
});

it('does not report idle CPU for missing, restarted or mismatched counters', () => {
  let now = 0;
  const cpus = vi.fn(() => [core(10, 8)]);
  const source = { cpus, totalmem: () => 10, freemem: vi.fn(() => 4) };
  const sample = createResourceSampler(source, () => (now += 1000));
  expect(sample().cpuPercent).toBeNull();
  expect(sample().cpuPercent).toBeNull();
  cpus.mockReturnValue([core(9, 11)]);
  expect(sample().cpuPercent).toBeNull();
  cpus.mockReturnValue([core(19, 11), core(12, 17)]);
  expect(sample().cpuPercent).toBeNull();
  cpus.mockReturnValue([]);
  expect(sample().cpuPercent).toBeNull();
  cpus.mockImplementationOnce(() => {
    throw new Error('unavailable');
  });
  expect(sample()).toMatchObject({ cpuPercent: null, memoryPercent: 60 });
  cpus.mockReturnValue([core(0, 1)]);
  source.freemem.mockImplementationOnce(() => {
    throw new Error('unavailable');
  });
  expect(sample()).toMatchObject({ cpuPercent: null, memoryPercent: null });
  cpus.mockReturnValue([core(0, 2)]);
  source.freemem.mockReturnValue(11);
  expect(sample()).toMatchObject({ cpuPercent: 100, memoryPercent: null });
  cpus.mockReturnValue([core(9, 2)]);
  expect(sample().cpuPercent).toBe(0);
});
