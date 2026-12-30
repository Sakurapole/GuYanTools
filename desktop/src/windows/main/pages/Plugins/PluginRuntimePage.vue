<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import { resolvePluginPageIdentity } from './plugin_runtime_identity';
import { notifyPluginSurfaceError, usePluginSurface } from './plugin_surface';
import RemotePluginPage from './RemotePluginPage.vue';
import LegacyPluginPage from './LegacyPluginPage.vue';

const route = useRoute();
const router = useRouter();
const { pluginId, pageId } = resolvePluginPageIdentity(route);
const { knowledgePageId, assetId, editorId, formatId } = route.query;
const editorSessionToken =
  globalThis.crypto?.randomUUID?.() ?? `knowledge-${Date.now()}-${Math.random().toString(36).slice(2)}`;
// assetId alone can also be a regular tool's deep link.
const editorRequest =
  knowledgePageId !== undefined || (editorId !== undefined && formatId !== undefined);
const pageTarget = computed(() => {
  const value = route.query.pluginTarget;
  return typeof value === 'string' && value.length <= 256 ? value : undefined;
});
const knowledgeEditor =
  typeof knowledgePageId === 'string' &&
  typeof assetId === 'string' &&
  typeof editorId === 'string' &&
  typeof formatId === 'string' &&
  knowledgePageId &&
  assetId &&
  editorId &&
  formatId
    ? { pageId: knowledgePageId, assetId, editorId, formatId, editorSessionToken }
    : undefined;
const redirectingEmbeddedEditor = ref(editorRequest && !!knowledgeEditor);
const { mode, error } = usePluginSurface(pluginId, pageId, knowledgeEditor);
const { show } = useConfirmDialog();
const edited = ref(false);
const notifiedSurfaceError = ref('');
watch(pageTarget, () => {
  edited.value = false;
});

watch(
  [mode, error],
  ([nextMode, nextError]) => {
    if (editorRequest && !knowledgeEditor) {
      const key = `${pluginId}:${pageId}:editor:${String(knowledgePageId ?? '')}`;
      if (notifiedSurfaceError.value === key) return;
      notifiedSurfaceError.value = key;
      const query =
        typeof knowledgePageId === 'string'
          ? `?nodeId=${encodeURIComponent(knowledgePageId)}`
          : '';
      notifyPluginSurfaceError('editor', pluginId, nextError, `/knowledge${query}`);
      return;
    }
    if (
      nextMode === 'checking' ||
      nextMode === 'legacy' ||
      nextMode === 'remote'
    ) {
      notifiedSurfaceError.value = '';
      return;
    }
    const key = `${pluginId}:${pageId}:${nextMode}:${nextError instanceof Error ? nextError.message : String(nextError ?? '')}`;
    if (notifiedSurfaceError.value === key) return;
    notifiedSurfaceError.value = key;
    const clickRoute =
      nextMode === 'editor' && knowledgeEditor
        ? `/knowledge?nodeId=${encodeURIComponent(knowledgeEditor.pageId)}`
        : '/plugins';
    notifyPluginSurfaceError(nextMode, pluginId, nextError, clickRoute);
  },
  { immediate: true }
);

// Only a trusted editor can acknowledge persistence. A general Remote UI ACK cannot.
function confirmLeave() {
  return (
    !edited.value ||
    show({
      title: '离开插件页面？',
      message: '此页面有输入，宿主无法确认是否已保存。请先在插件内保存或复制内容。',
      confirmText: '仍然离开',
      cancelText: '返回页面',
      danger: true,
    })
  );
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (!edited.value) return;
  event.preventDefault();
  event.returnValue = '';
}
onBeforeRouteLeave(confirmLeave);
onBeforeRouteUpdate((to, from) => {
  // The shell keys pages by path, not query. Never reuse a document session for another asset.
  if (to.path !== from.path) return confirmLeave();
  if (
    !editorRequest &&
    to.query.knowledgePageId === undefined &&
    (to.query.editorId === undefined || to.query.formatId === undefined)
  )
    return to.query.pluginTarget === from.query.pluginTarget || confirmLeave();
  return ['knowledgePageId', 'assetId', 'editorId', 'formatId'].every(
    (key) => to.query[key] === from.query[key]
  );
});
onMounted(async () => {
  if (!editorRequest || !knowledgeEditor) {
    redirectingEmbeddedEditor.value = false;
    return;
  }
  try {
    const record = (await window.pluginHostApi.listPlugins()).find(
      (item) => item.manifest.id === pluginId
    );
    const knowledgeEditorPage = record?.manifest.contributes.knowledgeEditors?.some(
      (editor) => editor.pageId === pageId
    );
    if (record && knowledgeEditorPage) {
      await router.replace({
        path: '/knowledge',
        query: {
          nodeId: knowledgeEditor.pageId,
          assetId: knowledgeEditor.assetId,
          pluginId,
          editorId: knowledgeEditor.editorId,
          formatId: knowledgeEditor.formatId,
          openKnowledgeRequestId: globalThis.crypto?.randomUUID?.() ?? String(Date.now()),
        },
      });
      return;
    }
    redirectingEmbeddedEditor.value = false;
  } catch (error) {
    notifyPluginSurfaceError('editor', pluginId, error, '/knowledge');
  }
});
onMounted(() => window.addEventListener('beforeunload', beforeUnload));
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));
</script>

<template>
  <div class="plugin-runtime-page" :data-plugin-id="pluginId" :data-plugin-page-id="pageId">
    <div v-if="mode === 'checking'" role="status">正在检查插件…</div>
    <div v-else-if="redirectingEmbeddedEditor" role="status">正在返回知识库编辑器…</div>
    <RemotePluginPage
      v-else-if="mode === 'remote'"
      :key="pageTarget"
      :plugin-id="pluginId"
      :page-id="pageId"
      :page-target="pageTarget"
      :knowledge-editor="knowledgeEditor"
      @edited="edited = true"
      @dirty="edited = $event"
    />
    <LegacyPluginPage
      v-else-if="mode === 'legacy'"
      :plugin-id="pluginId"
      :page-id="pageId"
      :knowledge-editor="knowledgeEditor"
    />
  </div>
</template>

<style scoped>
.plugin-runtime-page {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
