<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import type { PluginWidgetContext, PluginWidgetView } from '@guyantools/plugin-sdk';
import type { GridItem } from '../../../types/grid';
import UiButton from '../../../components/ui/UiButton.vue';
import UiIconButton from '../../../components/ui/UiIconButton.vue';
import RemotePluginWidget from './RemotePluginWidget.vue';
import CustomPluginWidget from './CustomPluginWidget.vue';
import { useWidgetViewport, queueWidgetOperation } from '../plugin_widget_viewport';
import { findPluginWidget, usePluginWidgets } from '../plugin_widgets';

const props = defineProps<{ item: GridItem; interactive: boolean }>();
const emit = defineEmits<{ open: []; menu: [event: MouseEvent] }>();
const widgets = usePluginWidgets();
const widget = computed(() => findPluginWidget(widgets.value, props.item.widgetConfig));
const card = computed(() => widget.value?.contribution);
const view = shallowRef<PluginWidgetView>({});
const busy = ref(false);
const error = ref('');
let generation = 0;
let refreshPending = false;
const root = ref<HTMLElement | null>(null);
const custom = computed(() => card.value?.render === 'custom');
const remote = computed(() => card.value?.render === 'remote');
const bounds = useWidgetViewport(
  root,
  () =>
    !!widget.value &&
    props.interactive &&
    !custom.value &&
    !remote.value &&
    typeof IntersectionObserver !== 'undefined'
);
const active = computed(
  () =>
    props.interactive &&
    !!widget.value &&
    !remote.value &&
    (custom.value || !!bounds.value || typeof IntersectionObserver === 'undefined')
);
const api = window.pluginHostApi;

function text(value: unknown) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).slice(0, 512)
    : undefined;
}

function toView(result: unknown): PluginWidgetView {
  if (!result || typeof result !== 'object') return { message: text(result) };
  const { value, message, rows, progress } = result as PluginWidgetView;
  return {
    value: text(value),
    message: text(message),
    progress:
      typeof progress === 'number' && Number.isFinite(progress)
        ? Math.min(100, Math.max(0, progress))
        : undefined,
    rows: Array.isArray(rows)
      ? rows.slice(0, 12).map((row) => ({
          label: text(row?.label) ?? '',
          value: text(row?.value) ?? '',
        }))
      : [],
  };
}

async function run(trigger: PluginWidgetContext['trigger'], selected?: string) {
  const current = widget.value;
  if (!active.value || !api || !current || busy.value) return;
  const { actionId, dataCommandId, id } = current.contribution;
  if (
    trigger === 'load'
      ? !dataCommandId || custom.value
      : selected
        ? !current.contribution.actions?.some((a) => a.id === selected)
        : !actionId
  )
    return;
  const request = ++generation;
  const { id: instanceId, colSpan, rowSpan } = props.item;
  const execute = (event: PluginWidgetContext['trigger']) => {
    const size = { colSpan, rowSpan };
    return event === 'action' && selected
      ? api.executeWidgetCommand(current.pluginId, id, instanceId, event, size, selected)
      : api.executeWidgetCommand(current.pluginId, id, instanceId, event, size);
  };
  busy.value = true;
  error.value = '';
  try {
    let result = await execute(trigger);
    if (request !== generation) return;
    if (result.accepted && trigger === 'action' && dataCommandId && !custom.value) {
      result = await execute('load');
    }
    if (!result.accepted) throw new Error('Plugin command rejected');
    if (request === generation) view.value = toView(result.result);
  } catch {
    if (request === generation) error.value = '插件调用失败，请重试';
  } finally {
    if (request === generation) {
      busy.value = false;
      if (refreshPending) {
        refreshPending = false;
        void run('load');
      }
    }
  }
}

watch(
  [widget, active, () => props.item.id, () => props.item.colSpan, () => props.item.rowSpan],
  ([current, , id], previous) => {
    ++generation;
    busy.value = false;
    refreshPending = false;
    error.value = '';
    if (previous?.[0] !== current || previous?.[2] !== id) view.value = {};
    void run('load');
  },
  { immediate: true }
);
watch(
  [widget, active, () => props.item.id],
  ([current, visible, instanceId], _, cleanup) => {
    if (!current || !visible || custom.value || !api) return;
    const {
      pluginId,
      contribution: { id },
    } = current;
    const report = (show: boolean) => {
      if (api.widgetVisibility)
        void queueWidgetOperation(instanceId, async () => {
          await api.widgetVisibility(pluginId, id, instanceId, show);
        }).catch((): void => {});
    };
    report(true);
    function refresh() {
      if (busy.value) refreshPending = true;
      else void run('load');
    }
    const settings = api.onPluginSettingChanged?.((owner) => {
      if (owner === pluginId) refresh();
    });
    const events =
      'onWidgetUpdated' in api && typeof api.onWidgetUpdated === 'function'
        ? api.onWidgetUpdated(
            (event: { pluginId: string; widgetId: string; instanceId: string }) => {
              if (
                event.pluginId === pluginId &&
                event.widgetId === id &&
                (!event.instanceId || event.instanceId === instanceId)
              )
                refresh();
            }
          )
        : undefined;
    cleanup(() => {
      settings?.();
      events?.();
      report(false);
    });
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  ++generation;
});
</script>

