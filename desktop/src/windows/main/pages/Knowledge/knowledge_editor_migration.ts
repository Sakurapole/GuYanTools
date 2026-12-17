import type { PluginKnowledgeEditorViewInput } from '@/contracts/plugin_host';

type DocumentTarget = Pick<PluginKnowledgeEditorViewInput, 'knowledgePageId' | 'assetId'>;

async function readDocument({ knowledgePageId, assetId }: DocumentTarget) {
  const { page } = await window.knowledgeApi.getPage(knowledgePageId);
  if (page.pageType !== 'external_document' || page.sourceAssetId !== assetId)
    throw new Error('文档与原件不匹配');
  const asset = await window.knowledgeApi.getAsset(assetId);
  if (asset.id !== assetId) throw new Error('原件已更改');
  return { page, asset };
}

// The host accepts unbound documents and writes editor metadata on save. Only an explicit
// switch away from a previous editor needs the legacy metadata update before mounting.
export async function prepareLegacyEditor(
  target: Omit<PluginKnowledgeEditorViewInput, 'bounds'>,
  cancelled: () => boolean
) {
  const { page, asset } = await readDocument(target);
  let previous: Record<string, unknown>;
  try {
    previous = JSON.parse(page.propertiesJson || '{}') as Record<string, unknown>;
  } catch {
    throw new Error('文档元数据损坏');
  }
  if (
    !previous ||
    typeof previous !== 'object' ||
    Array.isArray(previous) ||
    (previous.originalAssetId && previous.originalAssetId !== asset.id) ||
    (previous.workingAssetId && previous.workingAssetId !== asset.id)
  )
    throw new Error('当前编辑器无法安全打开此工作副本');
  const { pluginId, editorId, formatId } = target;
  const switching =
    (previous.pluginId && previous.pluginId !== pluginId) ||
    (previous.editorId && previous.editorId !== editorId) ||
    (previous.formatId && previous.formatId !== formatId);
  if (cancelled() || !switching) return;
  await window.knowledgeApi.updatePage(target.knowledgePageId, {
    propertiesJson: JSON.stringify({
      ...previous,
      schema: 'guyantools.external-editor-page',
      version: 1,
      pluginId,
      editorId,
      formatId,
      originalAssetId: asset.id,
      workingAssetId: asset.id,
      originalFileName: asset.originalName,
      mimeType: asset.mimeType,
    }),
  });
}

// app://knowledge-assets serves the imported bytes, not the most recent .versions entry.
export async function exportKnowledgeOriginal(target: DocumentTarget, signal: AbortSignal) {
  const { asset } = await readDocument(target);
  const response = await fetch('app://knowledge-assets/id/' + encodeURIComponent(asset.id), {
    signal,
  });
  if (response.status !== 200) throw new Error('无法读取原件');
  const blob = await response.blob();
  if (blob.size !== asset.sizeBytes) throw new Error('原件大小不匹配');
  signal.throwIfAborted();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = asset.originalName;
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(link.href), 0);
  }
}
