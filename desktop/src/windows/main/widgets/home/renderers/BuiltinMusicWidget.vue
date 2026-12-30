<script lang="ts" setup>
import { openCardPage } from '../cardNavigation';
import { computed, onActivated, onDeactivated, ref, watch, watchPostEffect } from 'vue';
import { useRafFn } from '@vueuse/core';
import { useRouter } from 'vue-router';
import type { GridItem } from '../../../types/grid';
import MusicWidgetButtons from './MusicWidgetButtons.vue';
import UiIconButton from '../../../components/ui/UiIconButton.vue';
import UiRange from '../../../components/ui/UiRange.vue';
import MusicArtwork from '../../../pages/Music/MusicArtwork.vue';
import MusicIcon from '../../../pages/Music/MusicIcon.vue';
import { useMusicLyrics } from '../../../pages/Music/useMusicLyrics';
import { formatTime, playbackTime, useMusicPlayback } from '../../../pages/Music/useMusicPlayback';
import { buildGraphemeTimeline, getLineEndTime } from '../../../music/visualizers/shared/lyrics';
import { resolveWidgetSizeTier } from '../widget_size';

const props = defineProps<{ item: GridItem; interactive: boolean }>();
const router = useRouter();
function openMusic(fullscreen = false) {
  if (!props.interactive) return;
  return openCardPage(props.item.id, () =>
    router.push(fullscreen ? { path: '/music', query: { player: 'fullscreen' } } : '/music')
  );
}
const playback = useMusicPlayback();
const { song, state, duration, position, seek, error } = playback;
const tier = computed(() => resolveWidgetSizeTier(props.item.colSpan, props.item.rowSpan));
const compact = computed(() => tier.value === 'compact');
const controlsFocused = ref(false);
const panelOpen = ref(false);
const cover = computed(() => {
  const track = song.value;
  return compact.value
    ? track?.coverUrl || track?.album?.coverUrl
    : track?.album?.coverUrl || track?.coverUrl;
});
const trackLabel = computed(() =>
  [song.value?.title, song.value?.artists.map((artist) => artist.name).join('、')]
    .filter(Boolean)
    .join(' · ')
);

const lyrics = ref<HTMLElement>();
const active = ref(true);
const frameTime = ref(Date.now());
const lyricPosition = computed(() => playbackTime(state.value, frameTime.value));
const { lines, activeIndex } = useMusicLyrics(
  computed(() => (compact.value ? null : song.value)),
  lyricPosition
);
const timeline = computed(() => {
  const line = lines.value[activeIndex.value];
  if (!line?.fullText.trim()) return [];
  const end = getLineEndTime(lines.value, activeIndex.value, duration.value);
  const chars = buildGraphemeTimeline(line, end);
  // A source may omit punctuation or spaces from its word list. Keep the displayed line intact.
  if (line.words?.length && chars.map((part) => part.char).join('') !== line.fullText) {
    return buildGraphemeTimeline({ ...line, words: undefined }, end);
  }
  return chars;
});

// Only the active line needs frame timing. The transport keeps its normal update interval.
const clock = useRafFn(
  () => {
    frameTime.value = Date.now();
  },
  { immediate: false }
);
onActivated(() => {
  active.value = true;
});
onDeactivated(() => {
  active.value = false;
});
watch(
  () => active.value && !error.value && state.value?.status === 'playing' && lines.value.length > 0,
  (playing) => {
    frameTime.value = Date.now();
    if (playing) clock.resume();
    else clock.pause();
  }
);
watchPostEffect(() => {
  lyrics.value?.style.setProperty('--lyric-time', String(lyricPosition.value));
});

// Measure only when the sung character changes, without scrolling the home grid.
const glyphIndex = computed(() => {
  const time = lyricPosition.value;
  return Math.max(
    0,
    timeline.value.findLastIndex((part) => part.startTime <= time)
  );
});
watch(
  [timeline, glyphIndex, lyrics],
  ([, index, container]) => {
    const row = container?.querySelector<HTMLElement>('.lyric-sweep');
    if (!row || row.scrollWidth <= row.clientWidth) return;
    const glyph = row.children[index];
    if (glyph instanceof HTMLElement) {
      row.scrollLeft = glyph.offsetLeft - (row.clientWidth - glyph.offsetWidth) / 2;
    }
  },
  { flush: 'post' }
);

