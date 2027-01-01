<script lang="ts">
import type { MusicLyrics, MusicSong } from '@/contracts/music';

const MAX_LYRICS_CACHE = 100;
const lyricsCache = new Map<string, MusicLyrics | null>();

function cacheLyrics(ref: string, value: MusicLyrics | null) {
  if (lyricsCache.has(ref)) {
    lyricsCache.delete(ref);
  } else if (lyricsCache.size >= MAX_LYRICS_CACHE) {
    const oldest = lyricsCache.keys().next().value;
    if (oldest !== undefined) lyricsCache.delete(oldest);
  }
  lyricsCache.set(ref, value);
}
</script>

<script lang="ts" setup>
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type { PlaybackState } from '@/contracts/plugin_media';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import MusicArtwork from './MusicArtwork.vue';
import MusicIcon from './MusicIcon.vue';
import { formatTime, MUSIC_PLAYBACK_KEY } from './useMusicPlayback';
import { requestMusicLyrics } from './useMusicLyrics';

const props = withDefaults(
  defineProps<{
    song: MusicSong;
    mode: 'preview' | 'lyric';
    displayIndex: number;
    currentSong: MusicSong | null;
    playing: boolean;
    liked: boolean;
    inQueue: boolean;
    canComment?: boolean;
    positionOverride?: number;
    durationOverride?: number;
    seekableOverride?: boolean;
    playbackStatusOverride?: PlaybackState['status'];
  }>(),
  {
    positionOverride: undefined,
    durationOverride: undefined,
    seekableOverride: undefined,
    playbackStatusOverride: undefined,
  }
);

const emit = defineEmits<{
  play: [];
  'toggle-play': [];
  'enter-lyric': [];
  'exit-lyric': [];
  close: [];
  'toggle-like': [];
  comments: [];
  enqueue: [];
  'add-to-playlist': [];
  seek: [seconds: number];
}>();

const ENLARGE_SETTLE_MS = 470;
const FLIP_3D_DURATION_MS = 600;

const playback = inject(MUSIC_PLAYBACK_KEY, null);
const lyricScrollRef = ref<HTMLElement>();
const lyrics = shallowRef<MusicLyrics | null>(null);
const lyricsLoading = ref(false);
const isEnlarging = ref(true);
const isFlipping3d = ref(false);
const flipAngle = ref(props.mode === 'lyric' ? 180 : 0);
let loadSeq = 0;
let lyricsRequestedRef = '';
let enlargeTimer: ReturnType<typeof setTimeout> | undefined;
let flipTimer: ReturnType<typeof setTimeout> | undefined;
let flipRaf1 = 0;
let flipRaf2 = 0;

const showFrontFace = computed(() => props.mode === 'preview' || isFlipping3d.value);
const showBackFace = computed(() => props.mode === 'lyric' || isFlipping3d.value);
const flipperStyle = computed(() =>
  isFlipping3d.value ? { transform: `rotateY(${flipAngle.value}deg)` } : undefined
);

const isThisSongCurrent = computed(() => props.currentSong?.ref === props.song.ref);

const effectiveStatus = computed<PlaybackState['status'] | undefined>(() => {
  if (props.playbackStatusOverride !== undefined) return props.playbackStatusOverride;
  if (!isThisSongCurrent.value) return undefined;
  return playback?.status.value;
});

const isThisSongPlaying = computed(
  () =>
    isThisSongCurrent.value &&
    (effectiveStatus.value !== undefined ? effectiveStatus.value === 'playing' : props.playing)
);

const isThisSongLoading = computed(
  () => isThisSongCurrent.value && effectiveStatus.value === 'loading'
);

const effectiveDuration = computed(() => {
  if (props.durationOverride !== undefined) return props.durationOverride;
  if (isThisSongCurrent.value && playback?.duration.value) return playback.duration.value;
  return (props.song.durationMs ?? 0) / 1000;
});

const effectivePosition = computed(() => {
  if (props.positionOverride !== undefined) return props.positionOverride;
  if (!isThisSongCurrent.value) return 0;
  return playback?.position.value ?? 0;
});

const effectiveSeekable = computed(() => {
  if (props.seekableOverride !== undefined) return props.seekableOverride;
  return isThisSongCurrent.value && Boolean(playback?.seekable.value);
});

