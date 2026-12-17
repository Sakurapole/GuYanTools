<script setup lang="ts">
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import type { PluginKnowledgeEditorViewInput, PluginViewportBounds } from '@/contracts/plugin_host';
import UiButton from '../../../components/ui/UiButton.vue';
import PluginSurfaceNotice from '../../Plugins/PluginSurfaceNotice.vue';
import { usePluginSurface, surfaceError, type SurfaceIssue } from '../../Plugins/plugin_surface';
import { exportKnowledgeOriginal, prepareLegacyEditor } from '../knowledge_editor_migration';

const props = defineProps<Omit<PluginKnowledgeEditorViewInput, 'bounds'> & { active: boolean }>();
const emit = defineEmits<{
  ready: [mountId: string];
  error: [message: string];
  preview: [];
}>();
const { mode } = usePluginSurface(props.pluginId, props.pageId, props);
const hostRef = ref<HTMLElement>();
const issue = ref<SurfaceIssue>();
const exporting = ref(false);
const controller = new AbortController();
const mountId = ref('');
let resizeObserver: ResizeObserver;
let activated = true;
let mounting = false;
let lastBounds: PluginViewportBounds | undefined;

function blocked() {
  return controller.signal.aborted || mode.value !== 'legacy' || !!issue.value;
}

async function syncView() {
  const el = hostRef.value;
  if (!el || controller.signal.aborted) return;
  const rect = el.getBoundingClientRect();
  const visible =
    activated &&
    props.active &&
    !document.hidden &&
    !blocked() &&
    rect.width >= 1 &&
    rect.height >= 1;
  if (visible)
    lastBounds = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  if (!lastBounds || (mounting && !mountId.value)) return;
  const api = window.pluginHostApi;
  try {
    if (mountId.value) {
      await api.updateKnowledgeEditorView(mountId.value, lastBounds, visible);
      return;
    }
    if (!visible) return;
    mounting = true;
    await prepareLegacyEditor(props, blocked);
    if (blocked() || !activated || !props.active || document.hidden) return;
    const { pluginId, pageId, editorId, formatId, knowledgePageId, assetId } = props;
    const result = await api.mountKnowledgeEditor({
      pluginId,
      pageId,
      editorId,
      formatId,
      knowledgePageId,
      assetId,
      bounds: lastBounds,
    });
    if (blocked()) {
      await api.unmountKnowledgeEditor(result.mountId);
      return;
    }
    mountId.value = result.mountId;
    emit('ready', result.mountId);
    await api.updateKnowledgeEditorView(
      result.mountId,
      lastBounds,
      activated && props.active && !document.hidden
    );
  } catch (error) {
    if (blocked()) return;
    issue.value = surfaceError(error);
    emit('error', '编辑器不可用，请检查插件状态或导出导入时的原件。');
  } finally {
    mounting = false;
  }
}

async function exportOriginal() {
  if (exporting.value) return;
  exporting.value = true;
  try {
    await exportKnowledgeOriginal(props, controller.signal);
  } catch {
    if (!controller.signal.aborted) emit('error', '无法导出原件，请返回知识库检查源文件。');
  } finally {
    exporting.value = false;
  }
}

onMounted(() => {
  resizeObserver = new ResizeObserver(syncView);
  resizeObserver.observe(hostRef.value!);
  document.addEventListener('visibilitychange', syncView);
});
watch([mode, () => props.active], syncView, { flush: 'post' });
onDeactivated(() => {
  activated = false;
  void syncView();
});
onActivated(() => {
  activated = true;
  void syncView();
});
onBeforeUnmount(() => {
  controller.abort();
  resizeObserver.disconnect();
  document.removeEventListener('visibilitychange', syncView);
  if (mountId.value)
    void window.pluginHostApi.unmountKnowledgeEditor(mountId.value).catch(() => {});
});
</script>

<template>
  <div ref="hostRef" class="knowledge-embedded-editor" :aria-hidden="!props.active">
    <div v-if="mode === 'checking'" role="status">正在检查编辑器…</div>
    <PluginSurfaceNotice
      v-else-if="issue || mode !== 'legacy'"
      :issue="issue || (mode === 'remote' || mode === 'legacy' ? 'editor' : mode)"
      :plugin-id="pluginId"
    >
      <p>导出的是导入时的原件，不包含工作副本中的修改。请勿删除原件或工作副本。</p>
      <template #actions>
        <UiButton v-if="!mountId" size="sm" @click="emit('preview')">返回预览</UiButton>
        <UiButton size="sm" :disabled="exporting" @click="exportOriginal">导出原件</UiButton>
      </template>
    </PluginSurfaceNotice>
  </div>
</template>

<style scoped>
.knowledge-embedded-editor {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
