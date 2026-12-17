import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';

export async function activate(
  api: PluginRuntimeApi,
  context: Readonly<PluginRuntimeContext>,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const { default: installPanel } = await import('../widgets/panel');
  signal.throwIfAborted();
  const dispose = installPanel(api, context, signal);
  signal.addEventListener('abort', dispose, { once: true });
  try {
    await api.lifecycle.ready();
  } catch (error) {
    signal.removeEventListener('abort', dispose);
    dispose();
    throw error;
  }
}
