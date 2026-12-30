<script setup lang="ts">
import { useWidget } from '@guyantools/plugin-sdk/vue';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { formatRelativeTime } from '../parsers/text';
import type { AggregatorStore } from '../store';
import type { FeedItem } from '../types';
import Icon from './Icon.vue';

const { store, fixedSource = false } = defineProps<{
  store: AggregatorStore;
  fixedSource?: boolean;
}>();
const widget = useWidget();
const selectedId = ref('');
const page = ref(1);
const notice = ref('');
const failed = ref(false);
const refreshing = ref(false);
const saving = ref(false);
const scope = { kind: 'widget', instanceId: widget.instanceId } as const;
const setting = 'widgetSourceId';
const available = computed(() => store.state.sources.filter((source) => source.enabled));
const source = computed(() => available.value.find((item) => item.id === selectedId.value));
// The host owns temporary input blocking. Disabled styles describe the card's own state.
const refreshDisabled = computed(
  () =>
    refreshing.value ||
    source.value?.lastStatus === 'fetching' ||
    !store.hasPermission('network.fetch')
);
const options = computed(() => available.value.map(({ id, name }) => ({ label: name, value: id })));
const articles = computed(() =>
  store.latestWidgetItems.value.filter((item) => item.sourceId === source.value?.id)
);
const columns = computed(() => (widget.width >= 760 ? 3 : widget.width >= 500 ? 2 : 1));
const showExcerpt = computed(() => widget.width >= 280 && widget.height >= 230);
const pageSize = computed(() => {
  const header = 62;
  const row = showExcerpt.value ? 84 : widget.width < 260 ? 60 : 48;
  // Leave some extra rows available by scrolling before advancing the page.
  return Math.max(6, Math.min(36, Math.ceil((widget.height - header) / row + 2) * columns.value));
});
const pageCount = computed(() => Math.max(1, Math.ceil(articles.value.length / pageSize.value)));
const visibleArticles = computed(() => {
  const start = (Math.min(page.value, pageCount.value) - 1) * pageSize.value;
  return articles.value.slice(start, start + pageSize.value);
});
const tabItems = computed(() =>
  available.value.map(({ id, name }) => {
    const unread = store.unreadCountBySource.value[id];
    return { label: unread ? `${name} (${unread})` : name, value: id };
  })
);

watch(
  available,
  (sources) => {
    if (!fixedSource && !sources.some(({ id }) => id === selectedId.value)) {
      selectedId.value = sources[0]?.id ?? '';
    }
  },
  { immediate: true }
);
watch(selectedId, () => {
  page.value = 1;
  notice.value = '';
});
watch(pageCount, (count) => {
  page.value = Math.min(page.value, count);
});
watch(pageSize, (nextSize, previousSize) => {
  page.value = Math.floor(((page.value - 1) * previousSize) / nextSize) + 1;
});

let stopSettings: (() => void) | undefined;
let settingsRequest = 0;
async function loadSource() {
  const request = ++settingsRequest;
  try {
    const value = await store.api.settings.get(setting, scope);
    if (request === settingsRequest) selectedId.value = typeof value === 'string' ? value : '';
  } catch {
    if (request === settingsRequest) showNotice('无法读取此卡片的信息源设置', true);
  }
}

onMounted(() => {
  if (!fixedSource) return;
  stopSettings = store.api.settings.onChanged((change) => {
    if (
      change.key === setting &&
      (change.scope !== 'widget' || change.instanceId === widget.instanceId)
    )
      void loadSource();
  });
  void loadSource();
});
onUnmounted(() => {
  stopSettings?.();
  ++settingsRequest;
});

async function selectSource(event: CustomEvent<{ value: string }>) {
  const id = event.detail.value;
  if (!available.value.some((item) => item.id === id)) return;
  if (!fixedSource) {
    selectedId.value = id;
    return;
  }
  saving.value = true;
  ++settingsRequest;
  try {
    await store.api.settings.set(setting, id, scope);
    selectedId.value = id;
  } catch {
    showNotice('无法保存选择，请检查插件的设置权限', true);
  } finally {
    saving.value = false;
  }
}

