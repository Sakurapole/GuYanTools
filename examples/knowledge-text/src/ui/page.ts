import type {
  KnowledgeEditorAssetMetadata,
  KnowledgeEditorHostApi,
  PluginRuntimeApi,
  RemoteKnowledgeEditorMount,
} from '@guyantools/plugin-sdk';
import { ref, shallowRef } from 'vue';

export type Content = { fileName: string; content: string };
type Settings = { wrap: boolean };
type Snapshot = { data: Content; settings: Settings };
export type Editor = Awaited<ReturnType<typeof loadEditor>>;

type ScopedKnowledgeEditorApi = KnowledgeEditorHostApi & {
  forSession?: (token: string) => KnowledgeEditorHostApi;
};

function scopedKnowledgeEditor(api: PluginRuntimeApi, mount?: RemoteKnowledgeEditorMount) {
  const base = api.knowledgeEditor as ScopedKnowledgeEditorApi | undefined;
  if (!base || !mount?.editorSessionToken || typeof base.forSession !== 'function') return undefined;
  return base.forSession(mount.editorSessionToken);
}

function decodeText(value: string) {
  const binary = atob(value);
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

function encodeText(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function loadEditor(api: PluginRuntimeApi) {
  const [data, settings] = await Promise.all([api.storage.get('draft'), api.storage.get('settings')]) as [Content | undefined, Settings | undefined];
  if (data != null && !(typeof data.fileName === 'string' && data.fileName.length <= 160 && typeof data.content === 'string' && data.content.length <= 8192)) throw new Error('无法读取已保存的内容');
  const saved = shallowRef<Snapshot | undefined>(data ? { data, settings: settings ?? { wrap: true } } : undefined);
  const saving = ref(false);
  let sessionApi: KnowledgeEditorHostApi | undefined;
  let metadata: KnowledgeEditorAssetMetadata | undefined;

  async function bindKnowledgeEditor(mount?: RemoteKnowledgeEditorMount) {
    const candidate = scopedKnowledgeEditor(api, mount);
    if (!candidate) return false;
    const [assetMetadata, asset] = await Promise.all([
      candidate.getAssetMetadata(),
      candidate.readWorkingAsset(),
    ]);
    metadata = assetMetadata;
    const content = decodeText(asset.bytesBase64);
    if (content.length > 8 * 1024 * 1024) throw new Error('Knowledge 工作资产超过示例编辑器限制');
    sessionApi = candidate;
    await candidate.setReady({ canEdit: true, canSave: true });
    saved.value = {
      data: { fileName: asset.fileName, content },
      settings: settings ?? { wrap: true },
    };
    return true;
  }

  async function save(next: Snapshot) {
    if (saving.value) return;
    saving.value = true;
    try {
      if (sessionApi && metadata) {
        const result = await sessionApi.saveWorkingAsset({
          bytesBase64: encodeText(next.data.content),
          fileName: next.data.fileName,
          mimeType: metadata.mimeType,
          expectedVersion: metadata.version,
        });
        metadata = { ...metadata, fileName: next.data.fileName, version: result.version, hash: result.hash, sizeBytes: new TextEncoder().encode(next.data.content).byteLength };
        await sessionApi.saveDerivedContent({ contentText: next.data.content, contentMarkdown: next.data.content, expectedVersion: metadata.version });
        await sessionApi.setDirty(false);
      }
      await api.storage.batch([
        { type: 'set', key: 'draft', value: { ...next.data, updatedAt: new Date().toISOString() } },
        { type: 'set', key: 'settings', value: next.settings },
      ]);
      saved.value = next;
    } finally { saving.value = false; }
  }
  async function setDirty(value: boolean) {
    await sessionApi?.setDirty(value);
  }
  return { saved, saving, save, bindKnowledgeEditor, setDirty };
}
