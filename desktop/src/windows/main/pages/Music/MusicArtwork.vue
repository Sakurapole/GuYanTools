<script lang="ts" setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import {
  DEFAULT_CARD_ARTWORK_SIZE,
  isArtworkFailed,
  isArtworkReady,
  optimizeArtworkUrl,
  rememberLoadedArtwork,
} from './artworkPreload';
import { resolveMusicFallbackArtwork } from './musicArtworkFallback';

const props = withDefaults(
  defineProps<{ url?: string; seed: string; size?: number; eager?: boolean }>(),
  {
    url: undefined,
    size: DEFAULT_CARD_ARTWORK_SIZE,
    eager: false,
  }
);
const fallback = computed(() => resolveMusicFallbackArtwork(props.seed));

const imgRef = ref<HTMLImageElement>();
const activeSrc = computed(() => {
  if (!props.url || isArtworkFailed(props.url, props.size)) {
    return fallback.value;
  }
  return optimizeArtworkUrl(props.url, props.size) || fallback.value;
});
const loaded = ref(isArtworkReady(props.url, props.size));

function syncCompleteState() {
  if (imgRef.value?.complete && imgRef.value.naturalWidth > 0) {
    loaded.value = true;
    rememberLoadedArtwork(activeSrc.value);
  }
}

watch(activeSrc, (next) => {
  if (next === fallback.value || isArtworkReady(props.url, props.size)) {
    loaded.value = true;
    return;
  }
  loaded.value = false;
  void nextTick(syncCompleteState);
});

onMounted(syncCompleteState);

function handleLoad() {
  loaded.value = true;
  rememberLoadedArtwork(activeSrc.value);
}

function useFallback(event: Event) {
  const image = event.currentTarget as HTMLImageElement;
  if (image.getAttribute('src') !== fallback.value) {
    image.src = fallback.value;
    return;
  }
  loaded.value = true;
}
</script>

<template>
  <span class="artwork" :class="{ 'artwork--loaded': loaded }">
    <span v-if="!loaded" class="artwork-placeholder" aria-hidden="true" />
    <img
      ref="imgRef"
      class="artwork-img"
      :src="activeSrc"
      alt=""
      referrerpolicy="no-referrer"
      :loading="eager ? 'eager' : 'lazy'"
      :decoding="loaded ? 'sync' : 'async'"
      draggable="false"
      @load="handleLoad"
      @error="useFallback"
    />
  </span>
</template>

<style scoped>
.artwork {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.artwork-placeholder {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    115deg,
    color-mix(in srgb, var(--theme-surface) 38%, transparent) 20%,
    color-mix(in srgb, var(--theme-surface) 62%, transparent) 50%,
    color-mix(in srgb, var(--theme-surface) 38%, transparent) 80%
  );
  background-size: 220% 100%;
  animation: artwork-shimmer 1.6s ease-in-out infinite;
  transition: opacity 260ms ease;
}

.artwork-img {
  position: relative;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  opacity: 0;
  transition: opacity 280ms ease;
}

.artwork--loaded .artwork-img {
  opacity: 1;
}

@keyframes artwork-shimmer {
  0% {
    background-position: 100% 0;
  }
  100% {
    background-position: -100% 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .artwork-placeholder,
  .artwork-img {
    animation: none;
    transition: none;
  }
}
</style>
