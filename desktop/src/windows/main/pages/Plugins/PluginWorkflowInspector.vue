<script setup lang="ts">
import { computed } from 'vue';
import { PLUGIN_EVENT_PERMISSIONS, type PluginEventName } from '@guyantools/plugin-sdk';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type {
  WorkflowDefinition,
  WorkflowNode,
  WorkflowBinding,
  WorkflowInput,
  WorkflowCondition,
  WorkflowWrite,
  WorkflowType,
} from '@/contracts/plugin_workflow';
import UiButton from '../../components/ui/UiButton.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import PluginWorkflowMapping from './PluginWorkflowMapping.vue';
import PluginWorkflowBinding from './PluginWorkflowBinding.vue';
import { types, startId, endId, references, nodeBindings, dataTypes } from './PluginWorkflowGraph';
const definition = defineModel<WorkflowDefinition>({ required: true });
const props = defineProps<{ selected: string; plugins: InstalledPluginRecord[] }>();
const emit = defineEmits<{ remove: [id: string]; link: [from: string, to: string] }>();
const node = computed(() => definition.value.nodes.find((n) => n.id === props.selected));
const paths = computed(() => references(definition.value, props.selected));
const events = Object.keys(PLUGIN_EVENT_PERMISSIONS).map((value) => ({ label: value, value }));
const triggers = [
  { label: '手动触发', value: 'manual' },
  { label: '应用事件', value: 'event' },
];
const policies = [
  { label: '停止工作流', value: 'stop' },
  { label: '记录错误并继续', value: 'continue' },
];
const conflicts = [
  { label: '终止写入', value: 'fail' },
  { label: '自动重命名', value: 'rename' },
  { label: '跳过', value: 'skip' },
  { label: '覆盖', value: 'overwrite' },
];
const ops = Object.entries({
  exists: '存在',
  eq: '等于',
  ne: '不等于',
  gt: '大于',
  lt: '小于',
  contains: '包含',
  startsWith: '开头是',
  endsWith: '结尾是',
}).map(([value, label]) => ({ value, label }));
const pluginOptions = computed(() =>
  props.plugins
    .filter((p) => p.enabled && p.status === 'enabled')
    .map((p) => ({ label: p.manifest.displayName, value: p.manifest.id }))
);
const plugin = computed(() =>
  props.plugins.find(
    (p) => p.enabled && p.status === 'enabled' && p.manifest.id === node.value?.pluginId
  )
);
const commands = computed(() =>
  (plugin.value?.manifest.contributes.commands ?? [])
    .filter((c) => c.visibility === 'automation')
    .map((c) => ({ label: c.title, value: c.id }))
);
const capabilities = computed(() =>
  (plugin.value?.manifest.capabilities ?? [])
    .map((c) => ({
      ...c,
      operations: c.operations.filter((op) => c.operationContracts?.[op]?.automation === true),
    }))
    .filter((c) => c.operations.length)
);
const capabilityOptions = computed(() =>
  capabilities.value.map((c) => ({ label: c.id, value: c.id }))
);
const operations = computed(
  () =>
    capabilities.value
      .find((c) => c.id === node.value?.capabilityId)
      ?.operations.map((value) => ({ label: value, value })) ?? []
);
const operationMeta = computed(() => {
  const n = node.value;
  if (n?.type === 'command')
    return plugin.value?.manifest.contributes.commands?.find((c) => c.id === n.commandId);
  if (n?.type === 'capability' && n.operation)
    return capabilities.value.find((c) => c.id === n.capabilityId)?.operationContracts?.[
      n.operation
    ];
  return undefined;
});
function selectAction(field: 'operation' | 'commandId', value: string | number) {
  const n = node.value!;
  n[field] = String(value);
  delete n.retries;
  if (operationMeta.value?.writes && !n.write) write(true);
}
function setDefault(input: WorkflowInput, binding: WorkflowBinding) {
  if ('value' in binding) input.default = binding.value;
}
function toggleDefault(input: WorkflowInput) {
  if (input.default !== undefined) {
    delete input.default;
    return;
  }
  const values = { string: '', array: [] as string[], object: {}, number: 0, boolean: false };
  input.default = values[input.type];
}
const incoming = computed(
  () =>
    new Set(
      node.value
        ? nodeBindings(node.value)
            .map((b) => b.ref.split('.'))
            .filter((p) => p[0] === 'nodes')
            .map((p) => p[1])
        : []
    )
);
const upstream = computed(() =>
  definition.value.nodes
    .filter(
      (n) =>
        n.id !== props.selected &&
        !node.value?.dependsOn?.includes(n.id) &&
        !incoming.value.has(n.id)
    )
    .map((n) => ({ label: n.title || n.id, value: n.id }))
);
function trigger(value: string | number) {
  definition.value.trigger =
    value === 'event' ? { type: 'event', event: 'downloads.completed' } : { type: 'manual' };
}
function addInput() {
  const inputs = (definition.value.inputs ??= []);
  let i = 1;
  while (inputs.some((n) => n.name === 'input' + i)) i++;
  inputs.push({ name: 'input' + i, type: 'string' });
}
function changeInput(input: WorkflowInput, type: WorkflowType) {
  input.type = type;
  delete input.default;
}
function choosePlugin(id: string | number) {
  const n = node.value!;
  n.pluginId = String(id);
  delete n.commandId;
  delete n.capabilityId;
  delete n.operation;
}
function condition(enabled: boolean) {
  const n = node.value!;
  if (enabled) n.when = { left: { ref: String(paths.value[0]?.value ?? '') }, op: 'exists' };
  else delete n.when;
}
function operator(op: WorkflowCondition['op']) {
  const when = node.value!.when!;
  when.op = op;
  if (op === 'exists') delete when.right;
  else when.right ??= { value: ['gt', 'lt'].includes(op) ? 0 : '' };
}
function write(yes: boolean) {
  if (yes) node.value!.write = { target: { value: '' }, conflict: 'fail' };
  else delete node.value!.write;
}
function budget(
  target: WorkflowNode | WorkflowDefinition,
  key: 'timeoutMs' | 'retries',
  value: string | number
) {
  if (key === 'retries' && !('type' in target)) return;
  const object = target as Pick<WorkflowNode, 'timeoutMs' | 'retries'>;
  if (value === '') delete object[key];
  else object[key] = Number(value);
}
</script>
<template>
  <div class="inspector">
    <template v-if="selected === startId">
      <div class="row">
        <strong>工作流设置</strong
        ><label>启用 <UiSwitch v-model="definition.enabled" aria-label="启用工作流" /></label>
      </div>
      <label
        >工作流名称<UiInput size="sm" v-model="definition.name" aria-label="工作流名称"
      /></label>
      <label
        >触发方式<UiSelect
          size="sm"
          :model-value="definition.trigger.type"
          :options="triggers"
          @update:model-value="trigger"
      /></label>
      <template v-if="definition.trigger.type === 'event'">
        <UiSelect
          size="sm"
          :model-value="definition.trigger.event"
          aria-label="触发事件"
          :options="events"
          @update:model-value="definition.trigger.event = $event as PluginEventName"
        />
        <small>启用并保存后，收到此事件将自动执行。仅传递已授权的数据。</small>
      </template>
      <label
        >总超时（毫秒）<UiInput
          size="sm"
          type="number"
          placeholder="1 – 120000"
          :min="1"
          :max="120000"
          :model-value="String(definition.timeoutMs ?? '')"
          @update:model-value="budget(definition, 'timeoutMs', $event)"
      /></label>
      <div class="row">
        <strong>输入参数</strong
        ><UiButton variant="ghost" size="sm" @click="addInput">＋ 添加输入</UiButton>
      </div>
      <div v-for="(input, i) in definition.inputs" :key="i" class="group">
        <div class="row">
          <UiInput size="sm" aria-label="参数名" v-model="input.name" /><UiSelect
            size="sm"
            :model-value="input.type"
            aria-label="参数类型"
            :options="dataTypes"
            @update:model-value="changeInput(input, $event as WorkflowType)"
          />
        </div>
        <div class="row">
          <label>必填 <UiSwitch v-model="input.required" /></label
          ><UiButton size="sm" variant="ghost" @click="definition.inputs?.splice(i, 1)"
            >移除</UiButton
          >
        </div>
        <UiButton size="sm" variant="ghost" @click="toggleDefault(input)">{{
          input.default === undefined ? '设置默认值' : '清除默认值'
        }}</UiButton>
        <PluginWorkflowBinding
          v-if="input.default !== undefined"
          :model-value="{ value: input.default }"
          :fixed-type="input.type"
          :paths="[]"
          @update:model-value="setDefault(input, $event)"
        />
      </div>
      <template v-if="definition.trigger.type === 'event'"
        ><small>映射字段名应与输入参数名一致。可引用 event.data 下的事件字段。</small
        ><PluginWorkflowMapping label="事件输入" v-model="definition.trigger.inputs" :paths="paths"
      /></template>
    </template>
    <template v-else-if="selected === endId">
      <PluginWorkflowMapping label="工作流输出" v-model="definition.outputs" :paths="paths" />
      <small>选择返回给调用方的字段。结果仅在本次会话中可用。</small>
    </template>
    <template v-else-if="node">
      <div class="row">
        <strong>{{ types[node.type] }}</strong><code>{{ node.id }}</code>
      </div>
      <label>节点名称<UiInput size="sm" aria-label="节点名称" v-model="node.title" /></label>
      <div class="group">
        <strong>上游连接</strong>
        <div v-for="(id, i) in node.dependsOn" :key="id" class="row">
          <code>{{ id }}</code><UiButton
            size="sm"
            variant="ghost"
            @click="node.dependsOn?.splice(i, 1)"
            >断开</UiButton
          >
        </div>
        <small v-for="id in incoming" :key="id">引用 {{ id }} · 修改字段引用可断开</small>
        <UiSelect
          v-if="upstream.length"
          size="sm"
          model-value=""
          :options="upstream"
          placeholder="添加上游节点"
          @update:model-value="emit('link', String($event), selected)"
        />
        <small v-if="!incoming.size && !node.dependsOn?.length">触发后直接运行</small>
      </div>
      <template v-if="node.type === 'command' || node.type === 'capability'">
        <label
          >插件<UiSelect
            size="sm"
            aria-label="选择插件"
            placeholder="选择已启用的插件"
            :model-value="node.pluginId ?? ''"
            :options="pluginOptions"
            @update:model-value="choosePlugin"
        /></label>
        <small v-if="!pluginOptions.length">请先启用提供自动化操作的插件。</small>
        <small v-if="node.pluginId && !plugin">插件不可用 · {{ node.pluginId }}</small>
        <template v-if="node.type === 'command'">
          <label
            >自动化命令<UiSelect
              size="sm"
              aria-label="自动化命令"
              :model-value="node.commandId ?? ''"
              :options="commands"
              @update:model-value="selectAction('commandId', $event)"
          /></label>
          <small v-if="plugin && !commands.length">该插件没有声明可自动化的命令。</small>
        </template>
        <template v-else>
          <label
            >能力<UiSelect
              size="sm"
              :model-value="node.capabilityId ?? ''"
              :options="capabilityOptions"
              @update:model-value="
                node.capabilityId = String($event);
                delete node.operation;
              "
          /></label>
          <label
            >操作<UiSelect
              size="sm"
              :model-value="node.operation ?? ''"
              :options="operations"
              @update:model-value="selectAction('operation', $event)"
          /></label>
          <small>{{
            capabilities.length
              ? '执行前宿主会复查操作的自动化授权。'
              : '该插件没有声明允许自动化的能力。'
          }}</small>
        </template>
      </template>
      <PluginWorkflowMapping
        v-if="node.type !== 'condition'"
        v-model="node.inputs"
        :label="node.type === 'map' ? '变量映射' : '操作参数'"
        :paths="paths"
      />
      <div class="row">
        <strong>{{ node.type === 'condition' ? '判断表达式' : '运行条件' }}</strong><UiSwitch
          v-if="node.type !== 'condition'"
          :model-value="!!node.when"
          aria-label="启用条件"
          @update:model-value="condition"
        />
      </div>
      <template v-if="node.when">
        <PluginWorkflowBinding v-model="node.when.left" :paths="paths" />
        <UiSelect
          size="sm"
          aria-label="运算符"
          :model-value="node.when.op"
          :options="ops"
          @update:model-value="operator($event as WorkflowCondition['op'])"
        />
        <PluginWorkflowBinding v-if="node.when.right" v-model="node.when.right" :paths="paths" />
        <small>{{
          node.type === 'condition'
            ? '返回布尔值。下游节点可引用此结果设置运行条件。'
            : '条件不满足时跳过此节点。'
        }}</small>
      </template>
      <template v-if="node.type === 'command' || node.type === 'capability'">
        <div class="row">
          <strong>写入目标</strong
          ><UiSwitch
            :model-value="!!node.write"
            :disabled="!!operationMeta?.writes && !!node.write"
            aria-label="需要写入"
            @update:model-value="write"
          />
        </div>
        <small v-if="operationMeta?.writes">此操作必须指定目标并确认写入。</small>
        <template v-if="node.write"
          ><PluginWorkflowBinding v-model="node.write.target" :paths="paths" /><label
            >冲突策略<UiSelect
              size="sm"
              :model-value="node.write.conflict"
              :options="conflicts"
              @update:model-value="
                node.write.conflict = $event as WorkflowWrite['conflict']
              " /></label
          ><small>每次写入都需要宿主授权并确认目标。</small></template
        >
        <div class="row">
          <label
            >重试次数<UiInput
              size="sm"
              type="number"
              :min="0"
              :max="3"
              :disabled="!operationMeta?.idempotent && !node.retries"
              :model-value="String(node.retries ?? 0)"
              @update:model-value="budget(node, 'retries', $event)" /></label
          ><label
            >超时（毫秒）<UiInput
              size="sm"
              type="number"
              :min="1"
              :max="60000"
              :model-value="String(node.timeoutMs ?? '')"
              @update:model-value="budget(node, 'timeoutMs', $event)"
          /></label>
        </div>
      </template>
      <label
        >失败处理<UiSelect
          size="sm"
          :model-value="node.onError ?? 'stop'"
          :options="policies"
          @update:model-value="node.onError = $event as WorkflowNode['onError']"
      /></label>
      <UiButton size="sm" variant="danger" @click="emit('remove', node.id)">删除节点</UiButton>
    </template>
  </div>
</template>
<style scoped lang="scss">
.inspector,
.group,
label {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.inspector {
  gap: 14px;
  padding: 16px;
  font-size: var(--ui-font-size-sm);
  overflow-wrap: anywhere;
}

.inspector > * {
  min-width: 0;
}

.group {
  padding: 12px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-surface-panel-muted);
}

.row,
.row label:has(gt-switch) {
  display: flex;
  gap: 8px;
  justify-content: space-between;
  align-items: center;
}

.row > * {
  min-width: 0;
}

.row gt-input,
.row gt-select {
  flex: 1;
}

small,
code {
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-muted);
  line-height: 1.55;
}

code {
  font-family: var(--ui-font-mono, Consolas, monospace);
}

label {
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
}
</style>
