import { computed, ref, watch } from 'vue';
import { isPluginSettingValue, type PluginSettingSchema } from '@guyantools/plugin-sdk';

export function useWidgetSettings(
  binding: () =>
    | { pluginId: string; instanceId: string; schema: Record<string, PluginSettingSchema> }
    | undefined
) {
  const target = computed(binding);
  const fields = computed(() => Object.entries(target.value?.schema ?? {}));
  const values = ref<Record<string, unknown>>({});
  const changes = ref<Record<string, unknown>>({});
  const busy = ref(false);
  const error = ref('');
  let revision = 0;
  watch(
    target,
    async (current, _, cleanup) => {
      const request = ++revision;
      cleanup(() => {
        ++revision;
      });
      changes.value = {};
      values.value = {};
      error.value = '';
      busy.value = false;
      if (!current || !fields.value.length) return;
      busy.value = true;
      try {
        const data = await window.pluginHostApi!.getPluginSettings(current.pluginId, {
          kind: 'widget',
          instanceId: current.instanceId,
        });
        if (revision === request) values.value = data;
      } catch {
        if (revision === request) error.value = '卡片设置加载失败，请重新打开编辑器';
      } finally {
        if (revision === request) busy.value = false;
      }
    },
    { immediate: true }
  );
  function edit(key: string, value: unknown) {
    const schema = target.value?.schema[key];
    if (!schema || busy.value) return;
    changes.value[key] = schema.type === 'number' && value !== '' ? Number(value) : value;
  }
  const invalid = computed(() =>
    Object.entries(changes.value).some(([key, value]) => {
      const schema = target.value?.schema[key];
      return !schema || !isPluginSettingValue(schema, value);
    })
  );
  async function save() {
    if (busy.value || invalid.value) return false;
    const current = target.value;
    if (!current) return true;
    const request = revision;
    busy.value = true;
    try {
      for (const [key, value] of Object.entries(changes.value)) {
        if (request !== revision) return false;
        await window.pluginHostApi!.setPluginSetting(current.pluginId, key, value, {
          kind: 'widget',
          instanceId: current.instanceId,
        });
      }
      return request === revision;
    } catch {
      if (request === revision) error.value = '卡片设置保存失败，请重试';
      return false;
    } finally {
      if (request === revision) busy.value = false;
    }
  }
  return {
    fields,
    busy,
    error,
    invalid,
    edit,
    save,
    value: (key: string) =>
      changes.value[key] ?? values.value[key] ?? target.value?.schema[key]?.default,
  };
}
