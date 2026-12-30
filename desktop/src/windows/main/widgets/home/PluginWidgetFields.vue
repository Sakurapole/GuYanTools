<script lang="ts" setup>
import type { WidgetConfig } from '@/contracts/home_widget';
import UiCheckbox from '../../components/ui/UiCheckbox.vue';
import UiField from '../../components/ui/UiField.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import type { usePluginWidgetSettings } from './widget_settings';

const props = defineProps<{
  settings: ReturnType<typeof usePluginWidgetSettings>;
  modelValue?: WidgetConfig;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: WidgetConfig] }>();
function selectValue(key: string) {
  const value = props.settings.value(key);
  return typeof value === 'string' || typeof value === 'number' ? value : '';
}
const openModeOptions = [
  { label: '跟随插件设置', value: 'inherit' },
  { label: '主窗口', value: 'main' },
  { label: '独立窗口', value: 'window' },
];
</script>

<template>
  <UiField v-if="settings.canChooseOpenMode.value" label="卡片打开方式">
    <UiSelect
      :model-value="
        modelValue && 'openMode' in modelValue ? String(modelValue.openMode) : 'inherit'
      "
      :options="openModeOptions"
      @update:model-value="
        emit('update:modelValue', { ...props.modelValue, openMode: String($event) })
      "
    />
  </UiField>
  <UiField
    v-for="[key, field] in settings.fields.value"
    :key="key"
    :label="field.type === 'boolean' ? '' : field.title"
    :hint="field.description"
  >
    <UiCheckbox
      v-if="field.type === 'boolean'"
      :model-value="Boolean(settings.value(key))"
      :disabled="settings.busy.value"
      @update:model-value="settings.edit(key, $event)"
      >{{ field.title }}</UiCheckbox
    >
    <UiSelect
      v-else-if="field.type === 'select'"
      :model-value="selectValue(key)"
      :options="field.options ?? []"
      :disabled="settings.busy.value"
      @update:model-value="settings.edit(key, $event)"
    />
    <UiInput
      v-else
      :model-value="String(settings.value(key) ?? '')"
      :type="field.type === 'number' ? 'number' : 'text'"
      :min="field.minimum"
      :max="field.maximum"
      :disabled="settings.busy.value"
      @update:model-value="settings.edit(key, $event)"
    />
  </UiField>
  <div
    v-if="settings.error.value || settings.invalid.value"
    class="plugin-widget-fields__error"
    role="alert"
  >
    {{ settings.invalid.value ? '请检查卡片设置的取值范围' : settings.error.value }}
  </div>
  <div v-else-if="settings.busy.value" class="plugin-widget-fields__note" role="status">
    正在同步卡片设置…
  </div>
</template>

<style lang="scss" scoped>
.plugin-widget-fields__note,
.plugin-widget-fields__error {
  grid-column: 1 / -1;
  font-size: 13px;
  color: var(--ui-text-muted);
}
.plugin-widget-fields__error {
  color: var(--gt-color-danger);
}
</style>
