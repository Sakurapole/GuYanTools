import type { PluginResourceRow } from '@/contracts/process_manager';
import type { PluginRuntimeStatus } from '@/contracts/plugin_runtime_metrics';

const labels: Record<PluginRuntimeStatus, string> = {
  registered: '已注册',
  queued: '排队中',
  restricted: '受限',
  running: '运行中',
  idle: '待激活',
  activating: '启动中',
  suspended: '已休眠',
  suspending: '休眠中',
  disabled: '已停用',
  error: '异常',
};

export function isRunningPlugin(row: PluginResourceRow) {
  return (
    row.status === 'running' &&
    (row.runtimeCount > 0 || row.processCount > 0 || !!row.activePlayback)
  );
}

export function pluginStatus(row: PluginResourceRow) {
  if (row.nativeState === 'hidden') return '后台运行';
  if (row.activePlayback) return '播放中';
  return labels[row.status];
}

export function formatCpu(percent?: number) {
  return percent === undefined ? '—' : percent.toFixed(1) + '%';
}

export function formatMemory(kib?: number) {
  if (kib === undefined) return '—';
  if (kib >= 1024 * 1024) return (kib / (1024 * 1024)).toFixed(2) + ' GiB';
  if (kib >= 1024) return (kib / 1024).toFixed(1) + ' MiB';
  return Math.round(kib) + ' KiB';
}

export function comparePluginActivity(a: PluginResourceRow, b: PluginResourceRow) {
  return (
    Number(isRunningPlugin(b)) - Number(isRunningPlugin(a)) ||
    Number(!!b.startedOnStartup) - Number(!!a.startedOnStartup) ||
    (b.workingSetKiB ?? -1) - (a.workingSetKiB ?? -1) ||
    a.pluginId.localeCompare(b.pluginId)
  );
}
