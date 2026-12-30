import { computed, shallowRef, watch } from 'vue';
import {
  isCommandAllowed,
  validateCommandPayload,
  type PluginCommandArgument,
} from '@guyantools/plugin-sdk';
import { APP_INTERNAL_FUNCTIONS } from '@/contracts/app_config';
import type { InstalledPluginRecord, PluginPageDescriptor } from '@/contracts/plugin_host';
import type { WidgetAction } from '@/contracts/home_widget';

export const internalRouteOptions = APP_INTERNAL_FUNCTIONS.filter(
  (item) => item.id !== 'home' && (!item.devOnly || import.meta.env.DEV)
).map(({ label, route }) => ({ label, value: route }));

function parseArgument(field: PluginCommandArgument, text: string) {
  if (!text) return undefined;
  if (field.type === 'boolean') return text === 'true';
  if (field.type === 'number' || field.type === 'integer') return Number(text);
  if (field.type === 'string') return text;
  return JSON.parse(text) as unknown;
}

export function useShortcutAction() {
  const action = shallowRef<WidgetAction>();
  const plugins = shallowRef<InstalledPluginRecord[]>([]);
  const pages = shallowRef<PluginPageDescriptor[]>([]);
  const pluginAction = computed(() => {
    const type = action.value?.type;
    return type === 'plugin_page' || type === 'plugin_command' ? type : undefined;
  });
  const loading = shallowRef(false);
  const error = shallowRef('');

  watch(pluginAction, async (type, _, onCleanup) => {
    let current = true;
    onCleanup(() => {
      current = false;
    });
    plugins.value = [];
    pages.value = [];
    error.value = '';
    loading.value = Boolean(type);
    if (!type) return;
    try {
      const [records, availablePages] = await Promise.all([
        window.pluginHostApi.listPlugins(),
        type === 'plugin_page' ? window.pluginHostApi.listPages() : [],
      ]);
      if (!current) return;
      plugins.value = records.filter((record) => record.enabled && record.status === 'enabled');
      pages.value = availablePages;
    } catch {
      if (current) error.value = '插件列表加载失败，请重新选择动作';
    } finally {
      if (current) loading.value = false;
    }
  });

  const pluginOptions = computed(() =>
    plugins.value.map(({ manifest }) => ({
      label: manifest.displayName || manifest.name,
      value: manifest.id,
    }))
  );
  const selectedPlugin = computed(() =>
    plugins.value.find((item) => item.manifest.id === action.value?.pluginId)
  );
  const commands = computed(() =>
    (selectedPlugin.value?.manifest.contributes.commands ?? []).filter((command) =>
      isCommandAllowed(command, 'public')
    )
  );
  const targetOptions = computed(() => {
    const plugin = selectedPlugin.value;
    if (!plugin) return [];
    if (pluginAction.value === 'plugin_page') {
      return pages.value
        .filter((page) => page.pluginId === plugin.manifest.id)
        .map((page) => ({ label: page.title, value: page.pageId }));
    }
    return commands.value.map((command) => ({ label: command.title, value: command.id }));
  });

  const inputs = shallowRef<Record<string, string>>({});
  watch(
    action,
    () => {
      inputs.value = {};
    },
    { flush: 'sync' }
  );
  const argumentsForm = computed<{
    fields: (PluginCommandArgument & { text: string; error: string })[];
    result: WidgetAction | undefined;
  }>(() => {
    const current = action.value;
    const command =
      current?.type === 'plugin_command' &&
      commands.value.find((choice) => choice.id === current.commandId);
    if (!command || !command.arguments?.length) return { fields: [], result: current };
    const payload: Record<string, unknown> = Object.assign(Object.create(null), current.payload);
    const fields = command.arguments.map((field) => {
      const initial = Object.hasOwn(payload, field.name) ? payload[field.name] : undefined;
      const text = Object.hasOwn(inputs.value, field.name)
        ? inputs.value[field.name]
        : typeof initial === 'string'
          ? initial
          : (JSON.stringify(initial) ?? '');
      let error = '';
      try {
        const parsed = parseArgument(field, text);
        if (parsed === undefined) delete payload[field.name];
        else payload[field.name] = parsed;
        validateCommandPayload({ ...command, arguments: [field] }, payload);
      } catch {
        if (text) error = '请检查参数类型和取值范围';
      }
      return { ...field, text, error };
    });
    return { fields, result: { ...current, payload } };
  });
  function editArgument(name: string, value: string | number) {
    inputs.value = { ...inputs.value, [name]: String(value) };
  }
  const valid = computed(() => {
    const value = action.value;
    switch (value?.type) {
      case 'external_app':
      case 'internal_route':
        return Boolean(value.target?.trim());
      case 'open_webpage':
        return Boolean(value.url?.trim());
      case 'plugin_command':
        return (
          commands.value.some((command) => command.id === value.commandId) &&
          argumentsForm.value.fields.every(
            (field) => !field.error && (!field.required || !!field.text)
          )
        );
      case 'plugin_page':
        return targetOptions.value.some((option) => option.value === value.pageId);
      default:
        return true;
    }
  });
  return {
    action,
    valid,
    pluginOptions,
    targetOptions,
    loading,
    error,
    argumentsForm,
    editArgument,
    result: computed(() => argumentsForm.value.result),
  };
}
