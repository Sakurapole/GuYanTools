<script setup lang="ts">
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import type { PluginKnowledgeEditorViewInput, PluginViewportBounds } from '@/contracts/plugin_host';
import type { RemoteHostApi } from '@guyantools/plugin-sdk';
import UiButton from '../../../components/ui/UiButton.vue';
import PluginSurfaceNotice from '../../Plugins/PluginSurfaceNotice.vue';
import { usePluginSurface, surfaceError, type SurfaceIssue } from '../../Plugins/plugin_surface';
import { exportKnowledgeOriginal, prepareLegacyEditor } from '../knowledge_editor_migration';
import { remoteWidgetSession, type ConnectionState } from '../../../widgets/home/remote_widget_session';

const props = defineProps<Omit<PluginKnowledgeEditorViewInput, 'bounds'> & { active: boolean }>();
const emit = defineEmits<{
  ready: [mountId: string];
  dirty: [dirty: boolean];
  error: [message: string];
  preview: [];
}>();
const { mode } = usePluginSurface(props.pluginId, props.pageId, props);
const hostRef = ref<HTMLElement>();
const issue = ref<SurfaceIssue>();
const exporting = ref(false);
const controller = new AbortController();
const mountId = ref('');
const remoteSessionId = ref('');
const editorSessionToken = ref('');
const dirtyState = ref(false);
let resizeObserver: ResizeObserver;
let activated = true;
let mounting = false;
let lastBounds: PluginViewportBounds | undefined;
let remoteRoot: ShadowRoot | undefined;
let remoteSession: ReturnType<typeof remoteWidgetSession> | undefined;
let removeDirtyListener: (() => void) | undefined;

function blocked() {
  return (
    controller.signal.aborted ||
    (mode.value !== 'legacy' && mode.value !== 'remote') ||
    !!issue.value
  );
}

function createRemoteHost(): RemoteHostApi {
  const api = window.pluginHostApi;
  return {
    mountRemoteWidget: async ({ pluginId, width, height }) => {
      editorSessionToken.value ||= await api.issueKnowledgeEditorSessionToken();
      return api.mountRemotePage({
          pluginId,
          pageId: props.pageId,
          width,
          height,
          knowledgeEditor: {
            editorSessionToken: editorSessionToken.value,
            knowledgePageId: props.knowledgePageId,
            assetId: props.assetId,
            editorId: props.editorId,
            formatId: props.formatId,
          },
        });
    },
    sendRemoteWidget: api.sendRemoteWidget,
    readRemoteWidgetAsset: api.readRemoteWidgetAsset,
    onRemoteWidgetFrame: api.onRemoteWidgetFrame,
  };
}

function disposeRemote() {
  remoteSession?.dispose();
  remoteSession = undefined;
  remoteSessionId.value = '';
  editorSessionToken.value = '';
}

function handleRemoteStatus(
  status: 'ready' | 'error',
  reason?: 'upgrade' | 'unavailable' | 'disabled'
) {
  if (status === 'ready') return;
  issue.value = reason === 'upgrade' ? 'upgrade' : reason === 'unavailable' ? 'unavailable' : 'failed';
  emit('error', '编辑器不可用，请检查插件状态或导出导入时的原件。');
}

function handleRemoteConnection(state: ConnectionState) {
  if (state === 'detached') return;
}

type CloseResult = { ok: true } | { ok: false; reason: 'dirty' | 'loading' | 'conflict' };

async function requestClose(force = false): Promise<CloseResult> {
  if (mounting) return { ok: false, reason: 'loading' };
  if (remoteSessionId.value) {
    const state = await window.pluginHostApi
      .getKnowledgeEditorSessionState(remoteSessionId.value)
      .catch(() => 'conflict');
    if (state === 'closed') {
      disposeRemote();
      return { ok: true };
    }
    if (state !== 'clean' && state !== 'closed' && !force) {
      return { ok: false, reason: state === 'saving' ? 'loading' : state === 'conflict' ? 'conflict' : 'dirty' };
    }
    if (force) await window.pluginHostApi.forceCloseKnowledgeEditor(remoteSessionId.value).catch(() => undefined);
    else {
      const result = await window.pluginHostApi
        .requestKnowledgeEditorClose(remoteSessionId.value)
        .catch(() => ({ allowed: false, state: 'conflict' }));
      if (!result.allowed) {
        return { ok: false, reason: result.state === 'saving' ? 'loading' : result.state === 'conflict' ? 'conflict' : 'dirty' };
      }
    }
  }
  if (issue.value && !force) return { ok: false, reason: 'conflict' };
  if (dirtyState.value && !force) return { ok: false, reason: 'dirty' };

  if (mountId.value) {
    const dirty = await window.pluginHostApi
      .getKnowledgeEditorDirty(mountId.value)
      .catch(() => true);
    if (dirty && !force) return { ok: false, reason: 'dirty' };
    await window.pluginHostApi.unmountKnowledgeEditor(mountId.value).catch(() => undefined);
    mountId.value = '';
  }
  disposeRemote();
  return { ok: true };
}

function setDirty(dirty: boolean) {
  dirtyState.value = dirty;
  emit('dirty', dirty);
}

defineExpose({ requestClose });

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
    if (mode.value === 'remote') {
      if (mountId.value) {
        await window.pluginHostApi.updateKnowledgeEditorView(mountId.value, lastBounds, visible);
        return;
      }
      if (remoteSession) {
        remoteSession.state(visible, visible && activated && props.active && !document.hidden);
        if (lastBounds) {
          remoteSession.resize({
            width: lastBounds.width,
            height: lastBounds.height,
            colSpan: 12,
            rowSpan: 12,
          });
        }
        return;
      }
      if (!visible || mounting) return;
      mounting = true;
      remoteRoot ??= hostRef.value.attachShadow({ mode: 'open' });
      remoteSession = remoteWidgetSession(remoteRoot, createRemoteHost(), handleRemoteStatus, handleRemoteConnection);
      remoteSessionId.value =
        (await remoteSession.mount({
          pluginId: props.pluginId,
          widgetId: `page:${props.pageId}`,
          instanceId: `knowledge:${props.knowledgePageId}`,
          width: lastBounds.width,
          height: lastBounds.height,
          colSpan: 12,
          rowSpan: 12,
        })) ?? '';
      if (blocked() || !activated || !props.active || document.hidden) {
        disposeRemote();
        return;
      }
      if (remoteSessionId.value) emit('ready', remoteSessionId.value);
      return;
    }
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
  remoteRoot = hostRef.value!.attachShadow({ mode: 'open' });
  remoteRoot.addEventListener('input', () => setDirty(true), true);
  const onDirty = window.pluginHostApi?.onKnowledgeEditorDirty;
  removeDirtyListener = onDirty
    ? onDirty((id, dirty) => {
        if (id === mountId.value || id === remoteSessionId.value) setDirty(dirty);
      })
    : undefined;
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
  removeDirtyListener?.();
  disposeRemote();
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
      v-else-if="issue || (mode !== 'legacy' && mode !== 'remote')"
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
