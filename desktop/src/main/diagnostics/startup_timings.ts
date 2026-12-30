import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface LaunchTimings {
  startedAt: number;
  forgeAt: number;
  timings: { id: string; cached: boolean; ms: number }[];
}

const targets = ['renderer', 'main', 'preload', 'preload-plugin', 'sync-worker', 'plugin-worker'];

function row(stage: string, task: string, status: string, ms: number) {
  return {
    阶段: stage,
    任务: task,
    状态: status,
    '耗时 (ms)': Number.isFinite(ms) ? Math.max(0, Math.round(ms * 10) / 10) : '—',
  };
}

export function createStartupTimings(payload: string, dir: string) {
  const electronAt = Date.now();
  let last = performance.now();
  const stages: ReturnType<typeof row>[] = [];
  function mark(label: string) {
    const now = performance.now();
    stages.push(row('应用', label, '完成', now - last));
    last = now;
  }

  function ready() {
    const readyAt = Date.now();
    mark('主窗口加载与 Vue 挂载');
    try {
      const { startedAt, forgeAt, timings } = JSON.parse(payload) as LaunchTimings;
      const cachedCount = timings.filter((task) => task.cached).length;
      const rows = timings.map(({ id, cached, ms }) => {
        const nativeApp = id.startsWith('native-') && id !== 'native-core';
        return row(
          nativeApp ? '原生应用' : '准备',
          nativeApp ? id.slice('native-'.length) : id,
          cached ? '缓存命中' : '已构建',
          ms
        );
      });
      rows.push(row('汇总', '启动前准备', '完成', forgeAt - startedAt));
      for (const target of targets) {
        const server = target === 'renderer';
        let ms = NaN;
        try {
          ms = Number(readFileSync(path.join(dir, target), 'utf8'));
        } catch {
          // A missing timing sample must not prevent the startup summary.
        }
        rows.push(
          row('Vite', server ? '渲染端开发服务器' : target, server ? '已监听' : '已构建', ms)
        );
      }
      rows.push(row('汇总', 'Forge 启动（含 Vite）', '完成', electronAt - forgeAt));
      const total = readyAt - startedAt;
      rows.push(...stages, row('汇总', '应用初始化', '完成', readyAt - electronAt));
      rows.push(row('总计', '启动至主窗口就绪', '成功', total));

      // Forge clears .vite on a new launch. A main-process hot restart reuses it.
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'reported'), '', { flag: 'wx' });
      console.log(
        `\n[启动成功] GuYanTools · ${(total / 1000).toFixed(2)} s · 前置任务 ${timings.length - cachedCount} 项构建，${cachedCount} 项缓存命中`
      );
      console.table(rows);
      console.log('缓存命中显示检查耗时。汇总与总计按实际经过时间计算，含并行任务。');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        console.warn('[startup] 无法输出启动耗时', error);
      }
    }
  }

  return { mark, ready };
}
