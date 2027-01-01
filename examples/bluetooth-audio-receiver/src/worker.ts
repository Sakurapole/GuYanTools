import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';
import { h } from 'vue';

const pluginId = 'guyantools.bluetooth-audio-receiver';

export async function activate(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  if (
    context.permissions.includes('commands.execute') &&
    context.permissions.includes('navigation.open')
  ) {
    await api.commands.register(pluginId + '.open', () =>
      api.navigation.openRoute('/plugins/runtime/' + pluginId + '/main')
    );
  }
  if (signal.aborted) return;
  const dispose = registerRemoteWidgets(api, {
    'page:main': async () => {
      const [{ default: Page }, { default: css }] = await Promise.all([
        import('./ui/Page.vue'),
        import('./ui/page.css?inline'),
      ]);
      const allowed = context.permissions.includes('native.execute');
      return { default: () => h(Page, { core: api.nativeCore, allowed }), css };
    },
  });
  signal.addEventListener('abort', dispose, { once: true });
  await api.lifecycle.ready();
}
