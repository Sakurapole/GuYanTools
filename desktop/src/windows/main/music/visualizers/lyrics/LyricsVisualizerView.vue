<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { MusicLyricLine, MusicSong } from '@/contracts/music';
import type {
  MusicVisualizerContext,
  MusicVisualizerThemeSnapshot,
} from '@/contracts/music_visualizer';
import MusicArtwork from '../../../pages/Music/MusicArtwork.vue';
import { optimizeArtworkUrl } from '../../../pages/Music/artworkPreload';
import { colorWithAlpha } from '../folia/utils/colorMix';
import {
  buildFoliaDualTheme,
  detectHostDaylight,
  extractFoliaCoverPalette,
  peekCachedFoliaCoverPalette,
} from '../folia_bridge/folia_theme';
import {
  computeLineHighlightProgress,
  computeLyricItemPose,
  computeWordFillProgress,
  normalizeLyricsSettings,
  type LyricsVisualizerSettings,
} from './geometry';

const BROWSE_IDLE_RESET_MS = 2500;
const VISIBLE_RANGE = 7;
const SPRING_STIFFNESS = 110;
const SPRING_DAMPING = 20;

const props = defineProps<{ context: MusicVisualizerContext }>();

const rootRef = ref<HTMLElement>();
const song = shallowRef<MusicSong | null>(props.context.song);
const lines = shallowRef<readonly MusicLyricLine[]>(props.context.lines);
const duration = ref(props.context.getDuration());
const settings = ref<LyricsVisualizerSettings>(
  normalizeLyricsSettings(props.context.getSettings())
);
const currentTime = ref(props.context.lyricTime.get());
const activeIndex = ref(resolveEffectiveLineIndex());
const displayAnchor = ref(Math.max(0, activeIndex.value));
const browseOffset = ref(0);
const isBrowsing = ref(false);
const hoveredIndex = ref<number | null>(null);
const columnHeight = ref(680);
const hostTheme = shallowRef<MusicVisualizerThemeSnapshot | null>(
  props.context.getTheme?.() ?? null
);
const isDaylight = ref(detectHostDaylight());
const fallbackCoverColors = shallowRef<readonly string[]>([]);
const fallbackRepColors = shallowRef<readonly string[]>([]);
let themeExtractSeq = 0;
let hostThemeObserver: MutationObserver | undefined;

const effectiveTheme = computed(() => {
  if (hostTheme.value) {
    return hostTheme.value;
  }
  const seed = song.value?.ref ?? 'guyantools-lyrics';
  const pair = buildFoliaDualTheme(seed, fallbackCoverColors.value);
  const modeTheme = isDaylight.value ? pair.light : pair.dark;
  return {
    name: modeTheme.name,
    description: modeTheme.description,
    backgroundColor: modeTheme.backgroundColor,
    primaryColor: modeTheme.primaryColor,
    accentColor: modeTheme.accentColor,
    secondaryColor: modeTheme.secondaryColor,
    coverColors: fallbackCoverColors.value,
    representativeColors: fallbackRepColors.value,
    isDaylight: isDaylight.value,
    variant: 0,
  };
});

const lyricsStageStyle = computed<Record<string, string>>(() => {
  const theme = effectiveTheme.value;
  const daylight = theme.isDaylight;
  const ambientA = theme.representativeColors[0] || theme.coverColors[0] || theme.accentColor;
  const ambientB = theme.representativeColors[1] || theme.coverColors[1] || theme.secondaryColor;
  return {
    '--lyrics-bg': theme.backgroundColor,
    '--lyrics-ink': theme.primaryColor,
    '--lyrics-muted': theme.secondaryColor,
    '--lyrics-accent': theme.accentColor,
    '--lyrics-active-base': colorWithAlpha(theme.primaryColor, daylight ? 0.42 : 0.52),
    '--lyrics-active-sweep': colorWithAlpha(theme.primaryColor, daylight ? 0.68 : 0.78),
    '--lyrics-glow': colorWithAlpha(theme.accentColor, daylight ? 0.24 : 0.38),
    '--lyrics-ambient-a': colorWithAlpha(ambientA, daylight ? 0.28 : 0.34),
    '--lyrics-ambient-b': colorWithAlpha(ambientB, daylight ? 0.22 : 0.32),
    '--lyrics-scrim-inner': colorWithAlpha(theme.backgroundColor, daylight ? 0.56 : 0.32),
    '--lyrics-scrim-outer': colorWithAlpha(theme.backgroundColor, daylight ? 0.82 : 0.68),
    '--lyrics-cover-border': colorWithAlpha(theme.primaryColor, daylight ? 0.14 : 0.12),
    '--lyrics-cover-bg': colorWithAlpha(theme.backgroundColor, daylight ? 0.64 : 0.72),
  };
});

