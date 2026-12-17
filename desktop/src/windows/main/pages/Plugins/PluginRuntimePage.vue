<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute } from 'vue-router';
import { useConfirmDialog } from '../../composables/useConfirmDialog';
import UiButton from '../../components/ui/UiButton.vue';
import { resolvePluginPageIdentity } from './plugin_runtime_identity';
import { usePluginSurface } from './plugin_surface';
import PluginSurfaceNotice from './PluginSurfaceNotice.vue';
import RemotePluginPage from './RemotePluginPage.vue';
import LegacyPluginPage from './LegacyPluginPage.vue';

const route = useRoute();
const { pluginId, pageId } = resolvePluginPageIdentity(route);
const { knowledgePageId, assetId, editorId, formatId } = route.query;
// assetId alone can also be a regular tool's deep link.
const editorRequest =
  knowledgePageId !== undefined || (editorId !== undefined && formatId !== undefined);
const knowledgeEditor =
  typeof knowledgePageId === 'string' &&
  typeof assetId === 'string' &&
  typeof editorId === 'string' &&
  typeof formatId === 'string' &&
  knowledgePageId &&
  assetId &&
  editorId &&
  formatId
    ? { pageId: knowledgePageId, assetId, editorId, formatId }
    : undefined;
const { mode, refresh } = usePluginSurface(pluginId, pageId, knowledgeEditor);
const { show } = useConfirmDialog();
const edited = ref(false);

// Remote UI has no durable-save acknowledgement. Do not infer a save from a patch or an ACK.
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
    return true;
  return ['knowledgePageId', 'assetId', 'editorId', 'formatId'].every(
    (key) => to.query[key] === from.query[key]
  );
});
onMounted(() => window.addEventListener('beforeunload', beforeUnload));
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));
</script>

<template>
  <div class="plugin-runtime-page">
    <div v-if="mode === 'checking'" role="status">正在检查插件…</div>
    <PluginSurfaceNotice
      v-else-if="editorRequest && !knowledgeEditor"
      issue="editor"
      :plugin-id="pluginId"
    />
    <RemotePluginPage
      v-else-if="mode === 'remote'"
      :plugin-id="pluginId"
      :page-id="pageId"
      @edited="edited = true"
    />
    <LegacyPluginPage
      v-else-if="mode === 'legacy'"
      :plugin-id="pluginId"
      :page-id="pageId"
      :knowledge-editor="knowledgeEditor"
    />
    <PluginSurfaceNotice v-else :issue="mode" :plugin-id="pluginId">
      <template #actions>
        <UiButton
          v-if="knowledgeEditor"
          size="sm"
          @click="$router.push({ path: '/knowledge', query: { nodeId: knowledgeEditor.pageId } })"
          >在知识库查看</UiButton
        >
        <UiButton v-if="mode === 'failed'" size="sm" @click="refresh">重试</UiButton>
      </template>
    </PluginSurfaceNotice>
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
