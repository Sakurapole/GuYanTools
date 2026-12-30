<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatRelativeTime } from '../parsers/text';
import type { AggregatorStore } from '../store';
import type { FeedItem, SourceKind } from '../types';
import ArticleDetail from './ArticleDetail.vue';
import Icon from './Icon.vue';

const props = defineProps<{
  store: AggregatorStore;
  items: FeedItem[];
  initialArticleId?: string;
  scope: 'home' | 'source';
  filterKey: string;
  emptyTitle: string;
  emptyDescription: string;
  onOpenSource?: (sourceId: string) => void;
}>();

const kindLabels: Record<SourceKind, string> = {
  rss: 'RSS',
  'web-html': '网页',
  'web-json': 'JSON',
};
const page = ref(1);
const selectedId = ref('');
const reading = ref(false);
const pageSize = computed(() => props.store.state.preferences.pageSize);
const pageCount = computed(() => Math.max(1, Math.ceil(props.items.length / pageSize.value)));
const pageItems = computed(() => {
  const start = (page.value - 1) * pageSize.value;
  return props.items.slice(start, start + pageSize.value);
});
const selectedItem = computed(() => {
  // 在未读或收藏筛选下，更新条目状态后也可以继续阅读当前文章。
  const selected =
    selectedId.value && props.store.state.items.find((item) => item.id === selectedId.value);
  return selected || pageItems.value[0] || null;
});
const selectedIndex = computed(() =>
  selectedItem.value ? props.items.findIndex((item) => item.id === selectedItem.value?.id) : -1
);
const listCollapsed = computed(
  () => Boolean(selectedItem.value) && props.store.state.layout.listCollapsed
);
const listToggleLabel = computed(() => (listCollapsed.value ? '展开文章列表' : '收起文章列表'));

function showList() {
  reading.value = false;
  if (listCollapsed.value) void props.store.setPanelCollapsed('listCollapsed', false);
}

function goToPage(nextPage: number) {
  page.value = nextPage;
  selectedId.value = '';
  reading.value = false;
}

watch([() => props.filterKey, pageSize], () => goToPage(1));
watch(pageCount, (max) => {
  if (page.value > max) page.value = max;
});

function selectItem(item: FeedItem) {
  selectedId.value = item.id;
  reading.value = true;
  if (!item.read && props.store.state.preferences.markReadOnOpen)
    void props.store.markItemRead(item.id);
}

function selectRelative(offset: number) {
  const next = selectedIndex.value + offset;
  if (next < 0 || next >= props.items.length) return;
  selectItem(props.items[next]);
}

watch(
  () => props.initialArticleId,
  (id) => {
    const index = props.items.findIndex((item) => item.id === id);
    if (index < 0) return;
    goToPage(Math.floor(index / pageSize.value) + 1);
    selectItem(props.items[index]);
  },
  { immediate: true }
);

