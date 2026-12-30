import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStartupTimings } from './startup_timings';

describe('development startup timings', () => {
  const directories: string[] = [];

  function tempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'guyantools-startup-'));
    directories.push(dir);
    return dir;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('reports once on renderer readiness, including cache checks, parallel builds and Vite', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'main'), '81.25');
    const payload = JSON.stringify({
      startedAt: 1000,
      forgeAt: 2000,
      timings: [
        { id: 'ui-core', cached: false, ms: 920 },
        { id: 'plugin-sdk', cached: false, ms: 800 },
        { id: 'native-core', cached: true, ms: 3 },
      ],
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const table = vi.spyOn(console, 'table').mockImplementation(() => {});
    const now = vi.spyOn(Date, 'now').mockReturnValue(3000);
    const report = createStartupTimings(payload, dir);
    report.mark('插件宿主');
    expect(table).not.toHaveBeenCalled();
    now.mockReturnValue(3600);
    report.ready();
    createStartupTimings(payload, dir).ready();
    expect(table).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain('2.60 s · 前置任务 2 项构建，1 项缓存命中');
    const rows = table.mock.calls[0][0];
    expect(rows).toEqual(
      expect.arrayContaining([
        { 阶段: '准备', 任务: 'native-core', 状态: '缓存命中', '耗时 (ms)': 3 },
        { 阶段: 'Vite', 任务: 'main', 状态: '已构建', '耗时 (ms)': 81.3 },
        { 阶段: '汇总', 任务: '启动前准备', 状态: '完成', '耗时 (ms)': 1000 },
        { 阶段: '总计', 任务: '启动至主窗口就绪', 状态: '成功', '耗时 (ms)': 2600 },
      ])
    );
  });

  it('keeps the application running when the optional report cannot be read', () => {
    const table = vi.spyOn(console, 'table').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => createStartupTimings('invalid', tempDir()).ready()).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
    expect(table).not.toHaveBeenCalled();
  });
});
