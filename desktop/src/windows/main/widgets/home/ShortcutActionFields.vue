<script lang="ts" setup>
import { computed } from 'vue';
import type { WidgetActionType } from '@/contracts/home_widget';
import UiButton from '../../components/ui/UiButton.vue';
import UiField from '../../components/ui/UiField.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import { internalRouteOptions, type useShortcutAction } from './shortcut_action';

const props = defineProps<{ shortcut: ReturnType<typeof useShortcutAction> }>();
const { action, pluginOptions, targetOptions, loading, error, argumentsForm, editArgument } =
  props.shortcut;
const type = computed(() => action.value?.type ?? 'none');
const isPage = computed(() => type.value === 'plugin_page');
const selectedTarget = computed(() => {
  const value = isPage.value ? action.value?.pageId : action.value?.commandId;
  return targetOptions.value.some((option) => option.value === value) ? value : '';
});
const actionTypeOptions = [
  { label: '无动作', value: 'none' },
  { label: '打开外部应用', value: 'external_app' },
  { label: '打开内部功能', value: 'internal_route' },
  { label: '打开网页', value: 'open_webpage' },
  { label: '打开插件页面', value: 'plugin_page' },
  { label: '执行插件命令', value: 'plugin_command' },
];
const openModeOptions = [
  { label: '主窗口内打开', value: 'main_window' },
  { label: '新窗口打开', value: 'new_window' },
];

function selectType(value: string | number) {
  if (value === type.value) return;
  if (value === 'none') action.value = undefined;
  else if (value === 'open_webpage') action.value = { type: value, openMode: 'main_window' };
  else action.value = { type: value as WidgetActionType };
}

function selectTarget(value: string | number) {
  const pluginId = action.value?.pluginId;
  action.value = isPage.value
    ? { type: 'plugin_page', pluginId, pageId: String(value) }
    : { type: 'plugin_command', pluginId, commandId: String(value) };
}

async function browseExecutable() {
  const previous = action.value;
  const filePath = await window.shellApi.selectFile({
    title: '选择应用程序',
    filters: [
      { name: '可执行文件', extensions: ['exe', 'bat', 'cmd', 'lnk'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  });
  if (filePath && previous === action.value) {
    action.value = { type: 'external_app', target: filePath };
  }
}
</script>

<template>
  <UiField label="动作类型">
    <UiSelect :model-value="type" :options="actionTypeOptions" @update:model-value="selectType" />
  </UiField>
  <UiField v-if="type === 'external_app'" label="应用程序路径" class="shortcut-path">
    <div class="shortcut-path__row">
      <UiInput
        :model-value="action?.target ?? ''"
        placeholder="选择可执行文件路径"
        @update:model-value="action = { type, target: String($event) }"
      />
      <UiButton @click="browseExecutable">浏览</UiButton>
    </div>
  </UiField>
  <UiField v-else-if="type === 'internal_route'" label="选择功能">
    <UiSelect
      :model-value="action?.target ?? ''"
      :options="internalRouteOptions"
      placeholder="请选择内部功能"
      @update:model-value="action = { type, target: String($event) }"
    />
  </UiField>
  <template v-else-if="type === 'plugin_page' || type === 'plugin_command'">
    <UiField label="选择插件" :error="error">
      <UiSelect
        :model-value="action?.pluginId ?? ''"
        :options="pluginOptions"
        :placeholder="
          loading ? '正在读取插件…' : pluginOptions.length ? '请选择插件' : '暂无可用插件'
        "
        @update:model-value="action = { type, pluginId: String($event) }"
      />
    </UiField>
    <UiField v-if="action?.pluginId" :label="isPage ? '选择页面' : '选择命令'">
      <UiSelect
        :model-value="selectedTarget"
        :options="targetOptions"
        :placeholder="isPage ? '请选择页面' : '请选择命令'"
        @update:model-value="selectTarget"
      />
    </UiField>
    <UiField
      v-for="field in argumentsForm.fields"
      :key="field.name"
      :label="field.label || field.name"
      :hint="field.description"
      :error="field.error"
      :required="field.required"
    >
      <UiSelect
        v-if="field.type === 'boolean'"
        :model-value="field.text"
        :options="[
          { label: '是', value: 'true' },
          { label: '否', value: 'false' },
        ]"
        @update:model-value="editArgument(field.name, $event)"
      />
      <UiInput
        v-else
        :model-value="field.text"
        :type="['integer', 'number'].includes(field.type) ? 'number' : 'text'"
        :placeholder="
          field.type === 'array' ? 'JSON 数组' : field.type === 'object' ? 'JSON 对象' : ''
        "
        :min="field.min"
        :max="field.max"
        @update:model-value="editArgument(field.name, $event)"
      />
    </UiField>
  </template>
  <template v-else-if="type === 'open_webpage'">
    <UiField label="打开方式">
      <UiSelect
        :model-value="action?.openMode ?? 'main_window'"
        :options="openModeOptions"
        @update:model-value="
          action = {
            ...action,
            type,
            openMode: $event === 'new_window' ? 'new_window' : 'main_window',
          }
        "
      />
    </UiField>
    <UiField label="网页地址">
      <UiInput
        :model-value="action?.url ?? ''"
        placeholder="输入网页 URL"
        @update:model-value="action = { ...action, type, url: String($event) }"
      />
    </UiField>
  </template>
</template>

<style lang="scss" scoped>
.shortcut-path {
  grid-column: 1 / -1;
}
.shortcut-path__row {
  display: flex;
  gap: 8px;
  align-items: center;

  gt-input {
    flex: 1;
    min-width: 0;
  }
}
</style>
