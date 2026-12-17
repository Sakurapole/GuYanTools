<script setup lang="ts">
import { ref } from 'vue';
import type { WorkflowBinding, WorkflowMapping } from '@/contracts/plugin_workflow';
import UiInput from '../../components/ui/UiInput.vue';
import UiButton from '../../components/ui/UiButton.vue';
import type { UiSelectOption } from '../../components/ui/UiSelect.vue';
import PluginWorkflowBinding from './PluginWorkflowBinding.vue';
import { validKey } from './PluginWorkflowGraph';
const props = defineProps<{
  modelValue?: WorkflowMapping;
  label: string;
  paths: UiSelectOption[];
}>();
const emit = defineEmits<{ 'update:modelValue': [value: WorkflowMapping] }>();
const issue = ref('');
function update(name: string, value: WorkflowBinding) {
  emit('update:modelValue', { ...props.modelValue, [name]: value });
}
function remove(key: string) {
  const next = { ...props.modelValue };
  delete next[key];
  issue.value = '';
  emit('update:modelValue', next);
}
function add() {
  let i = 1;
  while (Object.hasOwn(props.modelValue ?? {}, 'field' + i)) i++;
  update('field' + i, { value: '' });
}
function rename(key: string, name: string) {
  if (key === name) return;
  if (!validKey(name) || Object.hasOwn(props.modelValue ?? {}, name)) {
    issue.value = '字段名需唯一，仅可用字母、数字、下划线和短横线';
    return;
  }
  issue.value = '';
  emit(
    'update:modelValue',
    Object.fromEntries(
      Object.entries(props.modelValue ?? {}).map(([k, v]) => [key === k ? name : k, v])
    )
  );
}
</script>
<template>
  <div class="mapping">
    <div class="mapping__head">
      <strong>{{ label }}</strong><UiButton size="sm" variant="ghost" @click="add"
        >＋ 添加字段</UiButton
      >
    </div>
    <div
      v-for="([key, value], index) in Object.entries(modelValue ?? {})"
      :key="index"
      class="mapping__entry"
    >
      <div class="mapping__head">
        <UiInput
          size="sm"
          aria-label="字段名"
          :model-value="key"
          @update:model-value="rename(key, String($event))"
        /><UiButton size="sm" variant="ghost" :aria-label="'移除字段 ' + key" @click="remove(key)"
          >移除</UiButton
        >
      </div>
      <PluginWorkflowBinding
        :model-value="value"
        :paths="paths"
        @update:model-value="update(key, $event)"
      />
    </div>
    <small v-if="issue" role="alert">{{ issue }}</small>
  </div>
</template>
<style scoped>
.mapping,
.mapping__entry {
  display: grid;
  gap: 8px;
  min-width: 0;
}
.mapping__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.mapping__entry {
  padding: 9px;
  background: var(--ui-surface-bg-muted);
  border-radius: var(--ui-radius-sm);
}
.mapping__head gt-input {
  flex: 1;
  min-width: 0;
}
.mapping small {
  color: var(--ui-danger-color);
}
</style>