const progressPercent = computed(() => {
  if (effectiveDuration.value <= 0) return 0;
  return Math.max(0, Math.min(100, (effectivePosition.value / effectiveDuration.value) * 100));
});

const previewIndexLabel = computed(() => String(Math.max(1, props.displayIndex)).padStart(4, '0'));
const lyricIndexLabel = computed(() => String(Math.max(1, props.displayIndex)).padStart(2, '0'));

const lyricStatusLabel = computed(() => {
  if (isThisSongPlaying.value) return `正在播放 · ${lyricIndexLabel.value}`;
  if (isThisSongCurrent.value) return `已暂停 · ${lyricIndexLabel.value}`;
  return `歌曲 · ${lyricIndexLabel.value}`;
});

const artistText = computed(
  () => props.song.artists.map((artist) => artist.name).join('、') || '本地音乐'
);

const previewMetaText = computed(() => {
  const parts = [artistText.value];
  if (props.song.album?.name) parts.push(props.song.album.name);
  if (effectiveDuration.value > 0) parts.push(formatTime(effectiveDuration.value));
  return parts.join(' · ');
});

const lyricLines = computed(() => lyrics.value?.lines ?? []);

const activeLineIndex = computed(() => {
  const lines = lyricLines.value;
  if (!lines.length) return -1;
  if (!isThisSongCurrent.value) return 0;
  const target = effectivePosition.value + 0.15;
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startTime <= target) idx = i;
    else break;
  }
  return idx;
});

const lyricEmptyText = computed(() => {
  if (lyricsLoading.value) return '正在加载歌词…';
  if (lyrics.value?.isPureMusic) return '纯音乐，请欣赏';
  return '暂无歌词';
});

async function loadLyricsForSong(song: MusicSong) {
  if (lyricsRequestedRef === song.ref && (lyricsLoading.value || lyricsCache.has(song.ref))) {
    return;
  }
  const seq = ++loadSeq;
  lyricsRequestedRef = song.ref;
  if (song.sourceId === 'local' || !window.musicApi?.getLyrics) {
    lyrics.value = null;
    lyricsLoading.value = false;
    return;
  }
  if (lyricsCache.has(song.ref)) {
    lyrics.value = lyricsCache.get(song.ref) ?? null;
    lyricsLoading.value = false;
    return;
  }
  lyrics.value = null;
  lyricsLoading.value = true;
  try {
    const result = await requestMusicLyrics(song);
    if (seq !== loadSeq) return;
    cacheLyrics(song.ref, result);
    lyrics.value = result;
  } catch {
    if (seq !== loadSeq) return;
    lyricsRequestedRef = '';
    lyrics.value = null;
  } finally {
    if (seq === loadSeq) lyricsLoading.value = false;
  }
}

watch(
  () => props.song.ref,
  () => {
    lyricsRequestedRef = '';
    if (props.mode === 'lyric' || !isEnlarging.value) {
      void loadLyricsForSong(props.song);
      return;
    }
    if (lyricsCache.has(props.song.ref)) {
      lyrics.value = lyricsCache.get(props.song.ref) ?? null;
      lyricsLoading.value = false;
      lyricsRequestedRef = props.song.ref;
      return;
    }
    lyrics.value = null;
    lyricsLoading.value = false;
  },
  { immediate: true }
);

watch(
  () => props.mode,
  (next, prev) => {
    if (next === prev) return;
    clearTimeout(enlargeTimer);
    clearTimeout(flipTimer);
    cancelAnimationFrame(flipRaf1);
    cancelAnimationFrame(flipRaf2);
    isEnlarging.value = false;
    if (next === 'lyric') {
      void loadLyricsForSong(props.song);
    }
    isFlipping3d.value = true;
    flipAngle.value = next === 'lyric' ? 0 : 180;
    flipRaf1 = requestAnimationFrame(() => {
      flipRaf2 = requestAnimationFrame(() => {
        flipAngle.value = next === 'lyric' ? 180 : 0;
      });
    });
    flipTimer = setTimeout(() => {
      isFlipping3d.value = false;
    }, FLIP_3D_DURATION_MS);
  }
);

onMounted(() => {
  enlargeTimer = setTimeout(() => {
    isEnlarging.value = false;
    if (props.mode === 'preview' && lyricsRequestedRef !== props.song.ref) {
      void loadLyricsForSong(props.song);
    }
  }, ENLARGE_SETTLE_MS);
});

