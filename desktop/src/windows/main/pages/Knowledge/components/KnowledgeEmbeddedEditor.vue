<script setup lang="ts">
import { nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import type { PluginViewportBounds } from '@/contracts/plugin_host';

const props = defineProps<{
  active: boolean;
  pluginId: string;
  pageId: string;
  editorId: string;
  formatId: string;
  knowledgePageId: string;
  assetId: string;
}>();

const emit = defineEmits<{
  ready: [mountId: string];
  error: [message: string];
}>();

const hostRef = ref<HTMLElement | null>(null);
let mountId = '';
let resizeObserver: ResizeObserver | null = null;
let disposed = false;
let mounting = false;
let lastBounds: PluginViewportBounds | null = null;

function readBounds(): PluginViewportBounds | null {
  const element = hostRef.value;
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

async function syncView() {
  if (!mountId || disposed) return;
  const bounds = readBounds();
  if (!bounds) return;
  lastBounds = bounds;
  try {
    await window.pluginHostApi?.updateKnowledgeEditorView(mountId, bounds, props.active);
  } catch (error) {
    if (!disposed) emit('error', error instanceof Error ? error.message : String(error));
  }
}

async function mount() {
  if (mountId || mounting || disposed) return;
  const bounds = readBounds();
  if (!bounds || !window.pluginHostApi) return;
  mounting = true;
  try {
    const result = await window.pluginHostApi.mountKnowledgeEditor({
      pluginId: props.pluginId,
      pageId: props.pageId,
      editorId: props.editorId,
      formatId: props.formatId,
      knowledgePageId: props.knowledgePageId,
      assetId: props.assetId,
      bounds,
    });
    if (disposed) {
      await window.pluginHostApi.unmountKnowledgeEditor(result.mountId);
      return;
    }
    mountId = result.mountId;
    lastBounds = bounds;
    emit('ready', mountId);
    await window.pluginHostApi.updateKnowledgeEditorView(mountId, bounds, props.active);
  } catch (error) {
    if (!disposed) emit('error', error instanceof Error ? error.message : String(error));
  } finally {
    mounting = false;
  }
}

onMounted(() => {
  resizeObserver = new ResizeObserver(() => void syncView());
  if (hostRef.value) resizeObserver.observe(hostRef.value);
  void nextTick(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => void mount()));
  });
});

watch(() => props.active, () => void syncView());
onDeactivated(() => {
  if (!mountId || !lastBounds) return;
  void window.pluginHostApi?.updateKnowledgeEditorView(mountId, lastBounds, false);
});
onActivated(() => void syncView());

onBeforeUnmount(() => {
  disposed = true;
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (mountId) {
    void window.pluginHostApi?.unmountKnowledgeEditor(mountId).catch((error: unknown) => {
      console.error('释放知识库编辑器失败', error);
    });
  }
  mountId = '';
});
</script>

<template>
  <div ref="hostRef" class="knowledge-embedded-editor" :aria-hidden="!active" />
</template>

<style scoped>
.knowledge-embedded-editor {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
