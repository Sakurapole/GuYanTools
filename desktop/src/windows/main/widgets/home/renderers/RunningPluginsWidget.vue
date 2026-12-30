<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import type { PluginRuntimeMetrics, PluginRuntimeStatus } from '@/contracts/plugin_runtime_metrics';
import type { WidgetRenderItem } from '../widget_size';
import UiIconButton from '../../../components/ui/UiIconButton.vue';
import UiScrollbar from '../../../components/ui/UiScrollbar.vue';

const props = defineProps<{ item: WidgetRenderItem; interactive: boolean }>();
const api = window.pluginHostApi;
const metrics = ref<PluginRuntimeMetrics[]>([]);
const plugins = ref<InstalledPluginRecord[]>([]);
const loading = ref(false);
const error = ref('');
let timer: ReturnType<typeof setTimeout> | undefined;
let removeNativeListener: (() => void) | undefined;
let disposed = false;

const labels: Record<PluginRuntimeStatus, string> = {
  registered: '已注册',
  queued: '排队中',
  restricted: '受限',
  running: '运行中',
  idle: '待激活',
  activating: '启动中',
  suspended: '已休眠',
  suspending: '休眠中',
  disabled: '已停用',
  error: '异常',
};

const activeRows = computed(() =>
  metrics.value.filter(
    (row) =>
      row.runtimeCount > 0 ||
      row.processCount > 0 ||
      row.status === 'running' ||
      row.status === 'activating' ||
      row.status === 'queued'
  )
);

function pluginName(pluginId: string) {
  return (
    plugins.value.find((item) => item.manifest.id === pluginId)?.manifest.displayName ?? pluginId
  );
}

function formatCpu(value?: number) {
  return value === undefined ? '—' : `${value.toFixed(1)}%`;
}

function formatMemory(value?: number) {
  if (value === undefined) return '—';
  return value < 1024 ? `${Math.round(value)} KiB` : `${(value / 1024).toFixed(1)} MiB`;
}

async function refresh() {
  if (disposed || loading.value || !api?.listPluginRuntimeMetrics) return;
  if (timer) clearTimeout(timer);
  loading.value = true;
  try {
    const [nextMetrics, nextPlugins] = await Promise.all([
      api.listPluginRuntimeMetrics(),
      api.listPlugins(),
    ]);
    if (disposed) return;
    metrics.value = nextMetrics;
    plugins.value = nextPlugins;
    error.value = '';
  } catch {
    if (!disposed) error.value = '暂时无法读取插件运行状态';
  } finally {
    loading.value = false;
    if (!disposed) timer = setTimeout(refresh, 3000);
  }
}

function scheduleRefresh() {
  if (!disposed) void refresh();
}

onMounted(() => {
  removeNativeListener = api?.onNativeRuntimesChanged?.(scheduleRefresh);
  void refresh();
});

onBeforeUnmount(() => {
  disposed = true;
  if (timer) clearTimeout(timer);
  removeNativeListener?.();
});
</script>

<template>
  <section
    class="running-plugins-widget"
    :class="{ 'running-plugins-widget--wall': item.wall && !!item.color }"
    :aria-busy="loading"
    aria-label="已运行插件"
  >
    <header class="running-plugins-widget__header">
      <strong :title="props.item.label">{{ props.item.label }}</strong>
      <UiIconButton
        class="running-plugins-widget__refresh"
        size="sm"
        variant="ghost"
        title="刷新运行状态"
        aria-label="刷新运行状态"
        :disabled="loading || !props.interactive"
        @pointerdown.stop
        @dblclick.stop
        @click.stop="refresh"
      >
        <svg
          width="16"
          height="16"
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
    </header>
    <div v-if="error" class="running-plugins-widget__message" role="alert">{{ error }}</div>
    <div v-else-if="activeRows.length === 0" class="running-plugins-widget__message" role="status">
      {{ loading ? '正在读取运行状态…' : '暂无运行中的插件' }}
    </div>
    <UiScrollbar v-else class="running-plugins-widget__scroll" :x="false" :size="5">
      <ul class="running-plugins-widget__list">
        <li v-for="row in activeRows" :key="row.pluginId" class="running-plugins-widget__row">
          <div class="running-plugins-widget__identity">
            <strong :title="pluginName(row.pluginId)">{{ pluginName(row.pluginId) }}</strong>
            <span class="running-plugins-widget__status" :data-status="row.status">
              {{ labels[row.status] }}
            </span>
            <span class="running-plugins-widget__detail">
              <span>运行时 {{ row.runtimeCount }}</span>
              <span>进程 {{ row.processCount }}</span>
            </span>
          </div>
          <dl class="running-plugins-widget__usage">
            <div>
              <dt>CPU</dt>
              <dd>{{ formatCpu(row.cpuPercent) }}</dd>
            </div>
            <div>
              <dt>内存</dt>
              <dd>{{ formatMemory(row.workingSetKiB) }}</dd>
            </div>
          </dl>
        </li>
      </ul>
    </UiScrollbar>
  </section>