onBeforeUnmount(() => {
  loadSeq++;
  clearTimeout(enlargeTimer);
  clearTimeout(flipTimer);
  cancelAnimationFrame(flipRaf1);
  cancelAnimationFrame(flipRaf2);
});

function scrollActiveLineIntoCenter() {
  if (props.mode !== 'lyric' || activeLineIndex.value < 0) return;
  const container = lyricScrollRef.value;
  if (!container) return;
  const lineEl = container.querySelector<HTMLElement>(
    `[data-lyric-index="${activeLineIndex.value}"]`
  );
  if (!lineEl) return;
  const targetTop = Math.max(
    0,
    lineEl.offsetTop - container.clientHeight / 2 + lineEl.offsetHeight / 2
  );
  if (typeof container.scrollTo === 'function') {
    container.scrollTo({ top: targetTop, behavior: 'smooth' });
  } else {
    container.scrollTop = targetTop;
  }
}

watch(
  [activeLineIndex, () => props.mode, () => props.song.ref, () => lyricLines.value.length],
  () => {
    if (props.mode === 'lyric') {
      void nextTick(scrollActiveLineIntoCenter);
    }
  },
  { flush: 'post' }
);

function handlePlayButton() {
  if (isThisSongCurrent.value) {
    emit('toggle-play');
    return;
  }
  emit('play');
}

function handleLyricLineClick(startTime: number) {
  if (isThisSongCurrent.value && effectiveSeekable.value) {
    emit('seek', startTime);
    return;
  }
  emit('play');
}

function handleProgressClick(event: MouseEvent) {
  if (!effectiveSeekable.value || effectiveDuration.value <= 0) return;
  const bar = event.currentTarget as HTMLElement;
  const rect = bar.getBoundingClientRect();
  if (rect.width <= 0) return;
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  emit('seek', ratio * effectiveDuration.value);
}
</script>

