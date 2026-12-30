import { MAX_PLUGIN_LOG_MESSAGE, type PluginLogLevel } from '@/contracts/plugin_runtime_logs';
import type { WorkerOutbound } from '@/contracts/plugin_execution';

export function workerConsole(post: (message: WorkerOutbound) => void) {
  let windowStart = 0;
  let count = 0;
  return (level: PluginLogLevel, message: string) => {
    const now = Date.now();
    if (now - windowStart >= 1000) {
      windowStart = now;
      count = 0;
    }
    if (count++ >= 100) return;
    post({ type: 'console', level, message: message.slice(0, MAX_PLUGIN_LOG_MESSAGE) });
  };
}

export const workerConsoleLevels = {
  debug: 'debug',
  log: 'info',
  info: 'info',
  warn: 'warn',
  error: 'error',
} as const;

export function formatWorkerConsole(args: unknown[]): string {
  return args
    .slice(0, 16)
    .map((value) => {
      try {
        if (value instanceof Error)
          return (value.stack ?? value.message).slice(0, MAX_PLUGIN_LOG_MESSAGE);
        if (value && typeof value === 'object') {
          return JSON.stringify(value, (key, item: unknown) => {
            if (/token|secret|password|cookie|authorization|credential|sessdata/i.test(key))
              return '[REDACTED]';
            return typeof item === 'string' ? item.slice(0, MAX_PLUGIN_LOG_MESSAGE) : item;
          }).slice(0, MAX_PLUGIN_LOG_MESSAGE);
        }
        return String(value).slice(0, MAX_PLUGIN_LOG_MESSAGE);
      } catch {
        return '[无法格式化]';
      }
    })
    .join(' ');
}
