<script setup lang="ts">
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type { PluginAiChatScope, PluginAiToolSummary } from '@/contracts/plugin_ai_tools';
import UiButton from '../../components/ui/UiButton.vue';

const props = defineProps<{ pluginId?: string; scope?: PluginAiChatScope }>();
const tools = shallowRef<PluginAiToolSummary[]>([]);
const pending = ref(false);
const error = ref(false);
const selected = computed(() => tools.value.filter((item) => item.selected));
let generation = 0;
let active = false;
let unsubscribe: (() => void) | undefined;

async function refresh() {
  if (!active) return;
  const epoch = ++generation;
  error.value = false;
  const api = window.pluginHostApi?.aiTools;
  if (!api || (!props.pluginId && !props.scope)) {
    tools.value = [];
    return;
  }
  try {
    const items = await api.list(props.pluginId, props.scope ? { ...props.scope } : undefined);
    if (epoch === generation)
      tools.value = items.filter((item) =>
        props.scope ? item.approved : item.pluginId === props.pluginId
      );
  } catch {
    if (epoch === generation) {
      tools.value = [];
      error.value = true;
    }
  }
}
function handleToggle(event: Event) {
  if ((event.target as HTMLDetailsElement).open) void refresh();
}
function activate() {
  if (active) return;
  active = true;
  unsubscribe = window.pluginHostApi?.onContributionsChanged?.(refresh);
  void refresh();
}
function deactivate() {
  active = false;
  generation++;
  unsubscribe?.();
  unsubscribe = undefined;
  tools.value = [];
}
onMounted(activate);
onActivated(activate);
onDeactivated(deactivate);
onBeforeUnmount(deactivate);
watch(
  () => [props.pluginId, props.scope],
  () => {
    tools.value = [];
    void refresh();
  },
  { deep: true }
);

async function toggle(item: PluginAiToolSummary) {
  const api = window.pluginHostApi?.aiTools;
  if (!api || pending.value || !tools.value.includes(item)) return;
  pending.value = true;
  try {
    if (props.scope) {
      const next = item.selected
        ? selected.value.filter((tool) => tool !== item)
        : [...selected.value, item];
      await api.setChatTools(
        { ...props.scope },
        next.map((tool) => ({ pluginId: tool.pluginId, toolId: tool.id }))
      );
    } else if (props.pluginId === item.pluginId) {
      await api.setApproval(item.pluginId, item.id, !item.approved);
    }
    await refresh();
  } catch {
    error.value = true;
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <details
    v-if="tools.length || error"
    class="plugin-ai-tools"
    :class="{ chat: scope }"
    @toggle="handleToggle"
  >
    <summary>
      AI 插件工具 · {{ scope ? selected.length : tools.filter((t) => t.approved).length }} /
      {{ tools.length }}
    </summary>
    <div class="plugin-ai-tools__body">
      <p v-if="scope">
        仅对当前会话的 {{ scope.providerId }} /
        {{ scope.modelId }}
        启用。发送消息或重新生成时，模型可收到所选工具的说明、参数定义和下方标明的结果。
      </p>
      <p v-else>
        授权仅在本次运行的当前工作区有效。还需在对话中单独选择。撤回会立即取消该工具的对话授权。
      </p>
      <p>执行操作或传入文本前会再次确认。插件仅接收模型指定的声明参数。</p>
      <div
        v-for="item in tools"
        :key="JSON.stringify([item.pluginId, item.id])"
        class="plugin-ai-tools__entry"
      >
        <div>
          <strong>{{ scope ? item.pluginName + ' · ' : '' }}{{ item.title }}</strong>
          <p>{{ item.description }}</p>
          <small>{{ item.effect === 'action' ? '操作' : '读取' }} · {{ item.commandId }}</small>
          <p>
            参数
            {{ item.arguments.map((arg) => arg.name + ' (' + arg.type + ')').join('、') || '无' }}
            反馈
            {{
              item.output === 'status' ? '完成状态' : item.output === 'boolean' ? '是或否' : '数值'
            }}
          </p>
        </div>
        <UiButton
          type="button"
          variant="secondary"
          size="sm"
          :disabled="pending"
          @click="toggle(item)"
        >
          {{
            scope
              ? item.selected
                ? '停止使用'
                : '在此对话启用'
              : item.approved
                ? '撤回授权'
                : '允许选择'
          }}
        </UiButton>
      </div>
      <p v-if="error" role="alert">未能更新工具授权，请重新打开此面板。</p>
    </div>
  </details>
</template>
<style scoped>
.plugin-ai-tools {
  padding: 10px 14px;
  border: 1px solid var(--ui-border-subtle);
  border-radius: var(--ui-radius-md);
  background: var(--ui-surface-panel-muted);
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
  min-width: 0;
  overflow-wrap: anywhere;
}
.plugin-ai-tools.chat {
  margin: 0 14px 4px;
}
summary {
  cursor: pointer;
  padding: 4px 0;
  font-weight: 650;
}
.plugin-ai-tools__body {
  max-height: min(32vh, 320px);
  overflow: auto;
  scrollbar-width: thin;
}
.plugin-ai-tools__entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-top: 1px solid var(--ui-border-subtle);
  padding: 10px 0;
}
p,
small {
  margin: 4px 0;
  color: var(--ui-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
}
[role='alert'] {
  color: var(--ui-state-error);
}
</style>
