<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { useElementSize } from '@vueuse/core';
import type { MusicSong } from '@/contracts/music';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import MusicArtwork from './MusicArtwork.vue';
import { formatTime } from './useMusicPlayback';

const props = withDefaults(
  defineProps<{
    items: MusicSong[];
    currentRef?: string;
    currentIndex?: number;
    label: string;
    rowHeight?: number;
  }>(),
  { rowHeight: 50 }
);
const emit = defineEmits<{ play: [index: number] }>();

const overscan = 5;
const scrollbar = ref<InstanceType<typeof UiScrollbar>>();
const { height } = useElementSize(scrollbar);
const scrollTop = ref(0);
const firstVisible = computed(() =>
  Math.min(
    Math.floor(scrollTop.value / props.rowHeight),
    Math.max(0, props.items.length - Math.ceil(height.value / props.rowHeight))
  )
);
const start = computed(() => Math.max(0, firstVisible.value - overscan));
const rows = computed(() => {
  const end = firstVisible.value + Math.ceil(height.value / props.rowHeight) + overscan + 1;
  return props.items.slice(start.value, end);
});

function onScroll(event: Event) {
  // gt-scroll forwards the original viewport event even on first hydration.
  const target = (event as CustomEvent<Event>).detail?.target;
  if (target instanceof HTMLElement) scrollTop.value = target.scrollTop;
}

function revealCurrent(center = false) {
  const index = props.currentIndex;
  const { rowHeight } = props;
  if (index === undefined || !props.items[index] || !height.value) return;
  const top = index * rowHeight;
  if (center || top < scrollTop.value || top + rowHeight > scrollTop.value + height.value) {
    const offset = Math.max(0, top - Math.floor((height.value - rowHeight) / 2));
    void scrollbar.value?.scrollTo({ top: offset });
  }
}

defineExpose({ locateCurrent: () => revealCurrent(true) });

// Wait for a measured viewport so the web component has finished mounting.
watch(
  [() => props.currentIndex, () => height.value > 0, () => props.rowHeight],
  () => revealCurrent(),
  {
    flush: 'post',
  }
);

// Keep a visible current row in view as the home controls slide in, without
// pulling the list back when the user is browsing a different part of the queue.
watch(height, (next, previous) => {
  if (props.currentIndex === undefined || !next || next >= previous) return;
  const bottom = (props.currentIndex + 1) * props.rowHeight - scrollTop.value;
  if (bottom > next && bottom <= previous + 1) revealCurrent();
});
</script>

<template>
  <UiScrollbar
    ref="scrollbar"
    class="music-track-list"
    :x="false"
    :y="true"
    :size="5"
    track-color="transparent"
    thumb-color="var(--music-scroll-thumb, var(--ui-text-muted))"
    thumb-hover-color="var(--music-scroll-thumb-hover, var(--ui-text-secondary))"
    @scroll="onScroll"
  >
    <div
      role="list"
      :aria-label="label"
      :style="{
        height: items.length * rowHeight + 'px',
        paddingTop: start * rowHeight + 'px',
        boxSizing: 'border-box',
      }"
    >
      <div
        v-for="(item, offset) in rows"
        :key="item.ref + ':' + (start + offset)"
        class="pillar-track-row"
        :class="{
          'pillar-track-row--active':
            currentIndex === undefined ? currentRef === item.ref : currentIndex === start + offset,
        }"
        :style="{ height: rowHeight + 'px' }"
        role="listitem"
        :aria-posinset="start + offset + 1"
        :aria-setsize="items.length"
      >
        <button
          type="button"
          class="track-play"
          :title="item.availability === 'unavailable' ? item.title + ' · 暂不可播放' : item.title"
          :disabled="item.availability === 'unavailable'"
          :aria-current="currentIndex === start + offset ? 'true' : undefined"
          @click="emit('play', start + offset)"
        >
          <span class="track-thumb">
            <MusicArtwork
              :seed="item.ref"
              :url="item.coverUrl || item.album?.coverUrl"
              :size="96"
            />
          </span>
          <span class="track-meta">
            <strong>{{ item.title }}</strong>
            <small v-if="item.availability === 'unavailable'">暂不可播放</small>
            <small v-else>{{
              item.artists.map((artist) => artist.name).join(' / ') ||
              item.album?.name ||
              '本地音乐'
            }}</small>
          </span>
          <span v-if="item.durationMs" class="track-time">{{
            formatTime(item.durationMs / 1000)
          }}</span>
        </button>
        <slot name="actions" :item="item" :index="start + offset" />
      </div>
    </div>
    <slot />
  </UiScrollbar>
</template>

<style scoped lang="scss">
.music-track-list {
  flex: 1 1 0;
  min-height: 0;
  overscroll-behavior: contain;
}
.music-track-list::part(viewport) {
  overflow-anchor: none;
  overscroll-behavior: contain;
}
.music-track-list::part(rail-y) {
  right: 1px;
}
.pillar-track-row,
.track-play {
  display: flex;
  align-items: center;
  box-sizing: border-box;
}
.pillar-track-row {
  padding: 0 6px;
  border-radius: 6px;
  transition:
    background-color 140ms ease,
    box-shadow 140ms ease,
    color 140ms ease;
}
.pillar-track-row:hover,
.pillar-track-row:focus-within {
  background: var(--music-hover-bg, color-mix(in srgb, currentColor 7%, transparent));
}
.pillar-track-row--active {
  background: var(--music-active-bg, color-mix(in srgb, var(--primary-color) 16%, transparent));
  color: var(--music-accent-ink, var(--primary-color));
  box-shadow: inset 0 0 0 1px var(--music-border-accent-soft, transparent);
}
.track-play {
  flex: 1;
  height: 100%;
  min-width: 0;
  gap: 9px;
  padding: 0 4px 0 0;
  background: transparent;
  color: inherit;
  border: 0;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.track-play:disabled {
  opacity: 0.62;
  cursor: not-allowed;
}
.track-thumb {
  flex: 0 0 var(--music-track-thumb-size, 36px);
  height: var(--music-track-thumb-size, 36px);
  border-radius: 6px;
  border: 1px solid var(--music-border, transparent);
  box-sizing: border-box;
  overflow: hidden;
}
.track-meta {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}
.track-meta strong,
.track-meta small {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.track-meta strong {
  font-size: 12.5px;
}
.track-meta small,
.track-time {
  font-size: 11px;
  color: var(--music-ink-muted, var(--ui-text-secondary));
}
.track-time {
  font-variant-numeric: tabular-nums;
}
</style>
