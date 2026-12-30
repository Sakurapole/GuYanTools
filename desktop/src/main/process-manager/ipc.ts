import { app, BrowserWindow, ipcMain } from 'electron';
import type { GpuInfoSummary, ProcessInfo, TaskManagerSnapshot } from '@/contracts/process_manager';
import type { PluginHost } from '../plugin-host';

let registered = false;

/**
 * 将 Electron ProcessMetric 转换为 renderer 友好的 ProcessInfo，
 * 同时关联 BrowserWindow 信息（仅 Tab 类型）。
 */
function buildProcessInfoList(
  labels: ReadonlyMap<number, string>,
  metrics = app.getAppMetrics()
): ProcessInfo[] {
  const windows = BrowserWindow.getAllWindows();

  // 预建 pid → window 映射
  const windowByPid = new Map<number, BrowserWindow>();
  for (const win of windows) {
    if (win.isDestroyed()) continue;
    try {
      const pid = win.webContents.getOSProcessId();
      if (pid) windowByPid.set(pid, win);
    } catch {
      // webContents 可能已销毁
    }
  }

  return metrics.map((m) => {
    // Electron 37 MemoryInfo 字段通过类型断言访问，兼容平台差异
    const mem = m.memory as unknown as Record<string, number>;
    const info: ProcessInfo = {
      pid: m.pid,
      type: m.type,
      name: labels.get(m.pid) || m.name || m.serviceName || m.type,
      pluginManaged: labels.has(m.pid),
      serviceName: m.serviceName,
      cpuPercent: m.cpu.percentCPUUsage ?? 0,
      cpuIdleWakeups: m.cpu.idleWakeupsPerSecond ?? 0,
      memoryWorkingSet: mem.workingSetSize ?? 0,
      memoryPeakWorkingSet: mem.peakWorkingSetSize ?? 0,
      memoryPrivate: mem.privateBytes ?? 0,
      memoryShared: mem.sharedBytes ?? 0,
      creationTime: m.creationTime,
      sandboxed: m.sandboxed,
      integrityLevel: m.integrityLevel,
    };

    if (m.type === 'Tab') {
      const win = windowByPid.get(m.pid);
      if (win) {
        try {
          info.windowTitle = win.getTitle();
          info.windowUrl = win.webContents.getURL();
          info.windowId = win.id;
        } catch {
          // 窗口可能已销毁
        }
      }
    }

    return info;
  });
}

export function registerProcessManagerIpcHandlers(
  pluginLabels: () => ReadonlyMap<number, string> = () => new Map(),
  host?: Pick<PluginHost, 'isTaskManager' | 'samplePluginResources'>
) {
  if (registered) return;

  // Only this overlay gets the summary. Debug details and management IPC remain main-only.
  ipcMain.handle('process-manager:snapshot', (event): TaskManagerSnapshot => {
    if (!host?.isTaskManager(event.sender.id)) throw new Error('TASK_MANAGER_ONLY');
    const labels = pluginLabels();
    let metrics: Electron.ProcessMetric[] = [];
    try {
      metrics = app.getAppMetrics();
    } catch {
      // Keep lifecycle and external measurements available during renderer shutdown.
    }
    const { rows, externalUsage } = host.samplePluginResources(metrics);
    const processes = buildProcessInfoList(labels, metrics);
    const seen = new Set(processes.map((p) => p.pid));
    for (const [pid, name] of labels) {
      if (seen.has(pid)) continue;
      const reading = externalUsage.get(pid);
      if (!reading && !rows.some((row) => row.pids?.includes(pid))) continue;
      processes.push({
        pid,
        name,
        type: 'Plugin',
        pluginManaged: true,
        cpuPercent: reading?.cpuPercent,
        memoryWorkingSet: reading?.workingSetKiB,
        memoryPrivate: reading?.privateKiB ?? 0,
        creationTime: reading?.creationTime ?? 0,
        memoryPeakWorkingSet: 0,
        memoryShared: 0,
        cpuIdleWakeups: 0,
      });
    }
    const plugins = rows.map((row) => ({
      pluginId: row.pluginId,
      displayName: row.displayName,
      status: row.status,
      runtimeCount: row.runtimeCount,
      processCount: row.processCount,
      pids: row.pids,
      sharedProcessCount: row.sharedProcessCount,
      partial: row.partial,
      cpuPercent: row.cpuPercent,
      workingSetKiB: row.workingSetKiB,
      privateKiB: row.privateKiB,
      nativeState: row.nativeState,
      startedOnStartup: row.startedOnStartup,
      childProcessCount: row.childProcessCount,
      remoteSessionCount: row.remoteSessionCount,
      activePlayback: row.activePlayback,
    }));
    return { processes, plugins };
  });

  ipcMain.handle('process-manager:list', async () => {
    return buildProcessInfoList(pluginLabels());
  });

  ipcMain.handle('process-manager:gpu-info', async () => {
    try {
      const gpuInfo = (await app.getGPUInfo('basic')) as Record<string, unknown> | null;
      const featureStatus = app.getGPUFeatureStatus() as unknown as Record<string, string>;
      const gpuDevice = (gpuInfo?.gpuDevice as Array<Record<string, string>> | undefined)?.[0];
      const summary: GpuInfoSummary = {
        vendor: gpuDevice?.vendorString ?? 'Unknown',
        device: gpuDevice?.deviceString ?? 'Unknown',
        driverVersion: (gpuInfo?.driverVersion as string) ?? 'Unknown',
        featureStatus: { ...featureStatus },
      };
      return summary;
    } catch {
      return null;
    }
  });

  ipcMain.handle('process-manager:kill', async (_event, pid: number) => {
    if (!Number.isSafeInteger(pid) || pid <= 0) {
      return { ok: false, message: '无效的进程 ID' };
    }

    // Ending a shared renderer here would also evict unrelated plugins.
    if (pluginLabels().has(pid)) {
      return {
        ok: false,
        message: '插件进程和共享服务由宿主管理，请在插件管理中单独停用插件或停止播放。',
      };
    }
    // 优先通过窗口关闭渲染进程（更安全）
    const windows = BrowserWindow.getAllWindows();
    for (const win of windows) {
      if (win.isDestroyed()) continue;
      try {
        if (win.webContents.getOSProcessId() === pid) {
          win.destroy();
          return { ok: true };
        }
      } catch {
        // 窗口可能已销毁
      }
    }

    // 其他进程（Utility / GPU 等）直接 kill
    try {
      process.kill(pid);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  });

  registered = true;
}
