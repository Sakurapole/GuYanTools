import type { PluginRuntimeApi, PluginDesktopCardView } from '@guyantools/plugin-sdk';

export async function activate(api: PluginRuntimeApi) {
  await api.commands.register(
    'guyantools.desktop-monitor.read',
    async (): Promise<PluginDesktopCardView> => {
      const usage = await api.system.getResourceUsage().catch(() => undefined);
      if (!usage) return { message: '请在插件页检查“读取系统资源用量”权限，然后重新启用。' };
      const row = (label: string, value: number | null) =>
        value === null
          ? { label, value: '等待采样' }
          : { label, value: value + '%', progress: value };
      return {
        rows: [row('CPU', usage.cpuPercent), row('内存', usage.memoryPercent)],
        refreshAfterMs: 2000,
      };
    }
  );
  await api.lifecycle.ready();
}
