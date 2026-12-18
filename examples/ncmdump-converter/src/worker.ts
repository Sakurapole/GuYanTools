import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';
import { h } from 'vue';

export async function activate(
  api: PluginRuntimeApi,
  _context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  await api.commands.register('guyantools.ncmdump-converter.open');
  const dispose = registerRemoteWidgets(api, {
    'page:main': async () => {
      const [{ default: Page }, { default: css }] = await Promise.all([
        import('./ui/Page.vue'),
        import('./ui/page.css?inline'),
      ]);
      return { default: () => h(Page, { api }), css };
    },
  });
  signal.addEventListener('abort', dispose, { once: true });
  try {
    await api.lifecycle.ready();
  } catch (error) {
    dispose();
    throw error;
  }
}