</template>

<style lang="scss" scoped>
.running-plugins-widget {
  container: running-plugins / inline-size;
  --running-plugins-ink: var(--widget-text-primary, var(--gt-color-text));
  --running-plugins-muted: var(--widget-text-secondary, var(--theme-ink-secondary));
  --running-plugins-surface: color-mix(in srgb, var(--running-plugins-ink) 9%, transparent);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  border: 2px solid transparent;
  border-radius: inherit;
  background: transparent;
  color: var(--running-plugins-ink);
  font-size: var(--ui-font-size-xs);
  line-height: 1.4;
}

.running-plugins-widget__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 8px 3px 10px;
  border-bottom: 1px solid var(--ui-border-subtle);
  background: var(--running-plugins-surface);
}

.running-plugins-widget__header strong {
  min-width: 0;
  overflow: hidden;
  font-size: var(--ui-font-size-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.running-plugins-widget__refresh {
  flex: none;
  color: var(--running-plugins-ink);

  svg {
    color: var(--running-plugins-ink);
  }
}

.running-plugins-widget__scroll {
  flex: 1 1 0;
  min-height: 0;
}

.running-plugins-widget__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.running-plugins-widget__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  gap: 5px 12px;
  padding: 7px 12px 7px 10px;
}

.running-plugins-widget__row + .running-plugins-widget__row {
  border-top: 1px solid var(--ui-border-subtle);
}

.running-plugins-widget__identity {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  min-width: 0;
  gap: 2px 6px;
}

.running-plugins-widget__identity strong {
  font-size: var(--ui-font-size-sm);
  overflow-wrap: anywhere;
}

.running-plugins-widget__status {
  color: var(--running-plugins-muted);

  &[data-status='running']::before {
    display: inline-block;
    width: 5px;
    height: 5px;
    margin-inline-end: 4px;
    border-radius: 50%;
    background: var(--ui-state-success);
    vertical-align: 0.1em;
    content: '';
  }

  &[data-status='error'] {
    color: var(--ui-state-danger);
  }
}

.running-plugins-widget__detail,
.running-plugins-widget__usage {
  display: flex;
  flex-wrap: wrap;
  gap: 1px 8px;
  font-variant-numeric: tabular-nums;
}

.running-plugins-widget__detail {
  flex-basis: 100%;
  color: var(--running-plugins-muted);
}

.running-plugins-widget__usage {
  margin: 0;

  > div {
    display: flex;
    flex-wrap: wrap;
    gap: 0 4px;
  }

  dt {
    color: var(--running-plugins-muted);
  }

  dd {
    margin: 0;
    font-weight: 600;
  }
}

.running-plugins-widget__message {
  display: flex;
  flex: 1 1 0;
  min-height: 0;
  align-items: center;
  justify-content: center;
  padding: 0 8px;
  color: var(--running-plugins-muted);
  text-align: center;
}

@container running-plugins (min-width: 300px) {
  .running-plugins-widget__row {
    grid-template-columns: minmax(0, 1fr) max-content;
  }

  .running-plugins-widget__usage {
    display: grid;
    grid-template-columns: minmax(58px, max-content) minmax(87px, max-content);
    gap: 12px;
  }
}

@container running-plugins (max-width: 96px) {
  .running-plugins-widget__header {
    min-height: 26px;
    padding-inline: 4px;
  }

  .running-plugins-widget__header strong,
  .running-plugins-widget__identity strong {
    font-size: 12px;
  }

  .running-plugins-widget__refresh {
    display: none;
  }

  .running-plugins-widget__row {
    padding-inline: 5px 8px;
  }
}

.running-plugins-widget--wall {
  --running-plugins-ink: var(--widget-text-primary, #f5fbff);
  --running-plugins-muted: var(
    --widget-text-secondary,
    color-mix(in srgb, var(--running-plugins-ink) 82%, transparent)
  );
}
</style>