<template>
  <section
    ref="root"
    class="plugin-widget"
    :class="{ 'plugin-widget--custom': custom || remote }"
    :aria-busy="busy"
  >
    <header>
      <strong :title="props.item.label">{{ props.item.label }}</strong>
      <UiIconButton
        v-if="!custom && !remote && card?.dataCommandId"
        size="sm"
        variant="ghost"
        title="刷新卡片"
        aria-label="刷新卡片"
        :disabled="busy || !interactive"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="run('load')"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M21 12a9 9 0 1 1-3-6.7L21 8m0-6v6h-6" />
        </svg>
      </UiIconButton>
      <UiButton
        v-if="card?.pageId || card?.windowId"
        size="sm"
        variant="ghost"
        :disabled="!interactive"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="emit('open')"
        >打开</UiButton
      >
      <UiIconButton
        v-if="interactive && widget"
        size="sm"
        title="卡片菜单"
        aria-label="卡片菜单"
        aria-haspopup="menu"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="emit('menu', $event)"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle v-for="x in [3, 8, 13]" :key="x" :cx="x" cy="8" r="1.4" />
        </svg>
      </UiIconButton>
    </header>
    <div v-if="!widget" class="plugin-widget__message">
      {{ widgets ? '插件已停用或卡片不可用' : '加载中…' }}
    </div>
    <RemotePluginWidget
      v-else-if="remote"
      :key="JSON.stringify([widget.pluginId, widget.contribution.id, item.id, card?.entry])"
      :plugin-id="widget.pluginId"
      :widget-id="widget.contribution.id"
      :item="item"
      :interactive="interactive"
    />
    <CustomPluginWidget
      v-else-if="custom"
      :key="JSON.stringify([widget.pluginId, widget.contribution.id, item.id, card?.entry])"
      :plugin-id="widget.pluginId"
      :widget-id="widget.contribution.id"
      :item="item"
      :interactive="interactive"
    />
    <template v-else>
      <div v-if="view.value !== undefined" class="plugin-widget__value">{{ view.value }}</div>
      <progress v-if="view.progress !== undefined" :value="view.progress" max="100" />
      <div v-for="(row, index) in view.rows" :key="index" class="plugin-widget__row">
        <span>{{ row.label }}</span><b>{{ row.value }}</b>
      </div>
      <div
        v-if="
          error ||
          view.message ||
          (view.value === undefined && !view.rows?.length && view.progress === undefined)
        "
        class="plugin-widget__message"
        role="status"
      >
        {{ error || view.message || (busy ? '加载中…' : card?.description || widget.pluginName) }}
      </div>
    </template>
    <span v-if="custom && error" role="alert">{{ error }}</span>
    <div v-if="!remote && (card?.actionId || card?.actions?.length)" class="plugin-widget__actions">
      <UiButton
        v-if="card?.actionId"
        size="sm"
        variant="secondary"
        :disabled="busy || !interactive"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="run('action')"
        >{{ card.actionLabel || '执行' }}</UiButton
      >
      <UiButton
        v-for="action in card?.actions"
        :key="action.id"
        size="sm"
        variant="secondary"
        :disabled="busy || !interactive"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="run('action', action.id)"
        >{{ action.label }}</UiButton
      >
    </div>
  </section>
</template>

<style scoped lang="scss">
.plugin-widget {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  overflow: auto;
  scrollbar-width: thin;
  color: var(--widget-text-primary, white);
  overflow-wrap: anywhere;
  font-size: 13px;
  line-height: 1.35;
  container-type: inline-size;

  > * {
    flex-shrink: 0;
  }
  &--custom {
    overflow: hidden;
    padding: 4px 6px;
    gap: 3px;
  }
  &__actions {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    margin-top: auto;
    max-height: 45%;
    overflow: auto;
  }
  header,
  &__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  header {
    --ui-button-ghost-text: currentColor;
    --gt-icon-button-color: currentColor;
    gap: 2px;

    gt-button {
      color: inherit;
      margin: 0;
      align-self: center;
    }

    gt-button::part(base),
    gt-icon-button::part(base) {
      color: inherit;
    }
  }
  strong {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  gt-icon-button {
    flex-shrink: 0;
    color: inherit;
  }
  gt-button {
    align-self: flex-start;
    margin-top: auto;
    max-width: 100%;
  }
  progress {
    width: 100%;
    height: 6px;
    accent-color: currentColor;
  }
  &__value {
    font-weight: 650;
    font-size: clamp(18px, 11cqi, 34px);
    line-height: 1.1;
  }
  &__message,
  &__row span {
    color: var(--widget-text-secondary, inherit);
    font-size: 12px;
  }
}
</style>
