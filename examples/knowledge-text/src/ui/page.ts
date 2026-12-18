import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';
import { ref, shallowRef } from 'vue';

export type Content = { fileName: string; content: string };
type Settings = { wrap: boolean };
type Snapshot = { data: Content; settings: Settings };
export type Editor = Awaited<ReturnType<typeof loadEditor>>;

export async function loadEditor(api: PluginRuntimeApi) {
  const [data, settings] = await Promise.all([api.storage.get('draft'), api.storage.get('settings')]) as [Content | undefined, Settings | undefined];
  if (data != null && !(typeof data.fileName === 'string' && data.fileName.length <= 160 && typeof data.content === 'string' && data.content.length <= 8192)) throw new Error('无法读取已保存的内容');
  const saved = shallowRef<Snapshot | undefined>(data ? { data, settings: settings ?? { wrap: true } } : undefined);
  const saving = ref(false);
  async function save(next: Snapshot) {
    if (saving.value) return;
    saving.value = true;
    try {
      await api.storage.batch([
        { type: 'set', key: 'draft', value: { ...next.data, updatedAt: new Date().toISOString() } },
        { type: 'set', key: 'settings', value: next.settings },
      ]);
      saved.value = next;
    } finally { saving.value = false; }
  }
  return { saved, saving, save };
}
