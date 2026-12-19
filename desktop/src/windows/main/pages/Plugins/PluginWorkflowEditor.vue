<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type { WorkflowDefinition, WorkflowNode } from '@/contracts/plugin_workflow';
import UiButton from '../../components/ui/UiButton.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import UiTextarea from '../../components/ui/UiTextarea.vue';
import PluginWorkflowCanvas from './PluginWorkflowCanvas.vue';
import PluginWorkflowInspector from './PluginWorkflowInspector.vue';
import PluginWorkflowRuns from './PluginWorkflowRuns.vue';
import { useWorkflowSession } from './PluginWorkflowSession';
import {
  newWorkflow,
  createNode,
  graph,
  startId,
  endId,
  types,
  dependencies,
  connectionError,
  nodeBindings,
  type Point,
} from './PluginWorkflowGraph';
const {
  saved,
  plugins,
  draft,
  selected,
  panel,
  records,
  current,
  error,
  message,
  busy,
  dirty,
  existing,
  canRun,
  reset,
  load,
  save,
  remove,
  importDraft,
  history,
  show,
  start,
  cancel,
} = useWorkflowSession();
const root = ref<HTMLElement>();
const editing = ref<'import' | 'export'>();
const json = ref('');
const pending = shallowRef<{ label: string; act: () => void }>();
const tabs = [
  { key: 'inspect', label: '配置' },
  { key: 'history', label: '运行记录' },
];
const options = computed(() => [
  ...(!existing.value ? [{ label: draft.value.name, value: draft.value.id }] : []),
  ...saved.value.map((d) => ({
    label: d.id === draft.value.id ? draft.value.name : d.name,
    value: d.id,
  })),
]);
const invalid = () => {
  if (!root.value?.querySelector('[data-invalid]')) return false;
  error.value = '请修正当前字段的格式';
  return true;
};
function inspect(id: string) {
  if (busy.value || invalid()) return;
  editing.value = undefined;
  selected.value = id;
  show('inspect');
}
function add(type: WorkflowNode['type']) {
  if (busy.value || invalid()) return;
  if (draft.value.nodes.length >= 64) {
    error.value = '最多添加 64 个节点';
    return;
  }
  const node = createNode(draft.value, type, selected.value);
  draft.value.nodes.push(node);
  inspect(node.id);
}
function connect(from: string, to: string) {
  if (busy.value) return;
  const issue = connectionError(dependencies(draft.value.nodes), from, to);
  if (issue) {
    error.value = issue;
    return;
  }
  const n = draft.value.nodes.find((v) => v.id === to);
  if (n && draft.value.nodes.some((v) => v.id === from)) {
    (n.dependsOn ??= []).push(from);
    inspect(to);
  }
}
function move(id: string, point: Point) {
  const n = draft.value.nodes.find((v) => v.id === id);
  if (n && !busy.value) {
    n.position = point;
  }
}
function arrange() {
  const layout = graph(draft.value).layout;
  for (const n of draft.value.nodes) n.position = layout.get(n.id);
}
function removeNode(id: string) {
  if (busy.value) return;
  const used =
    draft.value.nodes.some(
      (n) =>
        n.id !== id &&
        nodeBindings(n).some((b) => b.ref.split('.')[1] === id && b.ref.startsWith('nodes.'))
    ) ||
    Object.values(draft.value.outputs ?? {}).some(
      (b) => 'ref' in b && b.ref.split('.')[1] === id && b.ref.startsWith('nodes.')
    );
  if (used) {
    error.value = '请先移除对节点 ' + id + ' 的变量引用';
    return;
  }
  draft.value.nodes = draft.value.nodes.filter((n) => n.id !== id);
  for (const n of draft.value.nodes)
    if (n.dependsOn) n.dependsOn = n.dependsOn.filter((d) => d !== id);
  selected.value = startId;
  show('inspect');
}
function discard(act: () => void) {
  if (dirty.value || root.value?.querySelector('[data-invalid]'))
    pending.value = { label: '当前修改尚未保存，确定放弃修改？', act };
  else act();
}
function choose(def: WorkflowDefinition) {
  if (!busy.value)
    discard(() => {
      editing.value = undefined;
      reset(def);
    });
}
function change(id: string | number) {
  const def = saved.value.find((d) => d.id === id);
  if (def && id !== draft.value.id) choose(def);
}
function confirm() {
  const action = pending.value;
  pending.value = undefined;
  action?.act();
}
function exchange(mode: 'import' | 'export') {
  if (invalid()) return;
  json.value = mode === 'export' ? JSON.stringify(draft.value, null, 2) : '';
  editing.value = mode;
}
async function loadFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  if (file.size > 131072) {
    error.value = '文件超过 128 KB';
    return;
  }
  const id = draft.value.id;
  try {
    const text = await file.text();
    if (id === draft.value.id && editing.value === 'import') json.value = text;
  } catch {
    error.value = '读取文件失败';
  }
}
function download() {
  const url = URL.createObjectURL(new Blob([json.value], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = draft.value.id + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
function submit() {
  if (!invalid()) void save();
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (pending.value) pending.value = undefined;
    else if (editing.value) editing.value = undefined;
    else if (panel.value !== 'inspect') show('inspect');
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || busy.value || pending.value || editing.value) return;
  if (event.key.toLowerCase() === 's') {
    event.preventDefault();
    submit();
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (!invalid()) show('trial');
  }
}
watch(
  () => draft.value.id,
  () => {
    editing.value = undefined;
    pending.value = undefined;
    json.value = '';
  }
);
</script>
<template>
  <section class="workflow" aria-label="工作流编辑器" ref="root" @keydown="key" tabindex="-1">
    <div class="workflow__bar" :inert="busy || !!pending">
      <UiSelect
        class="workflow__switch"
        size="sm"
        aria-label="选择工作流"
        :model-value="draft.id"
        :options="options"
        @update:model-value="change"
      />
      <span class="workflow__state" :class="{ enabled: draft.enabled && !dirty }">{{
        dirty ? '未保存' : !existing ? '草稿' : draft.enabled ? '已启用' : '已停用'
      }}</span>
      <UiButton size="sm" variant="ghost" @click="choose(newWorkflow())">新建</UiButton>
      <UiButton size="sm" variant="ghost" @click="exchange('import')">导入</UiButton>
      <UiButton size="sm" variant="ghost" @click="exchange('export')">导出</UiButton>
      <UiButton
        v-if="existing"
        size="sm"
        variant="ghost"
        @click="pending = { label: '删除工作流并停止它的运行任务？', act: remove }"
        >删除</UiButton
      >
      <span class="spacer" />
      <UiButton size="sm" variant="secondary" @click="!invalid() && save(true)">校验</UiButton>
      <UiButton size="sm" variant="secondary" title="Ctrl + S" @click="submit">保存</UiButton>
      <UiButton
        size="sm"
        variant="secondary"
        title="Ctrl + Enter"
        @click="!invalid() && show('trial')"
        >试跑</UiButton
      >
      <UiButton
        size="sm"
        variant="primary"
        :disabled="!canRun"
        :title="canRun ? '执行当前工作流' : '请先启用并保存'"
        @click="show('manual')"
        >运行</UiButton
      >
    </div>
    <div v-if="pending" class="workflow__bar" role="alertdialog" :aria-label="pending.label">
      {{ pending.label }}<span class="spacer" /><UiButton
        size="sm"
        variant="secondary"
        @click="pending = undefined"
        >取消</UiButton
      ><UiButton size="sm" variant="danger" @click="confirm">确定</UiButton>
    </div>
    <div
      v-if="error || message || busy"
      class="workflow__notice"
      :class="{ failure: error }"
      :role="error ? 'alert' : 'status'"
    >
      {{ error || (busy ? '处理中…' : message)
      }}<UiButton v-if="error" size="sm" variant="ghost" @click="discard(() => load())"
        >重新加载</UiButton
      >
    </div>
    <div class="workflow__workspace" :inert="!!pending || busy">
      <div class="workflow__graph">
        <div class="workflow__palette">
          <UiButton size="sm" variant="ghost" @click="inspect(startId)">触发器</UiButton>
          <UiButton
            v-for="(name, type) in types"
            :key="type"
            size="sm"
            variant="secondary"
            :data-add="type"
            @click="add(type)"
            >＋ {{ name }}</UiButton
          >
          <UiButton size="sm" variant="ghost" @click="inspect(endId)">输出</UiButton>
        </div>
        <PluginWorkflowCanvas
          :definition="draft"
          :disabled="busy"
          :selected="selected"
          :run="panel === 'history' ? current : undefined"
          @select="inspect"
          @move="move"
          @arrange="arrange"
          @link="connect"
          @remove="removeNode"
        />
      </div>
      <aside aria-label="工作流详情">
        <UiTabs
          size="sm"
          variant="segmented"
          stretch
          :items="tabs"
          :model-value="
            panel === 'inspect' && !editing
              ? 'inspect'
              : panel === 'history' && !editing
                ? 'history'
                : ''
          "
          @update:model-value="
            !invalid() && ((editing = undefined), show($event as 'inspect' | 'history'))
          "
        />
        <UiScrollbar class="workflow__details" :x="false" :y="true">
          <div v-if="editing" class="workflow__file">
            <strong>{{ editing === 'import' ? '导入为停用副本' : '导出工作流' }}</strong>
            <input
              v-if="editing === 'import'"
              type="file"
              accept=".json,application/json"
              aria-label="选择工作流文件"
              @change="loadFile"
            />
            <small>文件包含定义中的固定值。请勿在其中保存密钥。</small>
            <UiTextarea
              v-model="json"
              :rows="13"
              :readonly="editing === 'export'"
              aria-label="工作流 JSON"
              placeholder="粘贴工作流 JSON"
            />
            <UiButton
              v-if="editing === 'import'"
              size="sm"
              :disabled="!json.trim()"
              @click="discard(() => importDraft(json))"
              >校验并导入</UiButton
            >
            <UiButton v-else size="sm" @click="download">下载 JSON</UiButton>
            <UiButton size="sm" variant="ghost" @click="editing = undefined">返回</UiButton>
          </div>
          <PluginWorkflowInspector
            v-else-if="panel === 'inspect'"
            :key="draft.id + selected"
            v-model="draft"
            :selected="selected"
            :plugins="plugins"
            @remove="removeNode"
            @link="connect"
          />
          <PluginWorkflowRuns
            v-else
            :definition="draft"
            :mode="panel"
            :current="current"
            :records="records"
            :busy="busy"
            :can-run="canRun"
            @start="start"
            @cancel="cancel"
            @retry="show"
            @inspect="history"
            @refresh="history()"
          />
        </UiScrollbar>
      </aside>
    </div>
  </section>
</template>
<style scoped lang="scss">
.workflow {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  flex: 1;
  width: 100%;
  height: 100%;
  color: var(--ui-text-primary);
  background: var(--background-color);
  font-size: var(--ui-font-size-sm);
  container-type: inline-size;
  overflow: hidden;
}

.workflow__bar,
.workflow__palette,
.workflow__notice {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 9px clamp(14px, 2vw, 22px);
  border-bottom: 1px solid var(--ui-border-subtle);
}

.workflow__bar {
  background: color-mix(in srgb, var(--ui-surface-panel-muted) 92%, var(--background-color));
}

.workflow__switch {
  width: clamp(180px, 22cqw, 280px);
  min-width: 0;
}

.spacer {
  flex: 1;
}

.workflow__state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  margin-right: 4px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-full);
  background: var(--ui-surface-panel);
  font-size: var(--ui-font-size-xs);
  font-weight: 600;
  color: var(--ui-text-muted);
}