watch(
  [() => song.value?.coverUrl, () => Boolean(hostTheme.value)],
  ([url, hasHostTheme]) => {
    const seq = ++themeExtractSeq;
    if (hasHostTheme || !url) {
      fallbackCoverColors.value = [];
      fallbackRepColors.value = [];
      return;
    }
    const cached = peekCachedFoliaCoverPalette(url);
    if (cached) {
      fallbackCoverColors.value = cached.themeColors;
      fallbackRepColors.value = cached.representativeColors;
      return;
    }
    void extractFoliaCoverPalette(url, 5).then((palette) => {
      if (seq !== themeExtractSeq) return;
      fallbackCoverColors.value = palette.themeColors;
      fallbackRepColors.value = palette.representativeColors;
    });
  },
  { immediate: true }
);

// Keep previous and active cover layers so track switches crossfade smoothly.
const coverLayers = ref<Array<{ key: string; url: string }>>([]);
let coverLayerSeq = 0;
let coverCleanupTimer: ReturnType<typeof setTimeout> | undefined;

let anchorVelocity = 0;
let wheelResetTimer: ReturnType<typeof setTimeout> | undefined;
let rafId: number | null = null;
let lastFrameMs = 0;
let resizeObserver: ResizeObserver | undefined;
let unsubChange: (() => void) | undefined;
let unsubTime: (() => void) | undefined;

function resolveEffectiveLineIndex(): number {
  if (props.context.staticMode && props.context.staticLineIndex !== null) {
    return props.context.staticLineIndex;
  }
  return props.context.getLineIndex();
}

const artistText = computed(() => {
  const current = song.value;
  if (!current) return '';
  return current.artists.map((artist) => artist.name).join(' / ') || '本地音乐';
});

const albumText = computed(() => song.value?.album?.name ?? '');

const hasTranslations = computed(
  () => settings.value.showTranslation && lines.value.some((line) => Boolean(line.translation))
);

const lyricInsetLeft = computed(() => {
  if (settings.value.lyricLayout !== 'arc') return 'clamp(12px, 2.5vw, 36px)';
  // Reserve horizontal breathing room so high-curvature lines never clip at the left edge.
  const extraPx = Math.round(Math.max(0, settings.value.arcCurvature - 1.5) * 14);
  return `clamp(${28 + extraPx}px, ${4.2}vw, ${56 + extraPx}px)`;
});

const lineSpacing = computed(() => {
  const base = hasTranslations.value ? 74 : 58;
  const scale = Math.min(1.16, Math.max(0.84, columnHeight.value / 720));
  return Math.round(base * scale);
});

const targetAnchor = computed(() => {
  if (!lines.value.length) return 0;
  const baseIndex = activeIndex.value >= 0 ? activeIndex.value : 0;
  return Math.min(lines.value.length - 1, Math.max(0, baseIndex + browseOffset.value));
});

