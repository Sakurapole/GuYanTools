<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { WorkflowRun, WorkflowData, WorkflowDefinition } from '@/contracts/plugin_workflow';
import { parseValue, statusNames, validKey } from './PluginWorkflowGraph';
import UiButton from '../../components/ui/UiButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
const props = defineProps<{
  definition: WorkflowDefinition;
  mode: 'trial' | 'manual' | 'history';
  busy: boolean;
  records: WorkflowRun[];
  current?: WorkflowRun;
  canRun: boolean;
}>();
const emit = defineEmits<{
  start: [inputs: WorkflowData];
  cancel: [id: string];
  retry: [mode: 'trial' | 'manual'];
  inspect: [id: string];
  refresh: [];
}>();
const values = ref<Record<string, string>>({});
const error = ref('');
const modes = { manual: '手动运行', trial: '试跑', event: '事件触发' };
const inputs = computed(() => props.definition.inputs ?? []);
watch(
  () => [props.definition.id, props.mode],
  () => {
    values.value = {};
    error.value = '';
  }
);
function submit() {
  const data: WorkflowData = {};
  for (const input of inputs.value) {
    if (!validKey(input.name)) {
      error.value = '请先修正输入名';
      return;
    }
    const text = values.value[input.name];
    if (text === undefined || text === '') {
      if (input.default === undefined && input.required) {
        error.value = '请填写 ' + input.name;
        return;
      }
      continue;
    }
    try {
      data[input.name] = parseValue(text, input.type);
    } catch {
      error.value = input.name + ' 的类型应为 ' + input.type;
      return;
    }
  }
  error.value = '';
  emit('start', data);
}
</script>
<template>
  <div class="runs">
    <template v-if="mode !== 'history'">
      <strong>{{ modes[mode] }} · {{ definition.name }}</strong>
      <small
        >{{
          mode === 'trial' ? '试跑使用当前草稿，操作会真实执行。' : '将执行已保存且已启用的版本。'
        }}
        写入前会再次确认目标。重试将从头执行，请留意已完成的操作。</small
      >
      <label v-for="input in inputs" :key="input.name"
        >{{ input.name }} · {{ input.type }}{{ input.required ? ' *' : '' }}
        <UiTextarea
          v-if="input.type === 'object' || input.type === 'array'"
          :model-value="values[input.name] ?? ''"
          :placeholder="JSON.stringify(input.default) ?? 'JSON'"
          @update:model-value="values[input.name] = $event"
        />
        <UiInput
          v-else
          size="sm"
          :aria-label="input.name"
          :model-value="values[input.name] ?? ''"
          :placeholder="String(input.default ?? input.type)"
          @update:model-value="values[input.name] = String($event)"
        />
      </label>
      <p v-if="error" role="alert">{{ error }}</p>
      <UiButton
        size="sm"
        variant="primary"
        :disabled="busy || (mode === 'manual' && !canRun)"
        @click="submit"
        >{{ mode === 'trial' ? '确认试跑' : '确认运行' }}</UiButton
      >
    </template>
    <template v-else>
      <div class="line">
        <strong>运行记录 · {{ records.length }}</strong
        ><UiButton size="sm" variant="ghost" @click="emit('refresh')">刷新</UiButton>
      </div>
      <small v-if="!current && !records.length"
        >尚无运行记录。试跑后可在这里检查各节点的状态。</small
      >
      <div v-if="current" class="report">
        <div class="line">
          <strong>{{ modes[current.mode] }} · {{ statusNames[current.status] }}</strong>
          <UiButton
            v-if="current.status === 'running'"
            size="sm"
            variant="danger"
            :disabled="busy"
            @click="emit('cancel', current.id)"
            >取消运行</UiButton
          >
          <UiButton
            v-else-if="current.status !== 'succeeded'"
            size="sm"
            :disabled="busy"
            @click="emit('retry', current.mode === 'trial' ? 'trial' : 'manual')"
            >重新运行</UiButton
          >
        </div>
        <small
          >{{ new Date(current.startedAt).toLocaleString() }}
          <span v-if="current.finishedAt"
            >· {{ current.finishedAt - current.startedAt }} ms</span
          ></small
        >
        <p v-if="current.error" role="alert">{{ current.error }}</p>
        <div v-for="step in current.nodes" :key="step.nodeId" class="step">
          <div class="line">
            <code>{{ step.nodeId }}</code><span>{{ statusNames[step.status] }}</span>
          </div>
          <small
            >尝试 {{ step.attempts }} 次
            <span v-if="step.finishedAt">· {{ step.finishedAt - step.startedAt }} ms</span></small
          >
          <p v-if="step.error">{{ step.error }}</p>
        </div>
        <template v-if="current.outputs"
          ><strong>返回结果</strong>
          <pre>{{ JSON.stringify(current.outputs, null, 2) }}</pre>
        </template>
      </div>
      <button
        v-for="r in records"
        :key="r.id"
        class="line record"
        :aria-pressed="current?.id === r.id"
        type="button"
        @click="emit('inspect', r.id)"
      >
        <span>{{ modes[r.mode] }} · {{ statusNames[r.status] }}</span
        ><small>{{ new Date(r.startedAt).toLocaleString() }}</small>
      </button>
    </template>
  </div>
</template>
<style scoped>
.runs,
.report,
label {
  display: grid;
  gap: 10px;
  min-width: 0;
}

.runs {
  padding: 16px;
  overflow-wrap: anywhere;
  font-size: var(--ui-font-size-sm);
}

.report {
  padding: 12px 14px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel-muted);
}

.line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.record {
  padding: 9px 11px;
  cursor: pointer;
  border: 1px solid var(--ui-border-subtle);
  background: var(--ui-surface-panel-muted);
  border-radius: var(--ui-radius-sm);
  font: inherit;
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-primary);
  transition:
    border-color 140ms ease,
    background-color 140ms ease;
}

.record:hover {
  border-color: color-mix(in srgb, var(--primary-color) 36%, var(--ui-border-subtle));
}

.record[aria-pressed='true'] {
  border-color: color-mix(in srgb, var(--primary-color) 50%, var(--ui-border-subtle));
  background: color-mix(in srgb, var(--primary-color) 12%, var(--ui-surface-panel));
}

.step {
  border-top: 1px solid var(--ui-border-subtle);
  padding-top: 8px;
}

p {
  color: var(--ui-state-error);
  margin: 0;
}

small {
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-muted);
  line-height: 1.55;
}

pre {
  padding: 10px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-xs);
  background: var(--ui-surface-panel);
  font-family: var(--ui-font-mono, Consolas, monospace);
  font-size: 0.74rem;
  white-space: pre-wrap;
  user-select: text;
  max-height: 220px;
  overflow: auto;
  margin: 0;
}
</style>
