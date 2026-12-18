import type { PooledPluginActivation } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';

export const activate: PooledPluginActivation = async (api, _context, signal) => {
  if (signal.aborted) return;
  const dispose = registerRemoteWidgets(api, { 'page:main': () => import('./ui/main') });
  signal.addEventListener('abort', dispose, { once: true });
  await api.lifecycle.ready();
};
