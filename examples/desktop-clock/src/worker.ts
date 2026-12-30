import type { PluginRuntimeApi, PluginDesktopCardView } from '@guyantools/plugin-sdk';

export async function activate(api: PluginRuntimeApi) {
  await api.commands.register(
    'guyantools.desktop-clock.read',
    async (): Promise<PluginDesktopCardView> => {
      const now = new Date();
      const two = (v: number) => String(v).padStart(2, '0');
      return {
        value: two(now.getHours()) + ':' + two(now.getMinutes()),
        message: now.getFullYear() + ' 年 ' + (now.getMonth() + 1) + ' 月 ' + now.getDate() + ' 日',
        refreshAfterMs: Math.max(1000, 60_040 - now.getSeconds() * 1000 - now.getMilliseconds()),
      };
    }
  );
  await api.lifecycle.ready();
}
