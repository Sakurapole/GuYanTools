<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatRelativeTime } from '../parsers/text';
import type { AggregatorStore } from '../store';
import type { DiscoveredFeed, FeedSource, FilterMode } from '../types';
import FeedBrowser from './FeedBrowser.vue';
import Icon from './Icon.vue';

const props = defineProps<{
  store: AggregatorStore;
  source: FeedSource;
  initialArticleId?: string;
  onEditSource: (sourceId: string) => void;
  onOpenSource: (sourceId: string) => void;
}>();

const search = ref('');
const filterMode = ref<FilterMode>('all');
const filterKey = computed(() => JSON.stringify([search.value, filterMode.value]));

const sourceItems = computed(() =>
  props.store.state.items.filter((item) => item.sourceId === props.source.id)
);

const unreadCount = computed(() => sourceItems.value.filter((item) => !item.read).length);
const starredCount = computed(() => sourceItems.value.filter((item) => item.starred).length);

const filteredItems = computed(() => {
  const query = search.value.trim().toLowerCase();
  return sourceItems.value
    .filter((item) => {
      if (filterMode.value === 'unread' && item.read) return false;
      if (filterMode.value === 'starred' && !item.starred) return false;
      return (
        !query || `${item.title} ${item.summary} ${item.author ?? ''}`.toLowerCase().includes(query)
      );
    })
    .sort((a, b) => b.publishedAt - a.publishedAt || b.fetchedAt - a.fetchedAt);
});

const kindText = computed(() => {
  if (props.source.kind === 'rss') return 'RSS / Atom / JSON Feed';
  if (props.source.kind === 'web-html') {
    return props.source.htmlConfig?.mode === 'selector'
      ? '网页抓取（CSS 选择器）'
      : '网页抓取（智能提取）';
  }
  return 'JSON 接口抓取';
});

const statusText = computed(() => {
  if (props.source.lastStatus === 'fetching') return '同步中…';
  if (props.source.lastStatus === 'ok') return '同步正常';
  if (props.source.lastStatus === 'error') return '同步异常';
  return '尚未同步';
});

const healthText = computed(() => {
  const duration = props.source.lastDurationMs;
  const parts: string[] = [];
  if (duration !== undefined)
    parts.push(
      `耗时 ${duration < 1000 ? `${Math.max(1, Math.round(duration))} ms` : `${(duration / 1000).toFixed(1)} s`}`
    );
  if (props.source.lastFetchedCount !== undefined)
    parts.push(
      `解析 ${props.source.lastFetchedCount} 条，新增 ${props.source.lastAddedCount ?? 0} 条`
    );
  if ((props.source.consecutiveFailures ?? 0) > 0)
    parts.push(`连续失败 ${props.source.consecutiveFailures ?? 0} 次`);
  return parts.join(' · ');
});

async function addDiscovered(feed: DiscoveredFeed) {
  const created = await props.store.addDiscoveredFeed(feed, props.source.category);
  props.onOpenSource(created.id);
}

function eventValue(event: Event): string {
  return String((event.target as { value?: unknown } | null)?.value ?? '');
}
</script>

<template>
  <section class="fa-page fa-page--feed">
    <header class="fa-page-head">
      <div class="fa-page-head__info">
        <div class="fa-source-heading">
          <span class="fa-dot" :style="{ backgroundColor: source.color }" />
          <h2>{{ source.name }}</h2>
        </div>
        <div class="fa-subtitle">
          <gt-badge class="fa-badge">{{ kindText }}</gt-badge>
          <span>{{ source.category }}</span>
          <gt-badge
            class="fa-badge"
            :class="'fa-badge--' + source.lastStatus"
            :title="source.lastError"
            :aria-label="source.lastError ? `${statusText}：${source.lastError}` : undefined"
          >
            {{ statusText }}
          </gt-badge>
          <gt-badge v-if="!source.enabled" class="fa-badge fa-badge--warn">已停用</gt-badge>
          <span v-if="source.lastFetchedAt"
            >同步于 {{ formatRelativeTime(source.lastFetchedAt) }}</span
          >
          <span v-if="healthText">{{ healthText }}</span>
        </div>
      </div>

      <div class="fa-actions">
        <gt-button
          class="fa-btn"
          variant="ghost"
          size="sm"
          data-action-key="source-edit"
          @click="onEditSource(source.id)"
        >
          <Icon name="edit" slot="prefix" />
          编辑
        </gt-button>
        <gt-button
          class="fa-btn"
          variant="secondary"
          size="sm"
          data-action-key="source-mark-read"
          :disabled="unreadCount === 0"
          @click="store.markAllRead(source.id)"
        >
          <Icon name="check" slot="prefix" />
          本源已读
        </gt-button>
        <gt-button
          class="fa-btn"
          variant="primary"
          size="sm"
          data-action-key="source-refresh"
          :disabled="source.lastStatus === 'fetching'"
          @click="store.refreshSource(source.id)"
        >
          <Icon name="refresh" slot="prefix" />
          <span>{{ source.lastStatus === 'fetching' ? '同步中…' : '刷新此源' }}</span>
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
          data-action-key="source-search"
          placeholder="搜索当前信息源"
          aria-label="在当前信息源内搜索"
          @input="search = eventValue($event)"
        >
          <Icon name="search" slot="prefix" />
        </gt-input>
      </div>

      <div v-if="source.discoveredFeeds?.length" class="fa-discover-bar">
        <span>发现订阅源</span>
        <gt-button
          v-for="feed in source.discoveredFeeds.slice(0, 2)"
          :key="feed.url"
          class="fa-btn"
          size="sm"
          :data-action-key="'discover-' + feed.url"
          @click="addDiscovered(feed)"
        >
          <Icon name="rss" slot="prefix" />
          <span>添加 {{ feed.title }}</span>
        </gt-button>
      </div>

      <gt-tabs
        :value="filterMode"
        class="fa-segmented"
        variant="segmented"
        size="sm"
        data-action-key="source-filter"
        aria-label="本源筛选"
        @change="filterMode = eventValue($event) as FilterMode"
      >
        <option value="all">全部 {{ sourceItems.length }}</option>
        <option value="unread">未读 {{ unreadCount }}</option>
        <option value="starred">收藏 {{ starredCount }}</option>
      </gt-tabs>
    </div>

    <FeedBrowser
      :store="store"
      :items="filteredItems"
      :initial-article-id="initialArticleId"
      :filter-key="filterKey"
      scope="source"
      :empty-title="sourceItems.length ? '没有匹配的文章' : '该信息源暂无缓存内容'"
      :empty-description="
        sourceItems.length ? '试试其他关键词或筛选条件。' : '刷新此源，或前往设置测试抓取规则。'
      "
    >
      <template v-if="!sourceItems.length" #emptyActions>
        <gt-button
          class="fa-btn"
          variant="primary"
          data-action-key="source-empty-refresh"
          :disabled="source.lastStatus === 'fetching'"
          @click="store.refreshSource(source.id)"
        >
          <Icon name="refresh" slot="prefix" />
          立即抓取
        </gt-button>
        <gt-button
          class="fa-btn"
          variant="secondary"
          data-action-key="source-empty-edit"
          @click="onEditSource(source.id)"
        >
          <Icon name="edit" slot="prefix" />
          编辑抓取规则
        </gt-button>
      </template>
    </FeedBrowser>
  </section>
</template>
