<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  PLUGIN_LOG_ARCHIVE_DAYS,
  PLUGIN_LOG_PAGE_SIZE,
  isPluginLogLevel,
  type PluginRuntimeLogCursor,
  type PluginRuntimeLogEntry,
  type PluginLogLevel,
  type PluginLogSource,
} from '@/contracts/plugin_runtime_logs';
import UiButton from '../../components/ui/UiButton.vue';
import UiInput from '../../components/ui/UiInput.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import UiSelect from '../../components/ui/UiSelect.vue';

const levelLabels: Record<PluginLogLevel, string> = {
  debug: '调试',
  info: '信息',
  warn: '警告',
  error: '错误',
};
const sourceLabels: Record<PluginLogSource, string> = {
  logger: '插件接口',
  page: '插件页面',
  widget: '组件页面',
  worker: 'Worker',
  native: '原生应用',
  'native-core': '原生核心',
  process: '插件子进程',
  model: '模型进程',
};

const levelOptions = [
  { label: '全部级别', value: 'all' },
  ...Object.entries(levelLabels).map(([value, label]) => ({ label, value })),
];
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
});
const fullTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'medium',
});
const api = window.pluginHostApi;
const plugins = ref<{ label: string; value: string }[]>([]);
const selectedPlugin = ref('');
const selectedDate = ref('');
const today = ref('');
const dates = ref<{ label: string; value: string }[]>([]);
const level = ref<string | number>('all');
const search = ref('');
const queryText = ref('');
const entries = ref<PluginRuntimeLogEntry[]>([]);
const pageCursors = ref<string[]>([]);
const hasOlder = ref(false);
const loadingPlugins = ref(true);
const loadingLogs = ref(false);
const pluginError = ref(false);
const logError = ref(false);
const datesError = ref(false);
let listRequest = 0;
let stopListening: (() => void) | undefined;

watch(search, (value, _, onCleanup) => {
  const timer = setTimeout(() => {
    queryText.value = value.trim().slice(0, 500);
  }, 250);
  onCleanup(() => clearTimeout(timer));
});

async function loadPlugins() {
  const request = ++listRequest;
  try {
    const records = await api.listPlugins();
    if (request !== listRequest) return;
    plugins.value = records
      .map(({ manifest }) => ({
        label: manifest.displayName,
        value: manifest.id,
      }))
      .sort((left, right) => left.label.localeCompare(right.label, 'zh-CN'));
    if (!plugins.value.some(({ value }) => value === selectedPlugin.value)) {
      selectedPlugin.value = plugins.value[0]?.value ?? '';
    }
    pluginError.value = false;
  } catch {
    if (request === listRequest) pluginError.value = true;
  } finally {
    if (request === listRequest) loadingPlugins.value = false;
  }
}

async function loadDates(pluginId: string, preferred: string, signal: AbortSignal) {
  try {
    const result = await api.listRuntimeLogDates(pluginId);
    if (signal.aborted) return;
    today.value = result.today;
    dates.value = result.dates.map((date) => ({
      value: date,
      label: date === result.today ? `${date}（今天）` : date,
    }));
    selectedDate.value = result.dates.includes(preferred) ? preferred : result.today;
    datesError.value = false;
  } catch {
    if (!signal.aborted) datesError.value = true;
  }
}

watch(selectedPlugin, (pluginId, _, onCleanup) => {
  const preferred = selectedDate.value;
  selectedDate.value = '';
  dates.value = [];
  datesError.value = false;
  if (!pluginId) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  void loadDates(pluginId, preferred, controller.signal);
});

watch(
  [selectedPlugin, selectedDate, level, queryText],
  () => {
    pageCursors.value = [];
  },
  { flush: 'sync' }
);

watch(
  [selectedPlugin, selectedDate, level, queryText, pageCursors],
  ([pluginId, date, severity, needle, cursors], _, onCleanup) => {
    entries.value = [];
    logError.value = false;
    hasOlder.value = false;
    loadingLogs.value = Boolean(pluginId && date);
    if (!pluginId || !date) return;

    const controller = new AbortController();
    const before = cursors.at(-1);
    let live: PluginRuntimeLogCursor | undefined;
    let timer: ReturnType<typeof setTimeout>;
    onCleanup(() => {
      controller.abort();
      clearTimeout(timer);
    });

    async function refresh() {
      try {
        const page = await api.listRuntimeLogs({
          pluginId,
          date,
          level: isPluginLogLevel(severity) ? severity : undefined,
          search: needle || undefined,
          before,
          live,
        });
        if (controller.signal.aborted) return;
        if (!page.incremental) {
          entries.value = page.entries;
          hasOlder.value = page.hasOlder;
        } else if (page.entries.length) {
          const merged = [...page.entries, ...entries.value].sort((a, b) =>
            b.id.localeCompare(a.id)
          );
          entries.value = merged.slice(0, PLUGIN_LOG_PAGE_SIZE);
          hasOlder.value ||= page.hasOlder || merged.length > PLUGIN_LOG_PAGE_SIZE;
        }
        if (page.today !== today.value) {
          const preferred = date === today.value ? page.today : date;
          await loadDates(pluginId, preferred, controller.signal);
        }
        live = before ? undefined : page.live;
        logError.value = false;
      } catch {
        if (!controller.signal.aborted) logError.value = true;
      } finally {
        if (!controller.signal.aborted) {
          loadingLogs.value = false;
          if ((!before && date === today.value) || logError.value)
            timer = setTimeout(refresh, 1500);
        }
      }
    }
    void refresh();
  }
);

onMounted(() => {
  stopListening = api.onContributionsChanged(loadPlugins);
  void loadPlugins();
});
onBeforeUnmount(() => {
  listRequest++;
  stopListening?.();
});
</script>

