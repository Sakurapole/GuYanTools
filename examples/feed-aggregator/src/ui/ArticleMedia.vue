<script setup lang="ts">
import type { FeedMedia } from '../types';
import Icon from './Icon.vue';

defineProps<{
  imageUrl?: string;
  media?: FeedMedia[];
  onOpenExternal: (url: string) => Promise<{ ok: boolean; message?: string }>;
}>();
</script>

<template>
  <div v-if="imageUrl || media?.length" class="fa-article-media">
    <gt-button
      v-if="imageUrl"
      class="fa-btn"
      variant="secondary"
      size="sm"
      data-action-key="article-open-image"
      @click="onOpenExternal(imageUrl)"
    >
      <Icon name="external" slot="prefix" />
      打开文章图片
    </gt-button>
    <gt-button
      v-for="entry in (media ?? []).filter((item) => item.url !== imageUrl)"
      :key="entry.url"
      class="fa-btn"
      variant="ghost"
      size="sm"
      data-action-key="article-open-media"
      @click="onOpenExternal(entry.url)"
    >
      <Icon name="external" slot="prefix" />
      {{ entry.title || entry.type || '打开附件' }}
    </gt-button>
  </div>
</template>