<template>
  <article
    class="song-focus-card"
    :class="[
      mode === 'lyric' ? 'song-focus-card--lyric' : 'song-focus-card--preview',
      {
        'song-focus-card--enlarging': isEnlarging,
        'song-focus-card--3d': isFlipping3d,
      },
    ]"
    :aria-label="mode === 'lyric' ? `${song.title} 歌词海报` : `${song.title} 歌曲预览`"
    @click.stop
  >
    <span v-if="!isEnlarging" class="focus-elevation" aria-hidden="true" />
    <div
      class="focus-flipper"
      :class="{
        'focus-flipper--lyric': mode === 'lyric',
        'focus-flipper--3d': isFlipping3d,
      }"
      :style="flipperStyle"
    >
      <!-- Front face: Stage A enlarged song preview -->
      <div
        v-if="showFrontFace"
        class="focus-face focus-face--front"
        :class="{ 'focus-face--inactive': mode === 'lyric' }"
        :aria-hidden="mode === 'lyric'"
      >
        <MusicArtwork
          class="focus-cover"
          :seed="song.ref || song.sourceSongId"
          :url="song.coverUrl"
          :size="420"
          :eager="true"
        />
        <span class="focus-scrim focus-scrim--preview" aria-hidden="true" />

        <header class="focus-top">
          <span class="focus-index-badge">{{ previewIndexLabel }}</span>
          <div class="focus-top-actions" data-no-drag @pointerdown.stop>
            <UiIconButton
              v-if="canComment"
              class="focus-icon-btn"
              size="sm"
              aria-label="查看歌曲评论"
              title="歌曲评论"
              @click="emit('comments')"
            >
              <MusicIcon name="comment" />
            </UiIconButton>
            <UiIconButton
              class="focus-icon-btn"
              size="sm"
              :active="liked"
              :aria-label="liked ? '取消喜欢' : '喜欢'"
              :title="liked ? '取消喜欢' : '喜欢'"
              @click="emit('toggle-like')"
            >
              <MusicIcon :name="liked ? 'liked' : 'heart'" />
            </UiIconButton>
            <UiIconButton
              class="focus-icon-btn"
              size="sm"
              aria-label="添加到歌单"
              title="添加到歌单"
              @click="emit('add-to-playlist')"
            >
              <MusicIcon name="addList" />
            </UiIconButton>
            <UiIconButton
              class="focus-icon-btn focus-close-btn"
              size="sm"
              aria-label="收起预览"
              title="收起预览"
              @click="emit('close')"
            >
              <MusicIcon name="close" />
            </UiIconButton>
          </div>
        </header>

        <div class="focus-preview-bottom">
          <h2 class="focus-preview-title">{{ song.title }}</h2>
          <p class="focus-preview-meta">{{ previewMetaText }}</p>

          <div class="focus-preview-actions" data-no-drag @pointerdown.stop>
            <UiIconButton
              class="focus-control-btn focus-play-btn"
              size="sm"
              :disabled="isThisSongLoading"
              :aria-label="isThisSongPlaying ? '暂停' : '播放'"
              :title="isThisSongPlaying ? '暂停' : '播放'"
              @click="handlePlayButton"
            >
              <span v-if="isThisSongLoading" class="focus-spinner" aria-hidden="true" />
              <MusicIcon v-else :name="isThisSongPlaying ? 'pause' : 'play'" />
            </UiIconButton>

            <UiIconButton
              class="focus-control-btn focus-expand-btn"
              size="sm"
              aria-label="展开歌词海报"
              title="展开歌词海报"
              @click="emit('enter-lyric')"
            >
              <MusicIcon name="expand" />
            </UiIconButton>

            <span v-if="inQueue" class="focus-queue-state" aria-label="已在队列">
              <span class="focus-queue-check" aria-hidden="true">✓</span>
              <span>已在队列</span>
            </span>
            <div
              v-else
              class="focus-queue-btn"
              role="button"
              tabindex="0"
              aria-label="加入队列"
              @click="emit('enqueue')"
              @keydown.enter.prevent="emit('enqueue')"
              @keydown.space.prevent="emit('enqueue')"
            >
              <MusicIcon name="plus" />
              <span>加入队列</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Back face: Stage B in-place flipped lyric poster -->
      <div
        v-if="showBackFace"
        class="focus-face focus-face--back"
        :class="{ 'focus-face--inactive': mode !== 'lyric' }"
        :aria-hidden="mode !== 'lyric'"
      >
        <MusicArtwork
          class="focus-cover"
          :seed="song.ref || song.sourceSongId"
          :url="song.coverUrl"
          :size="420"
          :eager="true"
        />
        <span class="focus-scrim focus-scrim--lyric" aria-hidden="true" />

        <header class="lyric-header">
          <div class="lyric-heading">
            <span class="focus-index-badge">{{ lyricStatusLabel }}</span>
            <h2 class="lyric-title">{{ song.title }}</h2>
            <p class="lyric-artist">{{ artistText }}</p>
          </div>
          <div class="focus-top-actions" data-no-drag @pointerdown.stop>
            <UiIconButton
              v-if="canComment"
              class="focus-icon-btn"
              size="sm"
              aria-label="查看歌曲评论"
              title="歌曲评论"
              @click="emit('comments')"
            >
              <MusicIcon name="comment" />
            </UiIconButton>
            <UiIconButton
              class="focus-icon-btn"
              size="sm"
              :active="liked"
              :aria-label="liked ? '取消喜欢' : '喜欢'"
              :title="liked ? '取消喜欢' : '喜欢'"
              @click="emit('toggle-like')"
            >
              <MusicIcon :name="liked ? 'liked' : 'heart'" />
            </UiIconButton>
            <UiIconButton
              class="focus-icon-btn"
              size="sm"
              aria-label="添加到歌单"
              title="添加到歌单"
              @click="emit('add-to-playlist')"
            >
              <MusicIcon name="addList" />
            </UiIconButton>
          </div>
        </header>

        <div
          ref="lyricScrollRef"
          class="lyric-scroll"
          data-no-drag
          aria-label="歌词"
          @pointerdown.stop
          @wheel.stop
        >
          <div v-if="lyricLines.length" class="lyric-lines">
            <div
              v-for="(line, idx) in lyricLines"
              :key="`${line.startTime}-${idx}`"
              :data-lyric-index="idx"
              class="lyric-line"
              :class="{ 'lyric-line--active': idx === activeLineIndex }"
              role="button"
              tabindex="0"
              @click="handleLyricLineClick(line.startTime)"
              @keydown.enter.prevent="handleLyricLineClick(line.startTime)"
              @keydown.space.prevent="handleLyricLineClick(line.startTime)"
            >
              <span class="lyric-line__text">{{ line.fullText }}</span>
              <span v-if="line.translation" class="lyric-line__sub">{{ line.translation }}</span>
            </div>
          </div>
          <div v-else class="lyric-empty">{{ lyricEmptyText }}</div>
        </div>

        <footer class="lyric-footer" data-no-drag @pointerdown.stop>
          <UiIconButton
            class="focus-control-btn focus-play-btn"
            size="sm"
            :disabled="isThisSongLoading"
            :aria-label="isThisSongPlaying ? '暂停' : '播放'"
            :title="isThisSongPlaying ? '暂停' : '播放'"
            @click="handlePlayButton"
          >
            <span v-if="isThisSongLoading" class="focus-spinner" aria-hidden="true" />
            <MusicIcon v-else :name="isThisSongPlaying ? 'pause' : 'play'" />
          </UiIconButton>

          <div
            class="lyric-progress"
            role="progressbar"
            aria-label="播放进度"
            :aria-valuenow="Math.round(effectivePosition)"
            aria-valuemin="0"
            :aria-valuemax="Math.round(effectiveDuration || 0)"
            @click="handleProgressClick"
          >
            <span class="lyric-progress__track">
              <span class="lyric-progress__fill" :style="{ width: `${progressPercent}%` }" />
            </span>
          </div>

          <UiIconButton
            class="focus-control-btn focus-collapse-btn"
            size="sm"
            aria-label="收起歌词海报"
            title="收起歌词海报"
            @click="emit('exit-lyric')"
          >
            <MusicIcon name="collapse" />
          </UiIconButton>
        </footer>
      </div>
    </div>
  </article>
