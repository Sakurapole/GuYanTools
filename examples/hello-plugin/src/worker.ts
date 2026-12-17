import type {
  PluginRuntimeApi,
  PluginRuntimeContext,
  PluginWidgetContext,
  PluginWidgetView,
} from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';

export async function activate(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  if (context.permissions.includes('commands.execute')) {
    await api.commands.register('guyantools.hello-plugin.greet', async (payload) => {
      const input = payload as PluginWidgetContext | undefined;
      if (input?.widgetId === 'greeting') {
        const count = Number((await api.storage.get('cardCount')) ?? 0) + 1;
        await api.storage.set('cardCount', count);
        const settings = await api.settings.list({ kind: 'widget', instanceId: input.instanceId });
        const prefix = settings.showCount === false ? '' : '首页第 ' + count + ' 次问候，';
        const greeting = settings.greetingStyle === 'formal' ? '您好' : '你好';
        await api.widgets.refresh('stats');
        return {
          message:
            prefix +
            String(settings.greetingName ?? '朋友') +
            '，' +
            (greeting + '！').repeat(Number(settings.repeatCount ?? 1)),
        } satisfies PluginWidgetView;
      }
      const count = Number((payload as { count?: number } | undefined)?.count ?? 1);
      return { message: `你好！这是来自沙箱 Worker 的第 ${count} 次问候。` };
    });

    await api.commands.register('guyantools.hello-plugin.stats', async () => {
      const pageCount = Number((await api.storage.get('greetingCount')) ?? 0);
      const cardCount = Number((await api.storage.get('cardCount')) ?? 0);
      return {
        value: pageCount + cardCount,
        rows: [
          { label: '插件页面', value: pageCount },
          { label: '首页卡片', value: cardCount },
        ],
      } satisfies PluginWidgetView;
    });
  }
  if (signal.aborted) return;
  const dispose = registerRemoteWidgets(api, {
    'page:main': async () => (await import('./ui/main')).createPage(api),
  });
  signal.addEventListener('abort', dispose, { once: true });
  await api.lifecycle.ready();
}
