import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import { registerRemoteWidgets } from '@guyantools/plugin-sdk/vue';
import { h } from 'vue';

const id = 'guyantools.link-downloader';
const path = '/plugins/runtime/' + id + '/main';

function browserLink(payload: unknown) {
  const value = (payload as { linkUrl?: unknown } | undefined)?.linkUrl;
  if (typeof value !== 'string' || value.length > 8192 || /\s/.test(value))
    throw new Error('LINK_BROWSER_URL_INVALID');
  const url = new URL(value);
  if (!['http:', 'https:', 'magnet:'].includes(url.protocol) || url.username || url.password)
    throw new Error('LINK_BROWSER_URL_INVALID');
  return value;
}

export async function activate(
  api: PluginRuntimeApi,
  context: PluginRuntimeContext,
  signal: AbortSignal
) {
  if (signal.aborted) return;
  const open = () => api.navigation.openRoute(path);
  const required = ['native.execute', 'files.write', 'network.unrestricted'] as const;
  const allowed = required.every((p) => context.permissions.includes(p));
  await api.commands.register(id + '.open', open);
  await api.commands.register(id + '.browser', async (payload: unknown) => {
    if (signal.aborted || !allowed || !context.permissions.includes('browser.link.read'))
      throw new Error('LINK_PERMISSION_REQUIRED');
    const text = browserLink(payload);
    await open();
    if (signal.aborted) return;
    // The browser sends only an explicit context-menu action, never an automatic takeover.
    const { added } = await api.nativeCore.invoke<{ added: number }>('link.submit', { text });
    return { added };
  });
  const dispose = registerRemoteWidgets(api, {
    'page:main': async () => {
      const [{ default: Page }, { default: css }] = await Promise.all([
        import('./ui/Page.vue'),
        import('./ui/page.css?inline'),
      ]);
      return { default: () => h(Page, { api, allowed }), css };
    },
  });
  signal.addEventListener('abort', () => dispose(), { once: true });
  await api.lifecycle.ready();
}