function handleKeydown(event: KeyboardEvent) {
  if (!selectedItem.value || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement | null;
  if (target?.matches('input, textarea, select')) return;
  if (event.key === 'j') {
    event.preventDefault();
    selectRelative(1);
  } else if (event.key === 'k') {
    event.preventDefault();
    selectRelative(-1);
  } else if (event.key === 'm') {
    event.preventDefault();
    void props.store.markItemRead(selectedItem.value.id, !selectedItem.value.read);
  } else if (event.key === 's') {
    event.preventDefault();
    void props.store.toggleItemStar(selectedItem.value.id);
  }
}
</script>

<template>
  <div
    class="fa-split"
    tabindex="0"
    @keydown="handleKeydown"
    :class="{ 'fa-split--empty': !selectedItem && !reading }"
    :data-reading="reading || listCollapsed"
    :data-list-collapsed="listCollapsed ? 'true' : 'false'"
  >
    <gt-icon-button
      v-if="selectedItem"
      class="fa-list-toggle"
      variant="ghost"
      size="sm"
      data-action-key="toggle-article-list"
      :aria-label="listToggleLabel"
      :aria-expanded="!listCollapsed"
      :title="listToggleLabel"
      @click="store.setPanelCollapsed('listCollapsed', !listCollapsed)"
    >
      <Icon :name="listCollapsed ? 'chevron-right' : 'chevron-left'" />
    </gt-icon-button>

    <section class="fa-list-pane" aria-label="文章列表">
      <header class="fa-list-head">
        <h3>文章列表</h3>
        <span class="fa-list-count">{{ items.length }} 篇</span>
      </header>

      <gt-scrollbar
        :key="page"
        class="fa-list-scroll"
        :class="{ 'fa-list-scroll--collapsed': listCollapsed }"
        :aria-hidden="listCollapsed ? 'true' : undefined"
        x="false"
        size="6"
        smooth-wheel="true"
      >
        <gt-card v-if="!pageItems.length" class="fa-empty">
          <div class="fa-empty__content">
            <span class="fa-empty__icon"><Icon name="inbox" /></span>
            <h3>{{ emptyTitle }}</h3>
            <p>{{ emptyDescription }}</p>
            <div v-if="$slots.emptyActions" class="fa-actions">
              <slot name="emptyActions" />
            </div>
          </div>
        </gt-card>

        <ul v-else class="fa-item-list">
          <li v-for="item in pageItems" :key="item.id" class="fa-item">
            <gt-button
              class="fa-item__main"
              variant="ghost"
              :aria-current="selectedItem?.id === item.id ? 'true' : undefined"
              :data-action-key="(scope === 'source' ? 'source-item-' : 'item-') + item.id"
              @click="selectItem(item)"
            >
              <span class="fa-item__content">
                <span class="fa-item__top">
                  <span
                    v-if="scope === 'home'"
                    class="fa-dot"
                    :style="{ backgroundColor: item.sourceColor }"
                  />
                  <span class="fa-item__source">{{
                    scope === 'home' ? item.sourceName : item.author
                  }}</span>
                  <gt-badge v-if="scope === 'home'" class="fa-badge">
                    {{ kindLabels[item.sourceKind] }}
                  </gt-badge>
                  <span class="fa-item__time">{{ formatRelativeTime(item.publishedAt) }}</span>
                </span>
                <span class="fa-item__heading">
                  <span v-if="!item.read" class="fa-unread-dot" aria-label="未读" />
                  <strong class="fa-item__title">{{ item.title }}</strong>
                </span>
                <span v-if="item.important || item.tags.length" class="fa-item__tags">
                  <gt-badge v-if="item.important" class="fa-badge fa-badge--warn">重点</gt-badge>
                  <gt-badge v-for="tag in item.tags.slice(0, 2)" :key="tag" class="fa-badge">
                    {{ tag }}
                  </gt-badge>
                </span>
                <span
                  v-if="store.state.preferences.showExcerpt && item.summary"
                  class="fa-item__excerpt"
                >
                  {{ item.summary }}
                </span>
              </span>
            </gt-button>
            <gt-icon-button
              class="fa-icon-btn fa-item__star"
              variant="ghost"
              size="sm"
              :active="item.starred"
              :data-action-key="(scope === 'source' ? 'source-star-' : 'star-') + item.id"
              :aria-label="item.starred ? '取消收藏' : '收藏条目'"
              :title="item.starred ? '取消收藏' : '收藏条目'"
              :aria-pressed="item.starred"
              @click="store.toggleItemStar(item.id)"
            >
              <Icon name="star" :filled="item.starred" />
            </gt-icon-button>
          </li>
        </ul>
      </gt-scrollbar>

      <nav
        v-if="pageCount > 1"
        class="fa-pager"
        :class="{ 'fa-pager--collapsed': listCollapsed }"
        :aria-hidden="listCollapsed ? 'true' : undefined"
        aria-label="文章分页"
      >
        <gt-button
          class="fa-btn"
          size="sm"
          :data-action-key="`${scope}-prev-page`"
          :disabled="page <= 1"
          @click="goToPage(page - 1)"
        >
          上一页
        </gt-button>
        <span aria-live="polite">{{ page }} / {{ pageCount }}</span>
        <gt-button
          class="fa-btn"
          size="sm"
          :data-action-key="`${scope}-next-page`"
          :disabled="page >= pageCount"
          @click="goToPage(page + 1)"
        >
          下一页
        </gt-button>
      </nav>
    </section>

    <ArticleDetail
      v-if="selectedItem || reading"
      :key="selectedItem?.id"
      :item="selectedItem"
      :on-toggle-read="(item) => store.markItemRead(item.id, !item.read)"
      :on-toggle-star="(item) => store.toggleItemStar(item.id)"
      :on-toggle-important="(item) => store.setItemImportant(item.id, !item.important)"
      :on-open-external="store.openExternalUrl"
      :on-open-source="onOpenSource"
      :on-previous="() => selectRelative(-1)"
      :on-next="() => selectRelative(1)"
      :has-previous="selectedIndex > 0"
      :has-next="selectedIndex >= 0 && selectedIndex < props.items.length - 1"
      :on-back="showList"
    />
  </div>
</template>