const visibleItems = computed(() => {
  const list = lines.value;
  if (!list.length) return [];
  const center = displayAnchor.value;
  const minIndex = Math.max(0, Math.floor(center) - VISIBLE_RANGE);
  const maxIndex = Math.min(list.length - 1, Math.ceil(center) + VISIBLE_RANGE);
  const items = [];
  for (let index = minIndex; index <= maxIndex; index += 1) {
    const line = list[index];
    const nextStart = index + 1 < list.length ? list[index + 1].startTime : null;
    const offset = index - center;
    const pose = computeLyricItemPose({
      offset,
      layout: settings.value.lyricLayout,
      curvatureDeg: settings.value.arcCurvature,
      lineSpacing: lineSpacing.value,
      isBrowsing: isBrowsing.value,
    });
    const isActive = index === activeIndex.value;
    const isHovered = hoveredIndex.value === index;
    const lineProgress = isActive
      ? computeLineHighlightProgress(line, nextStart, duration.value, currentTime.value)
      : index < activeIndex.value
        ? 1
        : 0;
    const words = line.words?.length
      ? line.words.map((word) => ({
          text: word.text,
          fill: isActive ? computeWordFillProgress(word, currentTime.value) : lineProgress,
        }))
      : null;

    items.push({
      key: `${index}-${line.startTime}-${line.fullText.slice(0, 12)}`,
      index,
      line,
      isActive,
      isHovered,
      lineProgress,
      words,
      pose,
      style: {
        transform: `translate3d(${pose.x.toFixed(2)}px, ${pose.y.toFixed(2)}px, 0) rotate(${pose.rotateDeg.toFixed(2)}deg) scale(${pose.scale.toFixed(3)})`,
        opacity: isHovered ? Math.max(0.88, pose.opacity) : pose.opacity,
        filter:
          isHovered || isActive || pose.blurPx <= 0.05
            ? 'none'
            : `blur(${pose.blurPx.toFixed(2)}px)`,
        zIndex: isActive ? 3 : isHovered ? 2 : 1,
      },
    });
  }
  return items;
});

function syncBackdrop(url: string | undefined) {
  const optimized = optimizeArtworkUrl(url, 600);
  const current = coverLayers.value[coverLayers.value.length - 1];
  if (!optimized) {
    clearTimeout(coverCleanupTimer);
    coverLayers.value = [];
    return;
  }
  if (current?.url === optimized) return;
  coverLayerSeq += 1;
  const next = { key: `cover-${coverLayerSeq}`, url: optimized };
  coverLayers.value = current ? [current, next] : [next];
  clearTimeout(coverCleanupTimer);
  coverCleanupTimer = setTimeout(() => {
    if (coverLayers.value.length > 1) {
      coverLayers.value = coverLayers.value.slice(-1);
    }
  }, 800);
}

watch(() => song.value?.coverUrl, syncBackdrop, { immediate: true });

function syncSnapshot() {
  const songChanged = song.value?.ref !== props.context.song?.ref;
  const previousCount = lines.value.length;
  song.value = props.context.song;
  lines.value = props.context.lines;
  duration.value = props.context.getDuration();
  settings.value = normalizeLyricsSettings(props.context.getSettings());
  hostTheme.value = props.context.getTheme?.() ?? null;
  currentTime.value = props.context.lyricTime.get();
  activeIndex.value = resolveEffectiveLineIndex();
  if (songChanged) {
    clearTimeout(wheelResetTimer);
    browseOffset.value = 0;
    isBrowsing.value = false;
    hoveredIndex.value = null;
  }
  if (songChanged || (previousCount === 0 && lines.value.length > 0)) {
    displayAnchor.value = targetAnchor.value;
    anchorVelocity = 0;
  }
  if (props.context.staticMode) {
    displayAnchor.value = targetAnchor.value;
    anchorVelocity = 0;
    return;
  }
  ensureLoop();
}

function scheduleBrowseReset() {
  clearTimeout(wheelResetTimer);
  wheelResetTimer = setTimeout(() => {
    browseOffset.value = 0;
    isBrowsing.value = false;
    ensureLoop();
  }, BROWSE_IDLE_RESET_MS);
}

function handleWheel(event: WheelEvent) {
  if (!lines.value.length) return;
  const delta = Math.abs(event.deltaY) >= 40 ? Math.sign(event.deltaY) : event.deltaY / 60;
  if (!delta) return;
  const baseIndex = activeIndex.value >= 0 ? activeIndex.value : 0;
  const nextOffset = browseOffset.value + delta * 1.1;
  const minOffset = -baseIndex;
  const maxOffset = Math.max(0, lines.value.length - 1 - baseIndex);
  browseOffset.value = Math.min(maxOffset, Math.max(minOffset, nextOffset));
  isBrowsing.value = true;
  scheduleBrowseReset();
  ensureLoop();
}

function handleSeek(line: MusicLyricLine) {
  clearTimeout(wheelResetTimer);
  browseOffset.value = 0;
  isBrowsing.value = false;
  props.context.seek?.(line.startTime);
  ensureLoop();
}

function stopLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function stepFrame(nowMs: number) {
  const dt =
    lastFrameMs > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000)) : 1 / 60;
  lastFrameMs = nowMs;

  const paused = props.context.isPaused();
  if (!paused) {
    currentTime.value = props.context.lyricTime.get();
    const nextIndex = resolveEffectiveLineIndex();
    if (nextIndex !== activeIndex.value) {
      activeIndex.value = nextIndex;
    }
  }

  const target = targetAnchor.value;
  const delta = target - displayAnchor.value;
  const accel = delta * SPRING_STIFFNESS - anchorVelocity * SPRING_DAMPING;
  anchorVelocity += accel * dt;
  displayAnchor.value += anchorVelocity * dt;

  const settled = Math.abs(delta) < 0.001 && Math.abs(anchorVelocity) < 0.002;
  if (settled) {
    displayAnchor.value = target;
    anchorVelocity = 0;
  }

  if (paused && settled && !isBrowsing.value) {
    stopLoop();
    return;
  }
  rafId = requestAnimationFrame(stepFrame);
}

function ensureLoop() {
  if (props.context.staticMode || rafId !== null) return;
  lastFrameMs = performance.now();
  rafId = requestAnimationFrame(stepFrame);
}

onMounted(() => {
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    hostThemeObserver = new MutationObserver(() => {
      isDaylight.value = detectHostDaylight();
    });
    hostThemeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
  }

  if (rootRef.value && typeof ResizeObserver !== 'undefined') {
    columnHeight.value = rootRef.value.clientHeight || 680;
    resizeObserver = new ResizeObserver((entries) => {
      const height = entries[0]?.contentRect.height;
      if (height && height > 0) {
        columnHeight.value = height;
      }
    });
    resizeObserver.observe(rootRef.value);
  }

  unsubChange = props.context.onChange(syncSnapshot);
  unsubTime = props.context.onLyricTime((seconds) => {
    currentTime.value = seconds;
    const nextIndex = resolveEffectiveLineIndex();
    if (nextIndex !== activeIndex.value) {
      activeIndex.value = nextIndex;
    }
    if (props.context.staticMode) {
      displayAnchor.value = targetAnchor.value;
      return;
    }
    ensureLoop();
  });

  // A shared lyrics lookup can settle between setup and subscribing.
  syncSnapshot();
});

onBeforeUnmount(() => {
  stopLoop();
  clearTimeout(wheelResetTimer);
  clearTimeout(coverCleanupTimer);
  hostThemeObserver?.disconnect();
  resizeObserver?.disconnect();
  unsubChange?.();
  unsubTime?.();
});
</script>

