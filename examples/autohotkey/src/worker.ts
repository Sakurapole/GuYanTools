import type { PooledPluginActivation } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';
import { h } from 'vue';

export const activate: PooledPluginActivation = async (api, context, signal) => {
  if (signal.aborted) return;
  const dispose = registerRemoteWidgets(api, {
    'page:main': async () => {
      const [{ default: Page }, { default: css }] = await Promise.all([
        import('./Page.vue'),
        import('./page.css?inline'),
      ]);
      return {
        default: () =>
          h(Page, {
            ahk: api.autoHotkey,
            allowed: context.permissions.includes('autohotkey.execute'),
            canPick: context.permissions.includes('system.dialog'),
          }),
        css,
      };
    },
  });
  signal.addEventListener('abort', dispose, { once: true });
  await api.lifecycle.ready();
};