.enabled {
  border-color: color-mix(in srgb, var(--ui-state-success) 34%, transparent);
  background: color-mix(in srgb, var(--ui-state-success) 12%, transparent);
  color: var(--ui-state-success);
}

.workflow__workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(310px, 30cqw, 390px);
  min-width: 0;
  min-height: 0;
  flex: 1;
}

.workflow__graph {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}

.workflow__palette {
  gap: 6px;
  padding: 8px 14px;
  background: var(--ui-surface-panel);
}

.workflow__file {
  display: grid;
  gap: 12px;
  padding: 16px;
  overflow-wrap: anywhere;
}

.workflow__file > * {
  min-width: 0;
  width: 100%;
}

aside {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-left: 1px solid var(--ui-border-subtle);
  background: var(--ui-surface-panel);
}

aside gt-tabs {
  margin: 12px 14px 4px;
}

.workflow__details {
  flex: 1;
  min-height: 0;
  width: 100%;
  display: block;
}

.workflow__notice {
  background: color-mix(in srgb, var(--primary-color) 10%, var(--ui-surface-panel));
  font-size: var(--ui-font-size-xs);
  color: var(--ui-text-secondary);
  overflow-wrap: anywhere;
}

.failure {
  background: color-mix(in srgb, var(--ui-state-error) 12%, var(--ui-surface-panel));
  color: var(--ui-state-error);
}

@container (max-width: 670px) {
  .workflow__workspace {
    grid-template-columns: 100%;
    grid-template-rows: minmax(190px, 48%) minmax(0, 1fr);
    overflow: auto;
  }

  aside {
    border-left: 0;
    border-top: 1px solid var(--ui-border-subtle);
    min-height: 220px;
  }

  .workflow__bar,
  .workflow__palette {
    padding: 8px 10px;
    gap: 6px;
  }

  .spacer {
    display: none;
  }
}
</style>
