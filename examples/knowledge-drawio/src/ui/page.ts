import type {
  KnowledgeEditorAssetMetadata,
  KnowledgeEditorHostApi,
  PluginRuntimeApi,
  RemoteKnowledgeEditorMount,
} from '@guyantools/plugin-sdk';
import { ref, shallowRef } from 'vue';

export type Content = { source: string };
type Settings = { selectedId: string };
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
  const [data, settings] = await Promise.all([api.storage.get('diagram'), api.storage.get('settings')]) as [Content | undefined, Settings | undefined];
  if (data != null && !(typeof data.source === 'string' && data.source.length <= 8192)) throw new Error('无法读取已保存的内容');
  const saved = shallowRef<Snapshot | undefined>(data ? { data, settings: settings ?? { selectedId: '' } } : undefined);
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
    const source = decodeText(asset.bytesBase64);
    if (typeof source !== 'string' || source.length > 8192) throw new Error('无法读取 Knowledge 工作资产');
    sessionApi = candidate;
    await candidate.setReady({ canEdit: true, canSave: true });
    saved.value = {
      data: { source },
      settings: settings ?? { selectedId: '' },
    };
    return true;
  }

  async function save(next: Snapshot) {
    if (saving.value) return;
    saving.value = true;
    try {
      if (sessionApi && metadata) {
        const bytes = encodeText(next.data.source);
        const result = await sessionApi.saveWorkingAsset({
          bytesBase64: bytes,
          fileName: metadata.fileName,
          mimeType: metadata.mimeType,
          expectedVersion: metadata.version,
        });
        metadata = { ...metadata, version: result.version, hash: result.hash, sizeBytes: new TextEncoder().encode(next.data.source).byteLength };
        await sessionApi.saveDerivedContent({ contentText: next.data.source, expectedVersion: metadata.version });
        await sessionApi.setDirty(false);
      }
      await api.storage.batch([
        { type: 'set', key: 'diagram', value: { ...next.data, updatedAt: new Date().toISOString() } },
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