const visibleLines = computed(() => {
  const offsets = tier.value === 'expanded' ? [-2, -1, 0, 1, 2] : [0];
  return offsets.flatMap((offset) => {
    const index = activeIndex.value + offset;
    const text = lines.value[index]?.fullText.trim() || (offset === 0 ? trackLabel.value : '');
    return text ? [{ index, offset, text }] : [];
  });
});
</script>

<template>
  <section
    class="builtin-music-widget"
    :class="[tier, { 'controls-focused': controlsFocused || panelOpen }]"
    :aria-label="item.label"
    @focusin="controlsFocused = true"
    @focusout="controlsFocused = false"
    @keydown.capture="controlsFocused = true"
    @pointerleave="controlsFocused = false"
  >
    <div
      class="open"
      data-widget-drag-surface
      role="button"
      :aria-label="trackLabel ? '打开音乐，' + trackLabel : '打开音乐库'"
      :title="error || trackLabel || '打开音乐库'"
      :tabindex="interactive ? 0 : -1"
      @click.stop="openMusic()"
      @keydown.enter.stop.prevent="openMusic()"
      @keydown.space.stop.prevent="openMusic()"
    >
      <MusicArtwork :seed="song?.ref || 'favorites'" :url="cover" />
      <span v-if="!song" class="empty">
        <MusicIcon name="music" />
        {{ error || '打开音乐库' }}
      </span>
    </div>

    <UiIconButton
      v-if="interactive"
      class="open-stage"
      shape="circle"
      size="sm"
      aria-label="打开全屏播放器"
      title="打开全屏播放器"
      @pointerdown.stop
      @dblclick.stop
      @keydown.stop
      @click.stop="openMusic(true)"
    >
      <MusicIcon name="expand" />
    </UiIconButton>

    <template v-if="song">
      <div v-if="!compact || error" :key="song.ref" ref="lyrics" class="lyrics">
        <span v-if="error" class="line current" role="alert">{{ error }}</span>
        <template v-else>
          <span
            v-for="line in visibleLines"
            :key="line.index"
            class="line"
            :class="{ current: line.offset === 0, distant: Math.abs(line.offset) === 2 }"
            :style="{ '--offset': line.offset }"
            :aria-current="line.offset === 0 ? 'true' : undefined"
          >
            <span v-if="line.offset === 0 && timeline.length" class="lyric-sweep">
              <span
                v-for="(part, index) in timeline"
                :key="index"
                class="lyric-char"
                :style="{ '--start': part.startTime, '--length': part.endTime - part.startTime }"
                >{{ part.char }}</span
              >
            </span>
            <template v-else>{{ line.text }}</template>
          </span>
        </template>
      </div>

      <div
        class="console"
        :inert="!interactive"
        @pointerdown.stop
        @click.stop
        @dblclick.stop
        @keydown.stop
      >
        <MusicWidgetButtons
          v-model:open="panelOpen"
          :playback="playback"
          :compact="compact"
          :interactive="interactive"
        />
        <div v-if="!compact" class="progress">
          <span>{{ formatTime(position) }}</span>
          <UiRange
            class="seek"
            aria-label="播放进度"
            :model-value="position"
            :max="duration || 1"
            :step="0.1"
            :disabled="!state?.seekable || !duration"
            @change="seek"
          />
          <span>{{ formatTime(duration) }}</span>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped lang="scss">
.builtin-music-widget {
  position: absolute;
  inset: 0;
  overflow: hidden;
  color: var(--ui-text-inverse);
  text-align: center;
  text-shadow: 0 1px 5px var(--ui-overlay-mask-strong);
}

.open {
  position: absolute;
  inset: 0;

  &::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      var(--ui-overlay-mask-strong),
      var(--ui-overlay-mask-medium) 50%,
      var(--ui-overlay-mask-strong)
    );
  }
  &:focus-visible {
    outline: var(--ui-focus-ring-width) solid currentColor;
    outline-offset: -4px;
  }
}

