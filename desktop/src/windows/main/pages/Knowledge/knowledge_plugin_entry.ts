import {
  getPluginPageRoutePath,
  type PluginHostApi,
  type PluginPageDescriptor,
} from '@/contracts/plugin_host';

const draftPluginIds = new Set([
  'guyantools.knowledge-text',
  'guyantools.knowledge-drawio',
  'guyantools.knowledge-excalidraw',
]);

// An old contribution snapshot must not bind a knowledge asset to a draft-only plugin.
export function isKnowledgeDraftPlugin(pluginId: string) {
  return draftPluginIds.has(pluginId);
}

export async function listKnowledgeDraftPages(
  api: Pick<PluginHostApi, 'listPlugins' | 'listPages' | 'mountRemotePage'> | undefined
): Promise<PluginPageDescriptor[]> {
  if (!api || typeof api.mountRemotePage !== 'function') return [];
  const [plugins, pages] = await Promise.all([api.listPlugins(), api.listPages()]);
  return pages.filter(({ pluginId, pageId, routePath }) => {
    if (!isKnowledgeDraftPlugin(pluginId) || pageId !== 'editor') return false;
    // Only accept the canonical page, never a document deep link or a different plugin.
    if (routePath !== getPluginPageRoutePath(pluginId, pageId)) return false;
    const record = plugins.find((item) => item.manifest.id === pluginId);
    if (!record?.enabled || record.status !== 'enabled' || record.installSource.type !== 'builtin')
      return false;
    const { manifest, approvedPermissions } = record;
    return (
      manifest.workerRuntime === 'pooled' &&
      manifest.executionApiVersion === 1 &&
      !!manifest.entry.worker &&
      manifest.contributes.pages?.some((page) => page.id === pageId) &&
      !manifest.contributes.knowledgeEditors?.some((editor) => editor.pageId === pageId) &&
      approvedPermissions.includes('ui.contribute') &&
      approvedPermissions.includes('storage.self')
    );
  });
}
