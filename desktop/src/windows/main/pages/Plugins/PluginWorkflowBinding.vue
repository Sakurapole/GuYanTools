<script setup lang="ts">
import { ref, watch } from 'vue';
import type { WorkflowBinding, WorkflowType } from '@/contracts/plugin_workflow';
import UiSelect, { type UiSelectOption } from '../../components/ui/UiSelect.vue';
import UiInput from '../../components/ui/UiInput.vue';
import { dataTypes, parseValue } from './PluginWorkflowGraph';
const props = defineProps<{
  modelValue: WorkflowBinding;
  paths: UiSelectOption[];
  fixedType?: WorkflowType;
}>();
const emit = defineEmits<{ 'update:modelValue': [value: WorkflowBinding] }>();
const kind = ref('string'),
  raw = ref(''),
  invalid = ref(false);
const options = [{ value: 'ref', label: '引用' }, ...dataTypes, { value: 'null', label: '空值' }];
const expected = [{ value: '', label: '自动识别' }, ...dataTypes];
watch(
  () => props.modelValue,
  (b) => {
    const next =
      'ref' in b
        ? 'ref'
        : b.value === null
          ? 'null'
          : Array.isArray(b.value)
            ? 'array'
            : typeof b.value;
    const text =
      'ref' in b ? b.ref : typeof b.value === 'string' ? b.value : JSON.stringify(b.value);
    kind.value = next;
    raw.value = text;
    invalid.value = false;
  },
  { immediate: true }
);
function change(text: string) {
  raw.value = text;
  invalid.value = false;
  if (kind.value === 'ref')
    emit('update:modelValue', {
      ...('ref' in props.modelValue ? props.modelValue : {}),
      ref: text,
    });
  else
    try {
      emit('update:modelValue', {
        value: parseValue(text, kind.value === 'null' ? undefined : (kind.value as WorkflowType)),
      });
    } catch {
      invalid.value = true;
    }
}
function setKind(value: string | number) {
  kind.value = String(value);
  const initial: Record<string, string> = {
    ref: String(props.paths[0]?.value ?? ''),
    string: '',
    boolean: 'true',
    number: '0',
    object: '{}',
    array: '[]',
    null: 'null',
  };
  change(initial[kind.value]);
}
function setExpected(value: string | number) {
  emit(
    'update:modelValue',
    value ? { ref: raw.value, type: value as WorkflowType } : { ref: raw.value }
  );
}
</script>
<template>
  <div class="binding" :data-invalid="invalid || undefined">
    <UiSelect
      size="sm"
      :disabled="!!fixedType"
      aria-label="值来源"
      :model-value="kind"
      :options="options"
      @update:model-value="setKind"
    />
    <UiSelect
      v-if="kind === 'boolean'"
      size="sm"
      aria-label="布尔值"
      :model-value="raw"
      :options="[
        { label: '真', value: 'true' },
        { label: '假', value: 'false' },
      ]"
      @update:model-value="change(String($event))"
    />
    <UiInput
      v-else-if="kind !== 'null'"
      size="sm"
      :model-value="raw"
      :placeholder="kind === 'ref' ? 'nodes.step1.value' : '值'"
      aria-label="字段值或路径"
      @update:model-value="change(String($event))"
    />
    <template v-if="'ref' in modelValue">
      <UiSelect
        size="sm"
        aria-label="引用类型"
        :model-value="modelValue.type ?? ''"
        :options="expected"
        @update:model-value="setExpected"
      />
      <UiSelect
        size="sm"
        aria-label="插入引用"
        model-value=""
        placeholder="插入引用"
        :options="paths"
        :disabled="!paths.length"
        @update:model-value="change(String($event))"
      />
    </template>
    <small v-if="invalid" role="alert">请填写符合所选类型的 JSON 值</small>
  </div>
</template>
<style scoped>
.binding {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 6px;
}
.binding > * {
  min-width: 0;
}
.binding small {
  grid-column: 1/-1;
  color: var(--ui-danger-color);
}
</style>
