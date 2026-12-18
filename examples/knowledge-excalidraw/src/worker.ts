import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';
import { h } from 'vue';
import { loadEditor } from './ui/page';

export async function activate(api: PluginRuntimeApi, _context: PluginRuntimeContext, signal: AbortSignal) {
  if (signal.aborted) return;
  // Each activation owns its saved snapshot; drafts belong only to the mounted page.
  let pending: ReturnType<typeof loadEditor> | undefined;
  const editor = () => pending ??= loadEditor(api).catch(error => {
    pending = undefined;
    throw error;
  });
  const dispose = registerRemoteWidgets(api, {
    'page:editor': async () => {
      const [{ default: Page }, { default: css }, store] = await Promise.all([
        import('./ui/Page.vue'), import('./ui/page.css?inline'), editor(),
      ]);
      return { default: () => h(Page, { store }), css };
    },
    'excalidraw-summary': async () => {
      const [{ default: Card, css }, store] = await Promise.all([import('../widgets/excalidraw-summary'), editor()]);
      return { default: () => h(Card, { data: store.saved.value?.data }), css };
    },
  });
  signal.addEventListener('abort', dispose, { once: true });
  try { await api.lifecycle.ready(); } catch (error) { dispose(); throw error; }
}
