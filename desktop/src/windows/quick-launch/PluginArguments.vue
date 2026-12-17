<script lang="ts" setup>
import { onMounted, ref } from 'vue';
import { validateCommandPayload, type PluginCommandArgument } from '@guyantools/plugin-sdk';
import type { QuickLaunchResult } from '@/contracts/quick_launch';
const props = defineProps<{ result: QuickLaunchResult }>();
const emit = defineEmits<{ submit: [args: Record<string, unknown>]; cancel: [] }>();
const form = ref<HTMLFormElement>();
const values = ref<string[]>([]);
const error = ref('');
onMounted(() =>
  form.value?.querySelector<HTMLElement>('input,select,button[type=submit]')?.focus()
);

function parse(field: PluginCommandArgument, text: string) {
  switch (field.type) {
    case 'string':
      return text;
    case 'boolean':
      return text === 'true';
    case 'number':
    case 'integer':
      return Number(text);
    default:
      return JSON.parse(text) as unknown;
  }
}
function submit() {
  const fields = props.result.arguments ?? [];
  const args: Record<string, unknown> = Object.create(null);
  for (const [index, field] of fields.entries()) {
    try {
      const text = values.value[index] ?? '';
      if (text.length > 4096) throw new Error();
      if (text) args[field.name] = parse(field, text);
      validateCommandPayload(
        { id: props.result.id, title: props.result.title, arguments: [field] },
        args
      );
    } catch {
      error.value = '请检查参数「' + (field.label || field.name) + '」的类型和范围';
      return;
    }
  }
  emit('submit', args);
}
</script>
<template>
  <form
    ref="form"
    class="plugin-arguments"
    @submit.prevent="submit"
    @keydown.esc.prevent.stop="emit('cancel')"
  >
    <strong>{{ result.title }}</strong>
    <span v-if="result.confirmation">{{ result.confirmation }}</span>
    <label v-for="(field, i) in result.arguments" :key="field.name">
      {{ field.label || field.name }}{{ field.required ? ' *' : '' }}
      <select v-if="field.type === 'boolean'" v-model="values[i]" :required="field.required">
        <option value="">请选择</option>
        <option value="true">是</option>
        <option value="false">否</option>
      </select>
      <input
        v-else
        v-model="values[i]"
        :type="['number', 'integer'].includes(field.type) ? 'number' : 'text'"
        :step="field.type === 'integer' ? 1 : 'any'"
        :min="field.min"
        :max="field.max"
        :minlength="field.minLength"
        :maxlength="field.maxLength ?? 4096"
        :required="field.required"
        :placeholder="field.description || field.type"
        autocomplete="off"
        spellcheck="false"
      />
    </label>
    <span v-if="error" role="alert">{{ error }}</span>
    <div>
      <button type="button" @click="emit('cancel')">取消</button>
      <button type="submit">{{ result.primaryLabel || '执行' }} ↵</button>
    </div>
  </form>
</template>
<style lang="scss" scoped>
.plugin-arguments {
  position: relative;
  display: grid;
  gap: 12px;
  padding: 16px 20px;
  overflow: auto;
  max-height: calc(100vh - 138px);
  font-size: 14px;
  color: var(--quick-launch-text-color, #17202b);
  overflow-wrap: anywhere;
  label {
    display: grid;
    gap: 5px;
  }
  input,
  select,
  button {
    padding: 7px 10px;
    border: 1px solid #8794a666;
    border-radius: 6px;
    color: inherit;
    background: transparent;
  }
  div {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  button {
    cursor: pointer;
  }
  button[type='submit'] {
    background: var(--quick-launch-selection-color, #24568f);
    color: white;
  }
  [role='alert'] {
    color: #ad4328;
  }
}
</style>
