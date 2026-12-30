<script lang="ts" setup>
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import type { GridItem } from '../../../types/grid';
import UiButton from '../../../components/ui/UiButton.vue';
import { useWidgetInteraction } from '../plugin_widget_viewport';
import { remoteWidgetSession, type ConnectionState } from '../remote_widget_session';

const props = defineProps<{
  item: GridItem;
  pluginId: string;
  widgetId: string;
  interactive: boolean;
  headerActionHost?: HTMLElement;
}>();
const host = ref<HTMLElement>();
const status = ref<'loading' | 'ready' | 'error'>('loading');
const connection = ref<ConnectionState>('connected');
const updated = ref('');
const notice = ref('');
const canInteract = useWidgetInteraction();
let session: ReturnType<typeof remoteWidgetSession> | undefined;
let intersection: IntersectionObserver | undefined;
let resize: ResizeObserver | undefined;
let category: MutationObserver | undefined;
let active = true;
let intersecting = typeof IntersectionObserver === 'undefined';
let width = 0;
let height = 0;
let frame = 0;

function sync() {
  const el = host.value;
  if (!el) return;
  // Grid drag can temporarily translate the original element outside the viewport.
  // Observe the real intersection again after the grid releases the interaction gate.
  const inViewport = intersecting || (!!session && !props.interactive);
  const visible =
    active && inViewport && !document.hidden && getComputedStyle(el).visibility !== 'hidden';
  const interactive = visible && props.interactive && canInteract();
  const size = { width, height, colSpan: props.item.colSpan, rowSpan: props.item.rowSpan };
  if (!session && visible && props.interactive && width && height) {
    const action = props.headerActionHost;
    session = remoteWidgetSession(
      el.shadowRoot!,
      window.pluginHostApi,
      (state, reason) => {
        notice.value =
          reason === 'upgrade'
            ? '此插件使用旧版运行时，请升级插件。'
            : reason === 'unavailable'
              ? '当前版本尚未获准在共享运行时执行。'
              : reason === 'disabled'
                ? '宿主已停用共享运行时。'
                : '';
        status.value = state;
      },
      (state, time) => {
        connection.value = state;
        if (time !== undefined) updated.value = new Date(time).toLocaleTimeString();
      },
      action ? (action.shadowRoot ?? action.attachShadow({ mode: 'open' })) : undefined
    );
    void session.mount({
      ...size,
      pluginId: props.pluginId,
      widgetId: props.widgetId,
      instanceId: props.item.id,
    });
  }
  session?.state(visible, interactive);
  if (visible && width && height) session?.resize(size);
}
function retry() {
  status.value = 'loading';
  connection.value = 'connected';
  session = undefined;
  sync();
}
function measure(w: number, h: number) {
  if (w < 1 || h < 1) return;
  width = Math.round(w);
  height = Math.round(h);
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0;
      sync();
    });
}
onMounted(() => {
  const el = host.value!;
  el.attachShadow({ mode: 'open' });
  if (typeof IntersectionObserver !== 'undefined') {
    intersection = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (!last) return;
      intersecting = last.isIntersecting;
      sync();
    });
    intersection.observe(el);
  }
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver((entries) => {
      const rect = entries[entries.length - 1]?.contentRect;
      if (rect) measure(rect.width, rect.height);
    });
    resize.observe(el);
  }
  // Home keeps the inactive category connected with visibility:hidden.
  const slot = el.closest('.comp-area-container');
  if (slot) {
    category = new MutationObserver(sync);
    category.observe(slot, { attributes: true, attributeFilter: ['style', 'class'] });
  }
  document.addEventListener('visibilitychange', sync);
  const rect = el.getBoundingClientRect();
  measure(el.clientWidth || rect.width, el.clientHeight || rect.height);
});
watch(
  [() => props.interactive, canInteract, () => props.item.colSpan, () => props.item.rowSpan],
  sync,
  { flush: 'post' }
);
onActivated(() => {
  active = true;
  sync();
});
onDeactivated(() => {
  active = false;
  sync();
});
onBeforeUnmount(() => {
  intersection?.disconnect();
  resize?.disconnect();
  category?.disconnect();
  document.removeEventListener('visibilitychange', sync);
  cancelAnimationFrame(frame);
  session?.dispose();
});
</script>

<template>
  <div class="remote-plugin-surface">
    <div
      ref="host"
      class="remote-plugin-widget"
      :data-connection="connection"
      :aria-busy="status === 'loading' || connection === 'waking'"
    />
    <div v-if="status === 'loading'" role="status">加载中…</div>
    <div
      v-else-if="status === 'ready' && ['waking', 'confirm', 'stale'].includes(connection)"
      class="remote-plugin-notice"
      role="status"
    >
      {{
        connection === 'waking'
          ? '正在唤醒…'
          : connection === 'confirm'
            ? '操作未执行，请重新确认'
            : '更新于 ' + updated
      }}
    </div>
    <div v-else-if="status === 'error'" role="alert">
      {{ notice || '卡片暂不可用' }}
      <UiButton
        v-if="!notice"
        size="sm"
        :disabled="!interactive"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="retry"
        >重试</UiButton
      >
    </div>
  </div>
</template>

<style scoped lang="scss">
.remote-plugin-surface {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  position: relative;
  overflow: hidden;
  isolation: isolate;
  > .remote-plugin-notice {
    position: absolute;
    right: 4px;
    bottom: 4px;
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 12px;
    pointer-events: none;
    background: color-mix(in srgb, var(--widget-text-primary, currentColor) 10%, transparent);
    color: var(--widget-text-primary, currentColor);
  }
  > [role]:not(.remote-plugin-notice) {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }
}
.remote-plugin-widget {
  width: 100%;
  height: 100%;
  container-type: size;
  contain: strict;
  overflow: auto;
  cursor: auto;
  scrollbar-width: thin;
  user-select: text;

  html.light & {
    color-scheme: light;
  }
  html.dark & {
    color-scheme: dark;
  }
}
</style>
