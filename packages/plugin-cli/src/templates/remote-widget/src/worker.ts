import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';

export async function activate(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  const dispose = registerRemoteWidgets(api, {
    counter: () => import('../widgets/counter'),
  });
  signal.addEventListener('abort', dispose, { once: true });
  await api.lifecycle.ready();
}