</template>

<style scoped lang="scss">
.song-focus-card {
  position: relative;
  width: 100%;
  height: 100%;
  border: none;
  border-radius: var(--ui-layout-card-radius, 0px);
  color: var(--music-focus-ink, #ffffff);
  box-sizing: border-box;
  pointer-events: auto;
}

.song-focus-card--3d {
  perspective: 1400px;
}

/* Defer blurred elevation shadow until the layout resize settles to keep enlargement at 60fps. */
.focus-elevation {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  z-index: 0;
  pointer-events: none;
  box-shadow: var(--music-focus-elevation, 0 22px 54px rgba(0, 0, 0, 0.48));
  animation: focus-elevation-in 240ms ease both;
}

@keyframes focus-elevation-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.focus-flipper {
  position: relative;
  border-radius: inherit;
  width: 100%;
  height: 100%;
}

.focus-flipper--3d {
  transform-style: preserve-3d;
  transition: transform 560ms cubic-bezier(0.32, 0.08, 0.24, 1);
}

.focus-face {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border: none;
  border-radius: inherit;
  background: var(--music-bg-page, #0d121a);
  contain: layout paint style;
  isolation: isolate;
}

.focus-face--back {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.focus-flipper--3d .focus-face {
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}

.focus-flipper--3d .focus-face--front {
  transform: rotateY(0deg);
}

.focus-flipper--3d .focus-face--back {
  transform: rotateY(180deg);
}

.focus-face--inactive {
  pointer-events: none;
}

.focus-cover {
  position: absolute;
  inset: 0;
  z-index: 0;
}

.focus-scrim {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}

.focus-scrim--preview {
  background: linear-gradient(
    180deg,
    var(--music-focus-scrim-top, rgba(6, 10, 16, 0.36)) 0%,
    var(--music-focus-scrim-mid, rgba(6, 10, 16, 0.08)) 42%,
    var(--music-focus-scrim-bottom, rgba(6, 10, 16, 0.88)) 100%
  );
}

.focus-scrim--lyric {
  background:
    linear-gradient(
      180deg,
      var(--music-lyric-scrim-top, rgba(6, 10, 16, 0.62)) 0%,
      var(--music-lyric-scrim-mid, rgba(6, 10, 16, 0.42)) 48%,
      var(--music-lyric-scrim-bottom, rgba(6, 10, 16, 0.78)) 100%
    ),
    radial-gradient(
      68% 58% at 12% 10%,
      color-mix(in srgb, var(--music-accent, var(--primary-color)) 24%, transparent),
      transparent 72%
    );
}

.focus-top,
.lyric-header,
.focus-preview-bottom,
.lyric-scroll,
.lyric-footer {
  position: relative;
  z-index: 2;
}

.focus-top,
.focus-preview-bottom {
  animation: focus-ui-enter 240ms cubic-bezier(0.22, 1, 0.36, 1) 140ms both;
}

@keyframes focus-ui-enter {
  from {
    opacity: 0;
    transform: translate3d(0, 6px, 0);
  }
  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}

.focus-top {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  contain: layout style;
}

.focus-top,
.lyric-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 0;
}

.focus-index-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 0;
  border-left: 2px solid var(--music-accent, var(--primary-color));
  background: var(--music-card-badge-bg, rgba(12, 16, 22, 0.68));
  color: var(--music-card-badge-ink, rgba(255, 255, 255, 0.92));
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.06em;
}

.focus-top-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.focus-icon-btn,
.focus-control-btn {
  --gt-icon-button-size: 32px;
  --gt-icon-button-background: var(
    --music-focus-control-bg,
    color-mix(in srgb, var(--music-bg-page, #0c1016) 40%, transparent)
  );
  --gt-icon-button-border-color: var(--music-focus-control-border, var(--music-border));
  --gt-icon-button-color: var(--music-focus-ink, #ffffff);
  --ui-icon-button-hover-bg: var(--music-focus-control-hover-bg, var(--music-active-bg));
  --ui-icon-button-hover-text: var(--music-focus-ink, #ffffff);
  backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  box-shadow: inset 0 1px 0 var(--music-highlight, rgba(255, 255, 255, 0.14));
  color: var(--music-focus-ink, #ffffff);
}

.focus-icon-btn[active],
.focus-control-btn[active] {
  --gt-icon-button-border-color: var(--music-border-accent, var(--music-border));
  --gt-icon-button-color: var(--music-accent-ink, var(--music-accent));
}

.focus-icon-btn:hover,
.focus-control-btn:hover {
  --gt-icon-button-background: var(--music-focus-control-hover-bg, var(--music-active-bg));
  --gt-icon-button-border-color: var(--music-border-accent, var(--music-border));
}

.focus-preview-bottom {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  padding: 0 22px 20px;
  contain: layout style;
}

.focus-preview-title {
  margin: 0;
  font-size: clamp(26px, 3vw, 38px);
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: 0.01em;
  color: var(--music-focus-ink, #ffffff);
  text-shadow: var(--music-focus-text-shadow, 0 2px 14px rgba(0, 0, 0, 0.55));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.focus-preview-meta {
  margin: 0;
  font-size: 13px;
  color: var(--music-focus-ink-secondary, rgba(255, 255, 255, 0.82));
  text-shadow: var(--music-focus-text-shadow, 0 1px 8px rgba(0, 0, 0, 0.55));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.focus-preview-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
}

.focus-play-btn {
  --gt-icon-button-background: var(--music-button-primary-bg, rgba(255, 255, 255, 0.18));
  --gt-icon-button-border-color: var(--music-button-primary-border, rgba(255, 255, 255, 0.24));
  --gt-icon-button-color: var(--music-button-primary-text, #ffffff);
  --ui-icon-button-hover-bg: var(--music-button-primary-hover-bg, rgba(255, 255, 255, 0.28));
  --ui-icon-button-hover-text: var(--music-button-primary-text, #ffffff);
  box-shadow: var(--music-button-primary-shadow, none);
}

.focus-play-btn:hover {
  --gt-icon-button-background: var(--music-button-primary-hover-bg, rgba(255, 255, 255, 0.28));
  --gt-icon-button-color: var(--music-button-primary-text, #ffffff);
}

.focus-queue-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12.5px;
  color: var(--music-focus-ink-secondary, rgba(255, 255, 255, 0.88));
}

.focus-queue-check {
  color: var(--music-accent-ink, var(--music-accent, #7dd3fc));
  font-weight: 700;
}

.focus-queue-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 11px;
  border: 1px solid var(--music-focus-control-border, var(--music-border));
  border-radius: var(--ui-radius-sm, 6px);
  background: var(--music-focus-control-bg, rgba(12, 16, 22, 0.38));
  box-shadow: inset 0 1px 0 var(--music-highlight, rgba(255, 255, 255, 0.14));
  backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  color: var(--music-focus-ink, #ffffff);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 140ms ease,
    border-color 140ms ease;
}

.focus-queue-btn:hover {
  background: var(--music-focus-control-hover-bg, var(--music-active-bg));
  border-color: var(--music-border-accent, var(--music-border));
}

.focus-queue-btn svg {
  width: 14px;
  height: 14px;
}

.focus-spinner {
  width: 14px;
  height: 14px;
  border: 2px solid var(--music-focus-progress-track, rgba(255, 255, 255, 0.3));
  border-top-color: var(--music-accent, currentColor);
  border-radius: 50%;
  animation: focus-spin 700ms linear infinite;
}

@keyframes focus-spin {
  to {
    transform: rotate(360deg);
  }
}

.lyric-heading {
  display: grid;
  justify-items: start;
  gap: 4px;
  min-width: 0;
}

.lyric-title {
  margin: 4px 0 0;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--music-focus-ink, #ffffff);
  text-shadow: var(--music-focus-text-shadow, 0 2px 10px rgba(0, 0, 0, 0.52));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.lyric-artist {
  margin: 0;
  font-size: 12.5px;
  color: var(--music-focus-ink-secondary, rgba(255, 255, 255, 0.76));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.lyric-scroll {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  padding: 56px 28px;
  box-sizing: border-box;
  scrollbar-width: none;
}

.song-focus-card:not(.song-focus-card--enlarging) .lyric-scroll {
  mask-image: linear-gradient(180deg, transparent 0%, #000 18%, #000 82%, transparent 100%);
  -webkit-mask-image: linear-gradient(180deg, transparent 0%, #000 18%, #000 82%, transparent 100%);
}

.lyric-scroll::-webkit-scrollbar {
  display: none;
}

.lyric-lines {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 18px;
}

.lyric-line {
  display: grid;
  gap: 4px;
  max-width: 100%;
  opacity: 0.42;
  cursor: pointer;
  transform-origin: left center;
  transition:
    opacity 220ms ease,
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.lyric-line:hover {
  opacity: 0.78;
}

.lyric-line--active {
  opacity: 1;
  transform: scale(1.02);
}

.lyric-line__text {
  font-size: clamp(18px, 2vw, 22px);
  font-weight: 500;
  line-height: 1.38;
  color: var(--music-focus-ink, #ffffff);
  text-shadow: var(--music-focus-text-shadow, 0 2px 10px rgba(0, 0, 0, 0.52));
  word-break: break-word;
}

.lyric-line--active .lyric-line__text {
  font-size: clamp(24px, 2.7vw, 30px);
  font-weight: 700;
  line-height: 1.32;
  color: var(--music-focus-ink, #ffffff);
  text-shadow:
    0 0 18px color-mix(in srgb, var(--music-accent, #ffffff) 40%, transparent),
    var(--music-focus-text-shadow, 0 2px 10px rgba(0, 0, 0, 0.52));
}

.lyric-line__sub {
  font-size: 13px;
  color: var(--music-focus-ink-muted, rgba(255, 255, 255, 0.78));
  line-height: 1.35;
}

.lyric-empty {
  height: 100%;
  display: grid;
  place-items: center;
  font-size: 15px;
  color: var(--music-focus-ink-muted, rgba(255, 255, 255, 0.76));
}

.lyric-footer {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 18px 16px;
}

.lyric-progress {
  flex: 1 1 auto;
  height: 20px;
  display: flex;
  align-items: center;
  cursor: pointer;
}

.lyric-progress__track {
  position: relative;
  width: 100%;
  height: 3px;
  border-radius: 999px;
  background: var(--music-focus-progress-track, rgba(255, 255, 255, 0.22));
  overflow: hidden;
}

.lyric-progress__fill {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: inherit;
  background: var(--music-accent, rgba(255, 255, 255, 0.94));
  box-shadow: 0 0 10px color-mix(in srgb, var(--music-accent, #ffffff) 54%, transparent);
  transition: width 160ms linear;
}

@media (prefers-reduced-motion: reduce) {
  .focus-flipper,
  .lyric-line,
  .lyric-progress__fill {
    transition: none;
  }

  .focus-elevation,
  .focus-top,
  .focus-preview-bottom {
    animation: none;
  }
}
</style>
