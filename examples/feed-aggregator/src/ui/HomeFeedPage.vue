<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatRelativeTime } from '../parsers/text';
import { stableHash } from '../parsers/text';
import type { AggregatorStore } from '../store';
import type { FilterMode, SortMode, SourceKind } from '../types';
import FeedBrowser from './FeedBrowser.vue';
import Icon from './Icon.vue';

const props = defineProps<{
  store: AggregatorStore;
  onOpenSource: (sourceId: string) => void;
  onOpenSettings: () => void;
}>();

const search = ref('');
const filterMode = ref<FilterMode>('all');
const kindFilter = ref<'all' | SourceKind>('all');
const tagFilter = ref('');
const sortMode = ref<SortMode>(props.store.state.preferences.defaultSort);
const viewName = ref('');
const selectedSavedViewId = ref('');
const filterKey = computed(() =>
  JSON.stringify([
    search.value,
    filterMode.value,
    kindFilter.value,
    sortMode.value,
    tagFilter.value,
  ])
);

watch(
  () => props.store.state.preferences.defaultSort,
  (next) => {
    sortMode.value = next;
  }
);

const enabledSourceIds = computed(
  () =>
    new Set(props.store.state.sources.filter((source) => source.enabled).map((source) => source.id))
);

const filteredItems = computed(() => {
  const query = search.value.trim().toLowerCase();
  const enabledIds = enabledSourceIds.value;
  const items = props.store.state.items.filter((item) => {
    if (!enabledIds.has(item.sourceId)) return false;
    if (filterMode.value === 'unread' && item.read) return false;
    if (filterMode.value === 'starred' && !item.starred) return false;
    if (filterMode.value === 'important' && !item.important) return false;
    if (kindFilter.value !== 'all' && item.sourceKind !== kindFilter.value) return false;
    if (tagFilter.value && !item.tags.includes(tagFilter.value)) return false;

    return (
      !query ||
      `${item.title} ${item.summary} ${item.sourceName} ${item.author ?? ''}`
        .toLowerCase()
        .includes(query)
    );
  });

  if (sortMode.value === 'unread-first') {
    return items.sort((a, b) => Number(a.read) - Number(b.read) || b.publishedAt - a.publishedAt);
  }
  if (sortMode.value === 'source') {
    return items.sort(
      (a, b) => a.sourceName.localeCompare(b.sourceName) || b.publishedAt - a.publishedAt
    );
  }
  return items.sort((a, b) => b.publishedAt - a.publishedAt || b.fetchedAt - a.fetchedAt);
});

function eventValue(event: Event): string {
  return String((event.target as { value?: unknown } | null)?.value ?? '');
}

function applySavedView(event: Event) {
  const id = eventValue(event);
  selectedSavedViewId.value = id;
  const view = props.store.state.savedViews.find((entry) => entry.id === id);
  if (!view) return;
  search.value = view.query;
  filterMode.value = view.filter;
  sortMode.value = view.sort;
  tagFilter.value = view.tags[0] ?? '';
}

async function deleteSavedView() {
  if (!selectedSavedViewId.value) return;
  await props.store.deleteView(selectedSavedViewId.value);
  selectedSavedViewId.value = '';
}

async function saveCurrentView() {
  const name = viewName.value.trim();
  if (!name) return;
  await props.store.saveView({
    id: `view-${stableHash(`${name}|${Date.now()}`)}`,
    name,
    query: search.value,
    filter: filterMode.value,
    sort: sortMode.value,
    tags: tagFilter.value ? [tagFilter.value] : [],
  });
  viewName.value = '';
}
</script>