.open-stage {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: var(--ui-z-raised);
  --gt-icon-button-color: var(--ui-text-inverse);
  --gt-icon-button-background: var(--ui-overlay-mask-medium);
  --ui-icon-button-hover-bg: var(--ui-overlay-mask-strong);
  --ui-icon-button-hover-text: var(--ui-text-inverse);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--ui-motion-duration-fast) var(--ui-motion-ease-standard);

  svg {
    width: 16px;
    height: 16px;
  }
}

.builtin-music-widget:hover .open-stage,
.controls-focused .open-stage {
  opacity: 1;
  pointer-events: auto;
}

.empty {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: grid;
  place-content: center;
  justify-items: center;
  padding: 12px;
  gap: 8px;
  font-size: var(--ui-font-size-md);
  font-weight: 600;

  svg {
    width: 28px;
    height: 28px;
  }
}

.lyrics {
  --lyric-time: 0;
  position: absolute;
  inset: 21% 18px auto;
  pointer-events: none;
}

.line {
  position: absolute;
  inset: 0 0 auto;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  line-height: 34px;
  font-size: var(--ui-font-size-md);
  opacity: 0.76;
  transform: translateY(calc((var(--offset, 0) - 0.5) * 100%));
  transition:
    transform var(--ui-motion-duration-slow) var(--ui-motion-ease-emphasized),
    opacity var(--ui-motion-duration-base) var(--ui-motion-ease-standard);

  &.current {
    opacity: 1;
    font-size: var(--ui-font-size-lg);
    font-weight: 650;
  }
  &.distant {
    opacity: 0.52;
  }
}

.lyric-sweep {
  position: relative;
  display: block;
  overflow: hidden;
  white-space: pre;
  filter: drop-shadow(0 1px 3px var(--ui-overlay-mask-strong));
  @media (prefers-reduced-motion: no-preference) {
    scroll-behavior: smooth;
  }
}

.lyric-char {
  --fill: clamp(0%, calc((var(--lyric-time) - var(--start)) / var(--length) * 100%), 100%);
  background-image: linear-gradient(
    to right,
    color-mix(in srgb, var(--theme-primary-bg) 68%, var(--ui-text-inverse)) var(--fill),
    color-mix(in srgb, var(--ui-text-inverse) 72%, transparent) var(--fill)
  );
  background-clip: text;
  color: transparent;
  text-shadow: none;
}

.console {
  position: absolute;
  inset: 50% 0 auto;
}

.progress {
  position: absolute;
  inset: 32px 22px auto;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
}

.seek {
  flex: 1;
  min-width: 0;
  --gt-range-track-background: color-mix(in srgb, var(--ui-text-inverse) 34%, transparent);
  --gt-range-fill-background: var(--ui-text-inverse);
  --gt-range-thumb-background: var(--ui-text-inverse);
  --gt-range-thumb-border-color: var(--ui-text-inverse);
  --gt-range-thumb-size: 10px;

  &::part(track) {
    top: 10px;
    height: 4px;
  }
}

.standard .lyrics {
  inset-inline: 36px;
}

.compact {
  .open::after {
    background: linear-gradient(
      var(--ui-overlay-mask-soft),
      var(--ui-overlay-mask-strong) 50%,
      var(--ui-overlay-mask-soft)
    );
  }
  .lyrics {
    top: 75%;
  }
}

.expanded {
  .line:not(.current) {
    inset-inline: 18px;
  }
  .lyrics {
    top: 50%;
    transition: transform var(--ui-motion-duration-base) var(--ui-motion-ease-standard);
  }
  .console {
    top: calc(100% - 74px);
    opacity: 0;
    pointer-events: none;
    transform: translateY(var(--ui-motion-distance-md));
    transition:
      opacity var(--ui-motion-duration-fast) var(--ui-motion-ease-standard),
      transform var(--ui-motion-duration-base) var(--ui-motion-ease-standard);
  }
  &:hover,
  &.controls-focused {
    .lyrics {
      transform: translateY(-46px);
    }
    .distant {
      opacity: 0;
    }
    .console {
      opacity: 1;
      pointer-events: auto;
      transform: translateY(0);
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .open-stage,
  .expanded .lyrics,
  .expanded .console,
  .line {
    transition: none;
  }
}
</style>