<template>
  <section class="plugin-logs" aria-labelledby="plugin-logs-title">
    <header class="plugin-logs__header">
      <div>
        <h1 id="plugin-logs-title">插件运行日志</h1>
        <p>按本地日期保存 · 每 {{ PLUGIN_LOG_ARCHIVE_DAYS }} 天压缩归档</p>
      </div>
      <div class="plugin-logs__filters">
        <UiSelect
          class="plugin-logs__plugin"
          :model-value="selectedPlugin"
          :options="plugins"
          :disabled="!plugins.length"
          aria-label="选择插件"
          placeholder="选择插件"
          size="sm"
          @update:model-value="selectedPlugin = String($event)"
        />
        <UiSelect
          :model-value="selectedDate"
          :options="dates"
          :disabled="!dates.length"
          aria-label="日志日期"
          placeholder="选择日期"
          size="sm"
          @update:model-value="selectedDate = String($event)"
        />
        <UiSelect v-model="level" :options="levelOptions" aria-label="日志级别" size="sm" />
        <UiInput
          v-model="search"
          :maxlength="500"
          aria-label="搜索日志"
          placeholder="搜索日志…"
          size="sm"
        />
      </div>
    </header>

    <div class="plugin-logs__panel">
      <div class="plugin-logs__columns">
        <span>时间</span><span>级别 / 来源</span><span>消息</span>
      </div>
      <p v-if="pluginError || datesError || logError" class="plugin-logs__status" role="status">
        {{
          pluginError
            ? '读取插件列表失败'
            : datesError
              ? '读取日志日期失败'
              : '读取日志失败，正在重试'
        }}
      </p>
      <p v-else-if="!entries.length" class="plugin-logs__status" role="status">
        {{
          loadingPlugins || loadingLogs || (selectedPlugin && !selectedDate)
            ? '正在读取…'
            : !selectedPlugin
              ? '暂无已安装的插件'
              : queryText || level !== 'all'
                ? '没有匹配的日志'
                : '此插件在所选日期暂无日志'
        }}
      </p>
      <UiScrollbar v-else class="plugin-logs__scroll">
        <ol class="plugin-logs__list" aria-label="运行日志">
          <li v-for="entry in entries" :key="entry.id" class="plugin-logs__row">
            <time
              :datetime="new Date(entry.timestamp).toISOString()"
              :title="fullTimeFormat.format(entry.timestamp)"
            >
              {{ timeFormat.format(entry.timestamp) }}
            </time>
            <div class="plugin-logs__labels">
              <span :class="`plugin-logs__level--${entry.level}`">{{
                levelLabels[entry.level]
              }}</span>
              <span>{{ sourceLabels[entry.source] }}</span>
            </div>
            <div class="plugin-logs__text">
              <div>{{ entry.message }}</div>
              <div v-if="entry.meta" class="plugin-logs__meta">{{ entry.meta }}</div>
            </div>
          </li>
        </ol>
      </UiScrollbar>
      <div v-if="hasOlder || pageCursors.length" class="plugin-logs__pagination">
        <UiButton
          size="sm"
          :disabled="!pageCursors.length || loadingLogs"
          @click="pageCursors = pageCursors.slice(0, -1)"
        >
          较新日志
        </UiButton>
        <UiButton
          size="sm"
          :disabled="!hasOlder || loadingLogs"
          @click="pageCursors = [...pageCursors, entries[entries.length - 1].id]"
        >
          较早日志
        </UiButton>
      </div>
    </div>
  </section>
</template>

<style scoped lang="scss">
.plugin-logs {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px clamp(12px, 3vw, 32px);
  min-height: 0;
  color: var(--gt-color-text);

  &__header,
  &__filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }

  &__header {
    justify-content: space-between;
    h1 {
      margin: 0;
      font-size: 20px;
    }
    p {
      margin: 4px 0 0;
      color: var(--gt-color-text-secondary);
      font-size: 12px;
    }
  }

  &__plugin {
    width: clamp(160px, 23vw, 270px);
  }
  &__panel {
    display: flex;
    flex: 1 1 0;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--gt-color-border);
    border-radius: var(--gt-radius-md, 8px);
    background: var(--gt-color-surface);
  }
  &__columns,
  &__row {
    display: grid;
    grid-template-columns: 105px 112px minmax(0, 1fr);
    gap: 10px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--gt-color-border);
  }
  &__columns {
    background: var(--gt-color-surface-muted);
    color: var(--gt-color-text-muted, #718096);
  }
  &__scroll {
    flex: 1;
    min-height: 0;
  }
  &__pagination {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 8px 12px;
    border-top: 1px solid var(--gt-color-border);
  }
  &__list {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  &__row {
    font-size: 12px;
    line-height: 1.6;
  }
  &__row time,
  &__text {
    font-family: var(--gt-font-mono, monospace);
  }
  &__labels {
    display: flex;
    flex-wrap: wrap;
    align-content: start;
    column-gap: 6px;
  }
  &__labels,
  &__row time,
  &__meta,
  &__status {
    color: var(--gt-color-text-muted, #718096);
  }
  &__level--warn {
    color: var(--gt-color-warning, #a16207);
  }
  &__level--error {
    color: var(--gt-color-danger);
  }
  &__level--info {
    color: var(--gt-color-primary);
  }
  &__text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  &__status {
    margin: auto;
    padding: 12px;
    text-align: center;
  }
}

@media (max-width: 620px) {
  .plugin-logs__columns,
  .plugin-logs__row {
    grid-template-columns: 86px 70px minmax(0, 1fr);
    gap: 6px;
    padding-inline: 8px;
  }
}
</style>
