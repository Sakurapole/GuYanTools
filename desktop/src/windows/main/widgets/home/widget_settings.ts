import { computed, ref, shallowRef, watch } from 'vue';
import { isPluginSettingValue, type PluginSettingSchema } from '@guyantools/plugin-sdk';

import type { PluginManifest } from '@/contracts/plugin_host';
import type { HomePluginWidget } from './plugin_widgets';

export type WidgetSettingChanges = Record<string, unknown>;

export async function saveWidgetSettings(
  pluginId: string,
  instanceId: string,
  changes: WidgetSettingChanges,
  isCurrent: () => boolean
) {
  for (const [key, value] of Object.entries(changes)) {
    if (!isCurrent()) return false;
    await window.pluginHostApi.setPluginSetting(pluginId, key, value, {
      kind: 'widget',
      instanceId,
    });
  }
  return isCurrent();
}

export function usePluginWidgetSettings(
  selection: () => HomePluginWidget | undefined,
  instanceId?: () => string
) {
  const manifest = shallowRef<PluginManifest>();
  const loadingSchema = ref(false);
  const schemaError = ref('');
  const current = computed(selection);
  watch(
    current,
    async (widget, _, cleanup) => {
      let active = true;
      cleanup(() => {
        active = false;
      });
      manifest.value = undefined;
      schemaError.value = '';
      loadingSchema.value = Boolean(widget);
      if (!widget) return;
      try {
        const plugins = await window.pluginHostApi.listPlugins();
        if (!active) return;
        manifest.value = plugins.find(
          (plugin) => plugin.enabled && plugin.manifest.id === widget.pluginId
        )?.manifest;
      } catch {
        if (active) schemaError.value = '未能加载插件设置，可稍后在编辑组件中配置';
      } finally {
        if (active) loadingSchema.value = false;
      }
    },
    { immediate: true }
  );
  const canChooseOpenMode = computed(() => {
    const pageId = current.value?.contribution.pageId;
    const contributions = manifest.value?.contributes;
    const page = pageId && contributions?.pages?.find((item) => item.id === pageId);
    if (!page) return false;
    const hasWindow = contributions.windows?.some((item) => item.pageId === pageId);
    return !!hasWindow && (page.openMode ?? 'both') === 'both';
  });
  const settings = useWidgetSettings(() => {
    const schema = manifest.value?.settings;
    if (!current.value || !schema) return;
    return { pluginId: current.value.pluginId, instanceId: instanceId?.(), schema };
  });
  return {
    ...settings,
    canChooseOpenMode,
    busy: computed(() => loadingSchema.value || settings.busy.value),
    error: computed(() => schemaError.value || settings.error.value),
  };
}

export function useWidgetSettings(
  binding: () =>
    | { pluginId: string; instanceId?: string; schema: Record<string, PluginSettingSchema> }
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
        // 新卡片还没有实例归属，先展示将要继承的工作区设置。
        const data = await window.pluginHostApi.getPluginSettings(
          current.pluginId,
          current.instanceId
            ? { kind: 'widget', instanceId: current.instanceId }
            : { kind: 'workspace' }
        );
        if (revision === request) values.value = data;
      } catch {
        if (revision === request) error.value = '卡片设置加载失败，已显示插件默认值';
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
    if (!current?.instanceId) return false;
    const request = revision;
    busy.value = true;
    try {
      return await saveWidgetSettings(
        current.pluginId,
        current.instanceId,
        changes.value,
        () => request === revision
      );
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
    changes: () => ({ ...changes.value }),
    value: (key: string) =>
      changes.value[key] ?? values.value[key] ?? target.value?.schema[key]?.default,
  };
}
