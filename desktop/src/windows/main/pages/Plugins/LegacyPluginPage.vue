<script setup lang="ts">
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import type { PluginHostApi } from '@/contracts/plugin_host';
import PluginSurfaceNotice from './PluginSurfaceNotice.vue';
import { surfaceError, type SurfaceIssue } from './plugin_surface';

const props = defineProps<{
  pluginId: string;
  pageId: string;
  knowledgeEditor?: Parameters<PluginHostApi['mountPage']>[3];
}>();
const host = ref<HTMLElement>();
const issue = ref<SurfaceIssue>();
let observer: ResizeObserver;
let active = true;
let requested = false;
let mounting = false;
let frame = 0;
let timers: number[] = [];

async function sync() {
  if (!active || mounting || issue.value || !host.value) return;
  const rect = host.value.getBoundingClientRect();
  const bounds = {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
  if (bounds.width <= 0 || bounds.height <= 0) return;
  try {
    if (requested) {
      await window.pluginHostApi.updateMountedPageBounds(bounds);
    } else {
      requested = mounting = true;
      await window.pluginHostApi.mountPage(
        props.pluginId,
        props.pageId,
        bounds,
        props.knowledgeEditor
      );
      if (!active) release();
      else schedule();
    }
  } catch (error) {
    if (active) issue.value = surfaceError(error);
    release();
  } finally {
    mounting = false;
  }
}
function schedule() {
  timers.forEach((timer) => window.clearTimeout(timer));
  if (!active) return;
  // Reapply native bounds as the host sidebars finish their transition.
  timers = [0, 100, 300, 700].map((delay) => window.setTimeout(sync, delay));
}
function release() {
  if (!requested) return;
  requested = false;
  void window.pluginHostApi.unmountPage(props.pluginId, props.pageId).catch(() => {});
}
function pause() {
  active = false;
  cancelAnimationFrame(frame);
  timers.forEach((timer) => window.clearTimeout(timer));
  if (!mounting) release();
}
function resume() {
  active = true;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(sync);
  });
}
onMounted(() => {
  observer = new ResizeObserver(schedule);
  observer.observe(host.value!);
  window.addEventListener('resize', schedule);
  resume();
});
onActivated(resume);
onDeactivated(pause);
onBeforeUnmount(() => {
  pause();
  observer.disconnect();
  window.removeEventListener('resize', schedule);
});
</script>

<template>
  <div ref="host" class="legacy-plugin-page">
    <PluginSurfaceNotice v-if="issue" :issue="issue" :plugin-id="pluginId" />
  </div>
</template>

<style scoped>
.legacy-plugin-page {
  width: 100%;
  height: 100%;
}
</style>