<template>
  <div
    ref="rootRef"
    class="lyrics-stage"
    :class="{ 'lyrics-stage--daylight': effectiveTheme.isDaylight }"
    :style="lyricsStageStyle"
    aria-label="标准歌词视图"
  >
    <div class="lyrics-backdrop" aria-hidden="true">
      <div class="backdrop-fallback" />
      <img
        v-for="layer in coverLayers"
        :key="layer.key"
        class="backdrop-image"
        :src="layer.url"
        alt=""
        decoding="async"
      />
      <div class="backdrop-scrim" />
    </div>

    <div class="lyrics-content">
      <aside class="meta-column">
        <div class="meta-stack">
          <div class="cover-frame">
            <MusicArtwork :url="song?.coverUrl" :seed="song?.ref || 'lyrics'" :size="640" eager />
          </div>
          <div class="meta-text">
            <h1 class="meta-title">{{ song?.title || '等待播放' }}</h1>
            <p v-if="artistText" class="meta-artist">{{ artistText }}</p>
            <p v-if="albumText" class="meta-album">{{ albumText }}</p>
          </div>
        </div>
      </aside>

      <div
        class="lyric-column"
        :class="{ 'lyric-column--straight': settings.lyricLayout === 'straight' }"
        @wheel.prevent="handleWheel"
      >
        <div v-if="lines.length === 0" class="lyric-empty">
          <p>暂无歌词</p>
        </div>
        <div v-else class="lyric-viewport" :style="{ '--lyric-inset-left': lyricInsetLeft }">
          <button
            v-for="item in visibleItems"
            :key="item.key"
            type="button"
            class="lyric-item"
            :class="{
              'lyric-item--active': item.isActive,
              'lyric-item--past': item.index < activeIndex,
            }"
            :style="item.style"
            @mouseenter="hoveredIndex = item.index"
            @mouseleave="hoveredIndex = hoveredIndex === item.index ? null : hoveredIndex"
            @click="handleSeek(item.line)"
          >
            <span v-if="item.isActive && item.words" class="lyric-text lyric-text--words">
              <span
                v-for="(word, wordIdx) in item.words"
                :key="wordIdx"
                class="lyric-word"
                :style="{ '--word-fill': `${(word.fill * 100).toFixed(1)}%` }"
              >
                {{ word.text }}
              </span>
            </span>
            <span
              v-else-if="item.isActive"
              class="lyric-text lyric-text--sweep"
              :style="{ '--line-fill': `${(item.lineProgress * 100).toFixed(1)}%` }"
            >
              {{ item.line.fullText }}
            </span>
            <span v-else class="lyric-text">{{ item.line.fullText }}</span>
            <span
              v-if="settings.showTranslation && item.line.translation"
              class="lyric-translation"
            >
              {{ item.line.translation }}
            </span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.lyrics-stage {
  --lyrics-bg: #0d120f;
  --lyrics-ink: #f8fafc;
  --lyrics-muted: rgba(240, 244, 248, 0.68);
  --lyrics-accent: #66ccff;
  --lyrics-active-base: rgba(255, 255, 255, 0.52);
  --lyrics-active-sweep: rgba(255, 255, 255, 0.78);
  --lyrics-glow: rgba(102, 204, 255, 0.34);
  --lyrics-ambient-a: rgba(102, 204, 255, 0.28);
  --lyrics-ambient-b: rgba(102, 204, 255, 0.2);
  --lyrics-scrim-inner: rgba(8, 12, 16, 0.32);
  --lyrics-scrim-outer: rgba(8, 12, 16, 0.68);
  --lyrics-cover-border: rgba(255, 255, 255, 0.12);
  --lyrics-cover-bg: rgba(15, 23, 28, 0.72);

  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  container-type: inline-size;
  background: var(--lyrics-bg);
  color: var(--lyrics-ink);
  user-select: none;
  -webkit-user-select: none;
  transition:
    background-color 360ms ease,
    color 260ms ease;
}

.lyrics-backdrop {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 0;
}

.backdrop-fallback {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 22% 28%, var(--lyrics-ambient-a), transparent 48%),
    radial-gradient(circle at 76% 68%, var(--lyrics-ambient-b), transparent 54%), var(--lyrics-bg);
}

.backdrop-image {
  position: absolute;
  inset: -12%;
  width: 124%;
  height: 124%;
  object-fit: cover;
  filter: blur(76px) saturate(1.36) brightness(0.62);
  transform: scale(1.06);
  opacity: 0;
  animation: lyrics-backdrop-in 700ms ease forwards;
}

.lyrics-stage--daylight .backdrop-image {
  filter: blur(82px) saturate(1.25) brightness(1.06);
  opacity: 0.42;
}

@keyframes lyrics-backdrop-in {
  to {
    opacity: 1;
  }
}

.backdrop-scrim {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 24% 48%, var(--lyrics-scrim-inner), var(--lyrics-scrim-outer) 74%),
    radial-gradient(circle at 82% 24%, var(--lyrics-ambient-a), transparent 58%);
}

.lyrics-content {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(250px, 38%) minmax(0, 1fr);
  align-items: center;
  gap: clamp(24px, 4vw, 68px);
  width: 100%;
  height: 100%;
  padding: 58px clamp(24px, 4.5vw, 72px) 92px;
  box-sizing: border-box;
}

.meta-column {
  display: flex;
  justify-content: center;
  align-items: center;
  min-width: 0;
}

.meta-stack {
  display: flex;
  flex-direction: column;
  width: clamp(220px, 26vw, 356px);
  max-width: 100%;
  gap: 20px;
}

.cover-frame {
  width: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 16px;
  overflow: hidden;
  box-shadow:
    0 24px 60px rgba(0, 0, 0, 0.32),
    0 4px 16px rgba(0, 0, 0, 0.18),
    inset 0 0 0 1px var(--lyrics-cover-border);
  background: var(--lyrics-cover-bg);
}

