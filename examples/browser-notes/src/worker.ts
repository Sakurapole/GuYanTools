import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';

export async function activate(
  api: PluginRuntimeApi,
  _context: PluginRuntimeContext,
  signal: AbortSignal
) {
  await api.commands.register('example.browser-notes.saveSelection', async (payload) => {
    if (signal.aborted || typeof payload?.selectionText !== 'string') return { saved: false };
    const entries = (await api.storage.get('selections')) ?? [];
    await api.storage.set('selections', [
      ...entries,
      { text: payload.selectionText, savedAt: Date.now() },
    ]);
    return { saved: true };
  });
  await api.lifecycle.ready();
}