<template>
  <section class="fa-page fa-page--feed">
    <header class="fa-page-head">
      <div class="fa-page-head__info">
        <h2>聚合信息流</h2>
        <div class="fa-subtitle">
          <span>{{ enabledSourceIds.size }} 个已启用信息源</span>
          <span v-if="store.state.lastGlobalRefreshAt">
            同步于 {{ formatRelativeTime(store.state.lastGlobalRefreshAt) }}
          </span>
        </div>
      </div>

      <div class="fa-actions">
        <gt-button
          class="fa-btn"
          variant="secondary"
          size="sm"
          data-action-key="home-mark-all-read"
          :disabled="store.totalUnreadCount.value === 0"
          @click="store.markAllRead()"
        >
          <Icon name="check" slot="prefix" />
          全部已读
        </gt-button>
        <gt-button
          class="fa-btn"
          variant="primary"
          size="sm"
          data-action-key="home-refresh-all"
          :disabled="store.state.refreshingAll"
          @click="store.refreshAll()"
        >
          <Icon name="refresh" slot="prefix" />
          <span>{{ store.state.refreshingAll ? '同步中…' : '刷新全部' }}</span>
        </gt-button>
      </div>
    </header>

    <div class="fa-toolbar">
      <div class="fa-search-box">
        <gt-input
          class="fa-field-control"
          :value="search"
          type="search"
          size="sm"
          data-action-key="home-search"
          placeholder="搜索标题、摘要或作者"
          aria-label="搜索全部信息源"
          @input="search = eventValue($event)"
        >
          <Icon name="search" slot="prefix" />
        </gt-input>
      </div>

      <gt-tabs
        :value="filterMode"
        class="fa-segmented"
        variant="segmented"
        size="sm"
        data-action-key="home-filter"
        aria-label="阅读状态筛选"
        @change="filterMode = eventValue($event) as FilterMode"
      >
        <option value="all">全部</option>
        <option value="unread">未读 {{ store.totalUnreadCount.value }}</option>
        <option value="starred">收藏 {{ store.starredCount.value }}</option>
        <option value="important">重点</option>
      </gt-tabs>

      <div class="fa-selects">
        <gt-select
          :value="kindFilter"
          class="fa-field-control"
          size="sm"
          data-action-key="home-kind-filter"
          aria-label="信息源类型"
          @change="kindFilter = eventValue($event) as 'all' | SourceKind"
        >
          <option value="all">全部类型</option>
          <option value="rss">RSS 订阅</option>
          <option value="web-html">网页抓取</option>
          <option value="web-json">JSON 抓取</option>
        </gt-select>
        <gt-select
          :value="sortMode"
          class="fa-field-control"
          size="sm"
          data-action-key="home-sort"
          aria-label="排序方式"
          @change="sortMode = eventValue($event) as SortMode"
        >
          <option value="newest">最新发布</option>
          <option value="unread-first">未读优先</option>
          <option value="source">按来源分组</option>
        </gt-select>
        <gt-select
          v-if="store.state.savedViews.length"
          class="fa-field-control"
          size="sm"
          data-action-key="home-saved-view"
          aria-label="已保存视图"
          :value="selectedSavedViewId"
          @change="applySavedView"
        >
          <option value="">保存的视图</option>
          <option v-for="view in store.state.savedViews" :key="view.id" :value="view.id">
            {{ view.name }}
          </option>
        </gt-select>
        <gt-input
          class="fa-field-control"
          size="sm"
          :value="viewName"
          data-action-key="home-save-view-name"
          placeholder="视图名称"
          @input="viewName = eventValue($event)"
        />
        <gt-input
          class="fa-field-control"
          size="sm"
          :value="tagFilter"
          data-action-key="home-tag-filter"
          placeholder="标签"
          @input="tagFilter = eventValue($event)"
        />
        <gt-button
          class="fa-btn"
          size="sm"
          variant="ghost"
          data-action-key="home-save-view"
          :disabled="!viewName.trim()"
          @click="saveCurrentView"
        >
          保存视图
        </gt-button>
        <gt-button
          v-if="selectedSavedViewId"
          class="fa-btn"
          size="sm"
          variant="ghost"
          data-action-key="home-delete-view"
          @click="deleteSavedView"
        >
          删除视图
        </gt-button>
      </div>
    </div>

    <FeedBrowser
      :store="store"
      :items="filteredItems"
      :filter-key="filterKey"
      scope="home"
      :empty-title="store.state.items.length ? '没有匹配的文章' : '还没有聚合条目'"
      :empty-description="
        store.state.items.length
          ? '试试其他关键词或筛选条件。'
          : '刷新已启用的信息源，或添加新的订阅。'
      "
      :on-open-source="onOpenSource"
    >
      <template v-if="!store.state.items.length" #emptyActions>
        <gt-button
          class="fa-btn"
          variant="primary"
          data-action-key="home-empty-refresh"
          :disabled="store.state.refreshingAll"
          @click="store.refreshAll()"
        >
          <Icon name="refresh" slot="prefix" />
          立即同步
        </gt-button>
        <gt-button
          class="fa-btn"
          variant="secondary"
          data-action-key="home-empty-settings"
          @click="onOpenSettings()"
        >
          <Icon name="settings" slot="prefix" />
          管理信息源
        </gt-button>
      </template>
    </FeedBrowser>
  </section>
</template>
