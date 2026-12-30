import type {
  PluginRuntimeApi,
  PluginRuntimeContext,
  PluginWidgetContext,
  PluginWidgetView,
} from '@guyantools/plugin-sdk';

const executableId = 'screen-off';

export async function activate(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;

  if (context.permissions.includes('commands.execute')) {
    await api.commands.register(
      'guyantools.screen-off.turn-off',
      async (payload): Promise<PluginWidgetView> => {
        const widget = payload as PluginWidgetContext | undefined;
        if (widget?.widgetId !== 'screen-off' || widget.trigger !== 'action') {
          throw new Error('请通过首页的关闭屏幕卡片操作。');
        }
        if (!context.permissions.includes('process.execute')) {
          return { message: '请在插件权限中允许「运行插件包内 EXE」。' };
        }

        try {
          const status = await api.process.getStatus(executableId);
          if (!status.available || status.configured) {
            return { message: '息屏程序不可用，请检查插件包是否适配当前 Windows 架构。' };
          }
          const result = await api.process.run({ executableId, args: [], timeoutMs: 3000 });
          if (result.exitCode === 0) return {};
        } catch {
          return { message: '息屏程序启动失败。' };
        }

        return { message: 'Windows 息屏请求失败。' };
      }
    );
  }

  if (!signal.aborted) await api.lifecycle.ready();
}
