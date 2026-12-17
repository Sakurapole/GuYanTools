<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import type { GridItem } from '../../../types/grid';
import UiButton from '../../../components/ui/UiButton.vue';
import type { PluginWidgetViewInput } from '@/contracts/plugin_host';
import { useWidgetViewport, queueWidgetOperation } from '../plugin_widget_viewport';

const props = defineProps<{
  item: GridItem;
  pluginId: string;
  widgetId: string;
  interactive: boolean;
}>();
const surface = ref<HTMLElement | null>(null);
const bounds = useWidgetViewport(surface, () => props.interactive);
const status = ref<'paused' | 'loading' | 'mounted' | 'error' | 'upgrade'>('paused');
const retry = ref(0);
let revision = 0;
let mounted: PluginWidgetViewInput | undefined;
const api = window.pluginHostApi;
let sharedOnly: boolean | undefined;

async function release() {
  const old = mounted;
  if (!old || !api) return;
  mounted = undefined;
  try {
    await api.widgetVisibility(old.pluginId, old.widgetId, old.instanceId, false);
  } finally {
    await api.unmountWidget(old.instanceId);
  }
}

function sync(next?: PluginWidgetViewInput) {
  const request = ++revision;
  const id = props.item.id;
  if (!next) status.value = 'paused';
  else if (!mounted) status.value = 'loading';
  void queueWidgetOperation(id, async () => {
    if (request !== revision) return;
    try {
      if (!next) return await release();
      if (!api?.mountWidget) throw new Error('WIDGET_HOST_UNAVAILABLE');
      if (sharedOnly === undefined)
        sharedOnly = (await api.getHostSummary?.())?.sharedRuntimeOnly === true;
      if (request !== revision) return;
      if (sharedOnly) {
        status.value = 'upgrade';
        return;
      }
      if (mounted) {
        await api.updateWidgetBounds(next);
      } else {
        mounted = next;
        await api.mountWidget(next);
        if (!bounds.value) return;
        await api.widgetVisibility(next.pluginId, next.widgetId, id, true);
      }
      if (request === revision) status.value = 'mounted';
    } catch {
      await release().catch((): void => {});
      if (request === revision) status.value = 'error';
    }
  });
}
watch(
  [bounds, () => props.item.colSpan, () => props.item.rowSpan, retry],
  ([rect, colSpan, rowSpan]) => {
    sync(
      rect
        ? {
            pluginId: props.pluginId,
            widgetId: props.widgetId,
            instanceId: props.item.id,
            ...rect,
            colSpan,
            rowSpan,
          }
        : undefined
    );
  },
  { immediate: true }
);
onBeforeUnmount(() => sync());
</script>
<template>
  <div ref="surface" class="custom-plugin-widget" :aria-busy="status === 'loading'">
    <span v-if="status === 'upgrade'" role="status"
      >此卡片使用旧版 HTML，请在插件管理中升级插件。原有布局和设置已保留。</span
    >
    <template v-else-if="status === 'error'">
      <span>卡片加载失败</span>
      <UiButton
        size="sm"
        :disabled="!interactive"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="retry++"
        >重试</UiButton
      >
    </template>
    <span v-else-if="!interactive">自定义卡片预览</span>
    <span v-else-if="status === 'loading'">加载中…</span>
    <span v-else-if="status === 'paused'">已暂停</span>
  </div>
</template>
<style scoped lang="scss">
.custom-plugin-widget {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 4px;
  color: var(--widget-text-secondary, inherit);
}
</style>
