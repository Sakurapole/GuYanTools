<script setup lang="ts">
import { computed, ref } from 'vue';
import type { FeedItem, SourceKind } from '../types';
import { formatDateTime } from '../parsers/text';
import ArticleMarkdown from './ArticleMarkdown';
import ArticleMedia from './ArticleMedia.vue';
import Icon from './Icon.vue';

const props = defineProps<{
  item: FeedItem | null;
  onToggleRead: (item: FeedItem) => void;
  onToggleStar: (item: FeedItem) => void;
  onToggleImportant?: (item: FeedItem) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  hasPrevious?: boolean;
  hasNext?: boolean;
  onOpenExternal: (url: string) => Promise<{ ok: boolean; message?: string }>;
  onOpenSource?: (sourceId: string) => void;
  onBack: () => void;
}>();

const externalHint = ref('');

const kindLabel = computed(() => {
  const map: Record<SourceKind, string> = {
    rss: 'RSS 订阅',
    'web-html': '网页抓取',
    'web-json': 'JSON 抓取',
  };
  return props.item ? map[props.item.sourceKind] : '';
});

async function handleOpenExternal(url: string) {
  if (!url) return { ok: false, message: '当前条目没有原文链接' };
  externalHint.value = '';
  const result = await props.onOpenExternal(url);
  if (!result.ok && result.message) {
    externalHint.value = result.message;
  }
  return result;
}
</script>

<template>
  <gt-scrollbar class="fa-reader" x="false" size="6" smooth-wheel="true" aria-label="文章正文">
    <div class="fa-reader__content">
      <div class="fa-reader__back">
        <gt-button
          class="fa-btn"
          size="sm"
          variant="ghost"
          data-action-key="detail-back"
          @click="onBack"
        >
          <Icon name="arrow-left" slot="prefix" />
          返回列表
        </gt-button>
      </div>

      <article v-if="item" class="fa-reader__article">
        <header class="fa-reader__header">
          <div class="fa-reader__source-row">
            <span class="fa-dot" :style="{ backgroundColor: item.sourceColor }" />
            <gt-button
              v-if="onOpenSource"
              class="fa-reader__source-name fa-link-btn"
              variant="ghost"
              data-action-key="detail-open-source"
              @click="onOpenSource(item.sourceId)"
            >
              {{ item.sourceName }}
            </gt-button>
            <strong v-else class="fa-reader__source-name">{{ item.sourceName }}</strong>
            <gt-badge class="fa-badge">{{ kindLabel }}</gt-badge>
          </div>

          <h2 class="fa-reader__title">{{ item.title }}</h2>

          <div class="fa-reader__meta">
            <time>{{ formatDateTime(item.publishedAt) }}</time>
            <span v-if="item.author">{{ item.author }}</span>
            <span v-if="item.categories.length">{{ item.categories.join(' / ') }}</span>
          </div>
          <div v-if="item.important || item.tags.length" class="fa-reader__tags">
            <gt-badge v-if="item.important" class="fa-badge fa-badge--warn">重点</gt-badge>
            <gt-badge v-for="tag in item.tags" :key="tag" class="fa-badge">{{ tag }}</gt-badge>
          </div>

          <div class="fa-actions">
            <gt-button
              class="fa-btn"
              variant="primary"
              data-action-key="detail-open-external"
              :disabled="!item.url"
              @click="handleOpenExternal(item.url)"
            >
              <Icon name="external" slot="prefix" />
              打开原文
            </gt-button>

            <gt-button
              class="fa-btn"
              variant="secondary"
              data-action-key="detail-toggle-read"
              @click="onToggleRead(item)"
            >
              <Icon name="check" slot="prefix" />
              <span>{{ item.read ? '标为未读' : '标为已读' }}</span>
            </gt-button>

            <gt-button
              class="fa-btn"
              variant="ghost"
              data-action-key="detail-toggle-star"
              :aria-pressed="item.starred"
              @click="onToggleStar(item)"
            >
              <Icon name="star" :filled="item.starred" slot="prefix" />
              <span>{{ item.starred ? '已收藏' : '收藏' }}</span>
            </gt-button>

            <gt-button
              v-if="onToggleImportant"
              class="fa-btn"
              variant="ghost"
              data-action-key="detail-toggle-important"
              :aria-pressed="item.important"
              @click="onToggleImportant(item)"
            >
              <span>{{ item.important ? '取消重点' : '标为重点' }}</span>
            </gt-button>
          </div>

          <div v-if="onPrevious || onNext" class="fa-reader__navigation">
            <gt-button
              v-if="onPrevious"
              class="fa-btn"
              size="sm"
              variant="ghost"
              data-action-key="detail-previous"
              :disabled="!hasPrevious"
              @click="onPrevious"
            >
              上一篇
            </gt-button>
            <gt-button
              v-if="onNext"
              class="fa-btn"
              size="sm"
              variant="ghost"
              data-action-key="detail-next"
              :disabled="!hasNext"
              @click="onNext"
            >
              下一篇
            </gt-button>
          </div>

          <p v-if="externalHint" class="fa-notice fa-notice--warn" role="status">
            {{ externalHint }}
          </p>
        </header>

        <ArticleMarkdown
          :content="
            item.content ||
            item.summary ||
            (item.url ? '正文可在原文页面查看。' : '这篇文章只有标题。')
          "
          :base-url="item.url"
          :plain-text="item.contentFormat === 'text'"
          :on-open-link="handleOpenExternal"
        />

        <ArticleMedia
          :image-url="item.imageUrl"
          :media="item.media"
          :on-open-external="handleOpenExternal"
        />

        <footer v-if="item.url" class="fa-reader__footer">
          <span class="fa-reader__url-label">原文地址</span>
          <span class="fa-reader__url-value">{{ item.url }}</span>
        </footer>
      </article>
      <p v-else class="fa-muted">这篇文章已从缓存中移除。</p>
    </div>
  </gt-scrollbar>
</template>