.cover-frame :deep(img) {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.meta-text {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  text-align: left;
}

.meta-title {
  margin: 0;
  font-size: clamp(22px, 2.2vw, 30px);
  font-weight: 700;
  line-height: 1.24;
  letter-spacing: -0.015em;
  color: var(--lyrics-ink);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-shadow: 0 2px 14px color-mix(in srgb, var(--lyrics-bg) 35%, transparent);
}

.meta-artist {
  margin: 4px 0 0;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--lyrics-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.meta-album {
  margin: 0;
  font-size: 13px;
  font-weight: 400;
  line-height: 1.35;
  color: color-mix(in srgb, var(--lyrics-muted) 78%, transparent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lyric-column {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    rgba(0, 0, 0, 0.88) 10%,
    #000 20%,
    #000 80%,
    rgba(0, 0, 0, 0.88) 90%,
    transparent 100%
  );
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0%,
    rgba(0, 0, 0, 0.88) 10%,
    #000 20%,
    #000 80%,
    rgba(0, 0, 0, 0.88) 90%,
    transparent 100%
  );
}

.lyric-viewport {
  position: relative;
  width: 100%;
  height: 100%;
  padding-left: var(--lyric-inset-left, clamp(28px, 4vw, 64px));
  box-sizing: border-box;
}

.lyric-item {
  position: absolute;
  top: 50%;
  left: var(--lyric-inset-left, clamp(28px, 4vw, 64px));
  right: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  margin: 0;
  padding: 6px 12px 6px 0;
  border: 0;
  background: transparent;
  color: var(--lyrics-ink);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transform-origin: 0% 50%;
  translate: 0 -50%;
  will-change: transform, opacity, filter;
  transition:
    left 220ms ease,
    opacity 220ms ease,
    filter 220ms ease;
}

.lyric-item:focus-visible {
  outline: 2px solid var(--lyrics-accent);
  outline-offset: 4px;
  border-radius: 8px;
}

.lyric-text {
  display: block;
  max-width: min(760px, 100%);
  font-size: clamp(22px, 2.15vw, 31px);
  font-weight: 600;
  line-height: 1.32;
  letter-spacing: -0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lyric-item--active .lyric-text {
  font-weight: 700;
  color: var(--lyrics-ink);
  /* Use drop-shadow instead of text-shadow so background-clip: text never renders a rectangular box. */
  filter: drop-shadow(0 0 14px var(--lyrics-glow))
    drop-shadow(0 2px 8px color-mix(in srgb, var(--lyrics-bg) 34%, transparent));
}

.lyric-text--sweep {
  background-image: linear-gradient(
    90deg,
    var(--lyrics-ink) 0%,
    var(--lyrics-accent) var(--line-fill, 100%),
    var(--lyrics-active-sweep) var(--line-fill, 100%),
    var(--lyrics-active-sweep) 100%
  );
  background-clip: text;
  -webkit-background-clip: text;
  color: transparent;
  -webkit-text-fill-color: transparent;
}

.lyric-text--words {
  display: flex;
  flex-wrap: nowrap;
  overflow: hidden;
}

.lyric-word {
  white-space: pre;
  background-image: linear-gradient(
    90deg,
    var(--lyrics-ink) 0%,
    var(--lyrics-accent) var(--word-fill, 0%),
    var(--lyrics-active-base) var(--word-fill, 0%),
    var(--lyrics-active-base) 100%
  );
  background-clip: text;
  -webkit-background-clip: text;
  color: transparent;
  -webkit-text-fill-color: transparent;
}

.lyric-translation {
  display: block;
  max-width: min(720px, 100%);
  font-size: clamp(13px, 1.05vw, 16px);
  font-weight: 400;
  line-height: 1.35;
  color: var(--lyrics-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lyric-item--active .lyric-translation {
  color: color-mix(in srgb, var(--lyrics-ink) 82%, var(--lyrics-muted));
}

.lyric-empty {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  height: 100%;
  padding-left: clamp(8px, 2.2vw, 32px);
  font-size: 20px;
  color: var(--lyrics-muted);
}

@container (max-width: 760px) {
  .lyrics-content {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 18px;
    padding: 58px 22px 88px;
  }

  .meta-stack {
    flex-direction: row;
    align-items: center;
    width: 100%;
    gap: 16px;
  }

  .cover-frame {
    width: 84px;
    flex-shrink: 0;
    border-radius: 12px;
  }

  .meta-text {
    gap: 3px;
  }

  .meta-title {
    font-size: 20px;
    -webkit-line-clamp: 1;
  }

  .lyric-text {
    font-size: 20px;
  }
}
</style>
