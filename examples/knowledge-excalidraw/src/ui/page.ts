import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';
import { ref, shallowRef } from 'vue';
import type { Document as Drawing } from '../format/excalidraw';

export type Content = { document: Drawing };
type Settings = { selectedId: string };
type Snapshot = { data: Content; settings: Settings };
export type Editor = Awaited<ReturnType<typeof loadEditor>>;

export async function loadEditor(api: PluginRuntimeApi) {
  const [data, settings] = await Promise.all([api.storage.get('drawing'), api.storage.get('settings')]) as [Content | undefined, Settings | undefined];
  if (data != null && !(Array.isArray(data.document?.elements))) throw new Error('无法读取已保存的内容');
  const saved = shallowRef<Snapshot | undefined>(data ? { data, settings: settings ?? { selectedId: '' } } : undefined);
  const saving = ref(false);
  async function save(next: Snapshot) {
    if (saving.value) return;
    saving.value = true;
    try {
      await api.storage.batch([
        { type: 'set', key: 'drawing', value: { ...next.data, updatedAt: new Date().toISOString() } },
        { type: 'set', key: 'settings', value: next.settings },
      ]);
      saved.value = next;
    } finally { saving.value = false; }
  }
  return { saved, saving, save };
}