function showNotice(message: string, isError = false) {
  failed.value = isError;
  notice.value = message;
}

async function refresh() {
  const current = source.value;
  if (!current) return;
  refreshing.value = true;
  showNotice(`正在同步 ${current.name}…`);
  try {
    const result = await store.refreshSource(current.id);
    if (selectedId.value === current.id)
      showNotice(
        result.ok ? `同步完成 · 新增 ${result.addedCount} 条` : (result.error ?? '同步失败'),
        !result.ok
      );
  } catch {
    if (selectedId.value === current.id) showNotice('同步失败，请重试', true);
  } finally {
    refreshing.value = false;
  }
}

async function openArticle(item: FeedItem) {
  try {
    await store.api.navigation.openPage('main', item.id);
  } catch {
    showNotice('无法打开文章，请确认插件页面可用后重试', true);
  }
}
</script>

<template>
  <section class="feed-digest" data-ui-components="guyantools" :aria-busy="refreshing">
    <gt-icon-button
      v-if="source"
      class="feed-digest__refresh"
      data-widget-header-action="true"
      data-action-key="digest-refresh"
      size="sm"
      variant="ghost"
      :title="
        refreshing
          ? '正在同步…'
          : store.hasPermission('network.fetch')
            ? `同步 ${source.name}`
            : '同步需要网络访问权限'
      "
      aria-label="同步当前信息源"
      :disabled="refreshDisabled"
      @click="refresh"
      ><Icon name="refresh"
    /></gt-icon-button>
    <div v-if="options.length" class="feed-digest__toolbar">
      <gt-select
        v-if="fixedSource"
        class="feed-digest__select"
        data-action-key="digest-source-select"
        aria-label="选择固定信息源"
        placeholder="选择信息源"
        size="sm"
        :options="options"
        :value="source?.id ?? ''"
        :disabled="saving"
        @gt-change="selectSource"
      />
      <gt-tabs
        v-else
        data-action-key="digest-source-tabs"
        variant="scrollable"
        size="sm"
        aria-label="信息源"
        :items="tabItems"
        :value="selectedId"
        @gt-change="selectSource"
      />
    </div>
    <p
      v-if="notice"
      class="feed-digest__notice"
      :data-error="failed ? 'true' : undefined"
      role="status"
    >
      {{ notice }}
    </p>
    <gt-scrollbar :key="`${selectedId}:${page}`" class="feed-digest__scroll" x="false" size="5">
      <ul
        v-if="visibleArticles.length"
        class="feed-digest__list"
        aria-label="最新更新"
        :data-columns="columns"
      >
        <li v-for="item in visibleArticles" :key="item.id">
          <button
            type="button"
            class="feed-digest__article"
            :data-action-key="`digest-article-${item.id}`"
            :data-unread="item.read ? undefined : 'true'"
            :title="item.title"
            @click="openArticle(item)"
          >
            <span class="feed-digest__title">{{ item.title }}</span>
            <span v-if="showExcerpt && item.summary" class="feed-digest__excerpt">{{
              item.summary
            }}</span>
            <span class="feed-digest__meta">
              <span v-if="!item.read" class="feed-digest__unread">未读</span>
              <time>{{ formatRelativeTime(item.publishedAt) }}</time>
            </span>
            <span class="feed-digest__arrow" aria-hidden="true">›</span>
          </button>
        </li>
      </ul>
      <p v-else class="feed-digest__message">
        {{
          source
            ? '这个信息源还没有更新'
            : options.length
              ? '在上方选择一个信息源'
              : '请先在插件设置中启用信息源'
        }}
      </p>
    </gt-scrollbar>
    <div v-if="pageCount > 1" class="feed-digest__pages">
      <button type="button" aria-label="上一页" :disabled="page <= 1" @click="page--">‹</button>
      <span>{{ page }} / {{ pageCount }} · 共 {{ articles.length }} 条</span>
      <button type="button" aria-label="下一页" :disabled="page >= pageCount" @click="page++">
        ›
      </button>
    </div>
  </section>
</template>
