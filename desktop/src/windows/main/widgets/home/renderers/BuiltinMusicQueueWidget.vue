<script lang="ts" setup>
import { openCardPage } from '../cardNavigation';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { GridItem } from '../../../types/grid';
import UiButton from '../../../components/ui/UiButton.vue';
import UiIconButton from '../../../components/ui/UiIconButton.vue';
import MusicIcon from '../../../pages/Music/MusicIcon.vue';
import MusicTrackList from '../../../pages/Music/MusicTrackList.vue';
import { loopNames, nextMode } from '../../../pages/Music/useMusicControls';
import { useMusicPlayback } from '../../../pages/Music/useMusicPlayback';
import MusicTransportButtons from './MusicTransportButtons.vue';

const props = defineProps<{ item: GridItem; interactive: boolean }>();
const router = useRouter();
const { queue, state, toggle, changeQueue, error } = useMusicPlayback();
const mode = computed(() => queue.value.loopMode);
const rowHeight = computed(() => (props.item.rowSpan === 2 ? 38 : 48));
const controlsFocused = ref(false);
const trackList = ref<InstanceType<typeof MusicTrackList>>();

function play(index: number) {
  if (props.interactive) void changeQueue({ action: 'play', index });
}
</script>

<template>
  <section
    class="music-queue-widget"
    :style="{ '--queue-row-height': rowHeight + 'px' }"
    :class="{ 'controls-focused': controlsFocused }"
    :inert="!interactive"
    :aria-label="item.label"
    @pointerleave="controlsFocused = false"
    @dblclick.stop
  >
    <header>
      <MusicIcon name="queue" />
      <strong>{{ item.label }}</strong>
      <span v-if="queue.items.length">{{ queue.currentIndex + 1 }} / {{ queue.items.length }}</span>
    </header>
    <template v-if="queue.items.length">
      <MusicTrackList
        ref="trackList"
        :items="queue.items"
        :current-index="queue.currentIndex"
        label="当前播放列表"
        :row-height="rowHeight"
        @pointerdown.stop
        @play="play"
      />
      <footer
        @focusin="controlsFocused = true"
        @focusout="controlsFocused = false"
        @keydown.capture="controlsFocused = true"
        @pointerdown.stop
      >
        <div class="queue-controls">
          <UiButton
            class="order"
            variant="ghost"
            size="sm"
            :title="'切换为' + loopNames[nextMode[mode]]"
            :aria-label="'播放顺序，当前' + loopNames[mode]"
            @click="changeQueue({ action: 'loop', mode: nextMode[mode] })"
          >
            <template #prefix>
              <MusicIcon
                :name="mode === 'shuffle' ? 'shuffle' : mode === 'off' ? 'queue' : 'repeat'"
              />
            </template>
            {{ loopNames[mode] }}
          </UiButton>
          <UiIconButton
            class="locate"
            shape="circle"
            aria-label="定位当前播放歌曲"
            title="定位当前播放歌曲"
            :disabled="!interactive || !queue.items[queue.currentIndex]"
            @click="trackList?.locateCurrent()"
          >
            <MusicIcon name="locate" />
          </UiIconButton>
          <MusicTransportButtons
            :queue="queue"
            :status="state?.status"
            @toggle="toggle"
            @queue="changeQueue"
          />
        </div>
      </footer>
    </template>
    <div v-else class="empty">
      <UiButton
        variant="ghost"
        size="sm"
        @pointerdown.stop
        @click="openCardPage(item.id, () => router.push('/music'))"
        >打开音乐库</UiButton
      >
    </div>
    <span v-if="error" class="error" role="alert" :title="error">{{ error }}</span>
  </section>
</template>

<style scoped lang="scss">
.music-queue-widget {
  --music-ink-muted: var(
    --widget-text-secondary,
    color-mix(in srgb, currentColor 72%, transparent)
  );
  --music-active-bg: color-mix(in srgb, currentColor 14%, transparent);
  --music-accent-ink: var(--widget-text-primary, var(--ui-text-inverse));
  --music-scroll-thumb: color-mix(in srgb, currentColor 34%, transparent);
  --music-scroll-thumb-hover: color-mix(in srgb, currentColor 60%, transparent);
  --ui-button-ghost-text: currentColor;
  --ui-button-ghost-hover-text: currentColor;
  --ui-button-ghost-hover-bg: var(--music-active-bg);
  --ui-icon-button-text: currentColor;
  --ui-icon-button-hover-text: currentColor;
  --ui-icon-button-hover-bg: var(--music-active-bg);
  --music-play-size: 30px;
  --music-track-thumb-size: 30px;
  --gt-icon-button-size: 30px;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 0 8px 4px;
  color: var(--music-accent-ink);
}

header,
.queue-controls,
.empty {
  display: flex;
  align-items: center;
  gap: 8px;
}

header {
  flex: none;
  padding: 0 6px;
  height: 32px;
  cursor: grab;
  font-size: var(--ui-font-size-sm);
  strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  span {
    flex: none;
    margin-left: auto;
    color: var(--music-ink-muted);
    font-size: var(--ui-font-size-xs);
    font-variant-numeric: tabular-nums;
  }
}

footer {
  flex: 0 0 0;
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
  transition:
    flex-basis var(--ui-motion-duration-base) var(--ui-motion-ease-standard),
    opacity var(--ui-motion-duration-fast) var(--ui-motion-ease-standard);
}

.music-queue-widget:hover footer,
.controls-focused footer {
  flex-basis: var(--queue-row-height);
  opacity: 1;
  pointer-events: auto;
}

.queue-controls {
  height: var(--queue-row-height);
  border-top: 1px solid var(--music-active-bg);
  padding: 2px 6px 0 0;
}
.locate {
  margin-right: auto;
  svg {
    width: 22px;
    height: 22px;
  }
}
.empty {
  flex: 1;
  justify-content: center;
}
.error {
  font-size: var(--ui-font-size-xs);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
@media (prefers-reduced-motion: reduce) {
  footer {
    transition: none;
  }
}
</style>
