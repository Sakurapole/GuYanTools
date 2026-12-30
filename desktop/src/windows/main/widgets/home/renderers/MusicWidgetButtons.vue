<script lang="ts" setup>
import { computed, onBeforeUnmount, onDeactivated, proxyRefs, ref, useId, watch } from 'vue';
import type { MusicAudioQuality } from '@/contracts/music';
import { useElementBounding, useWindowSize } from '@vueuse/core';
import UiIconButton from '../../../components/ui/UiIconButton.vue';
import UiRange from '../../../components/ui/UiRange.vue';
import { computeContextMenuPosition } from '../../../components/ui/context_menu_position';
import MusicIcon from '../../../pages/Music/MusicIcon.vue';
import {
  qualityOptions,
  useMusicQuality,
  useMusicVolume,
} from '../../../pages/Music/useMusicControls';
import type { useMusicPlayback } from '../../../pages/Music/useMusicPlayback';
import MusicTransportButtons from './MusicTransportButtons.vue';

const props = defineProps<{
  playback: ReturnType<typeof useMusicPlayback>;
  interactive: boolean;
  compact: boolean;
}>();
const player = proxyRefs(props.playback);
const open = defineModel<boolean>('open', { required: true });
const panel = ref<'volume' | 'quality'>();
const volumeAnchor = ref<HTMLElement>();
const qualityAnchor = ref<HTMLElement>();
const qualityTriggerId = useId();
const volumePanel = ref<HTMLElement>();
const anchor = computed(() =>
  panel.value === 'volume'
    ? volumeAnchor.value
    : panel.value === 'quality'
      ? qualityAnchor.value
      : undefined
);
const bounds = useElementBounding(anchor);
const viewport = useWindowSize();
const volumeSize = { width: 44, height: 136 };
const volumePosition = computed(() => {
  const { y, vertical } = computeContextMenuPosition(
    {
      left: bounds.left.value,
      right: bounds.right.value,
      top: bounds.top.value,
      bottom: bounds.bottom.value,
    },
    volumeSize,
    { width: viewport.width.value, height: viewport.height.value },
    { vertical: 'top', gap: 6 }
  );
  const left = bounds.left.value + (bounds.width.value - volumeSize.width) / 2;
  return {
    x: Math.max(10, Math.min(left, viewport.width.value - volumeSize.width - 10)),
    y,
    vertical,
  };
});
const { isLocalSong, qualityTooltip } = useMusicQuality(player);
const { volume, volumePercent, changeVolume, toggleMute, handleVolumeWheel } = useMusicVolume(
  () => player.state,
  player.operate,
  () => {
    // A trailing wheel event can arrive after mouseleave. Keep the pending close in that case.
    if (volumeAnchor.value?.matches(':hover') || volumePanel.value?.matches(':hover')) showVolume();
  }
);
let hideTimer: ReturnType<typeof setTimeout> | undefined;
let dragging = false;

function showVolume() {
  if (!props.interactive || !player.state) return;
  clearTimeout(hideTimer);
  panel.value = 'volume';
}

function hideVolumeSoon() {
  clearTimeout(hideTimer);
  if (dragging) return;
  hideTimer = setTimeout(() => {
    if (panel.value === 'volume') panel.value = undefined;
  }, 160);
}

function closePanel() {
  panel.value = undefined;
}

function chooseQuality(quality: MusicAudioQuality) {
  closePanel();
  if (quality !== player.preferredQuality) void player.setQuality(quality);
}

function endDrag() {
  if (!dragging) return;
  dragging = false;
  if (!volumePanel.value?.matches(':hover')) hideVolumeSoon();
}

function dismissVolume(event: Event) {
  const target = event.target;
  if (
    target instanceof Node &&
    !volumePanel.value?.contains(target) &&
    !volumeAnchor.value?.contains(target)
  )
    closePanel();
}

function escapeVolume(event: KeyboardEvent) {
  if (event.key === 'Escape') closePanel();
}

watch(panel, (kind, _, cleanup) => {
  open.value = Boolean(kind);
  if (!kind) return;
  bounds.update();
  if (kind !== 'volume') return;
  window.addEventListener('pointerup', endDrag, true);
  window.addEventListener('pointercancel', endDrag, true);
  document.addEventListener('pointerdown', dismissVolume, true);
  document.addEventListener('focusin', dismissVolume, true);
  document.addEventListener('keydown', escapeVolume, true);
  cleanup(() => {
    clearTimeout(hideTimer);
    dragging = false;
    window.removeEventListener('pointerup', endDrag, true);
    window.removeEventListener('pointercancel', endDrag, true);
    document.removeEventListener('pointerdown', dismissVolume, true);
    document.removeEventListener('focusin', dismissVolume, true);
    document.removeEventListener('keydown', escapeVolume, true);
  });
});
watch([() => player.song?.ref, () => props.interactive, () => props.compact], closePanel);
onDeactivated(closePanel);
onBeforeUnmount(() => {
  clearTimeout(hideTimer);
  open.value = false;
});
</script>

<template>
  <div class="buttons" :class="{ small: compact }">
    <span
      ref="volumeAnchor"
      class="volume"
      @mouseenter="showVolume"
      @mouseleave="hideVolumeSoon"
      @focusin="showVolume"
      @wheel.stop.prevent="handleVolumeWheel"
    >
      <UiIconButton
        shape="circle"
        :title="'音量 ' + volumePercent + '%，滚轮调节，点击切换静音'"
        :aria-label="player.state?.muted ? '取消静音' : '静音'"
        :disabled="!player.state"
        @click="toggleMute"
      >
        <MusicIcon :name="volume ? 'volume' : 'mute'" />
      </UiIconButton>
    </span>
    <MusicTransportButtons
      :queue="player.queue"
      :status="player.state?.status"
      @toggle="player.toggle"
      @queue="player.changeQueue"
    />
    <span ref="qualityAnchor" class="quality">
      <UiIconButton
        shape="circle"
        :id="qualityTriggerId"
        class="music-quality-trigger"
        :title="qualityTooltip"
        :aria-label="qualityTooltip"
        aria-haspopup="menu"
        :aria-expanded="panel === 'quality'"
        :disabled="isLocalSong || player.qualitySwitching"
        @click="panel = panel === 'quality' ? undefined : 'quality'"
      >
        <MusicIcon name="wave" />
      </UiIconButton>
      <gt-menu
        v-if="panel === 'quality'"
        visible
        :x="bounds.left.value"
        :y="bounds.bottom.value + 4"
        :outside-ignore-selector="'#' + qualityTriggerId"
        aria-label="选择音质"
        @gt-close="closePanel"
      >
        <gt-menu-item
          v-for="option in qualityOptions"
          :key="option.id"
          @gt-click="chooseQuality(option.id)"
        >
          {{ option.label }}
          <span v-if="option.id === player.preferredQuality" slot="suffix">✓</span>
        </gt-menu-item>
      </gt-menu>
    </span>
    <Teleport to="body">
      <Transition name="volume-pop">
        <div
          v-if="panel === 'volume' && player.state"
          ref="volumePanel"
          class="music-widget-volume"
          :data-placement="volumePosition.vertical"
          :style="{
            top: volumePosition.y + 'px',
            left: volumePosition.x + 'px',
            width: volumeSize.width + 'px',
            height: volumeSize.height + 'px',
          }"
          @mouseenter="showVolume"
          @mouseleave="hideVolumeSoon"
          @pointerdown="dragging = true"
          @wheel.stop.prevent="handleVolumeWheel"
        >
          <span>{{ volumePercent }}%</span>
          <div class="volume-track">
            <UiRange
              class="volume-range"
              aria-label="音量"
              aria-orientation="vertical"
              :model-value="volumePercent"
              @change="changeVolume($event / 100)"
            />
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
.buttons {
  position: absolute;
  top: 0;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  gap: 14px;
  --gt-icon-button-size: 34px;
  --ui-icon-button-text: var(--ui-text-inverse);
  --ui-icon-button-hover-bg: color-mix(in srgb, var(--ui-text-inverse) 20%, transparent);
  --ui-icon-button-hover-text: var(--ui-text-inverse);
  --ui-focus-ring: 0 0 0 2px var(--ui-overlay-mask-medium), 0 0 0 4px var(--ui-text-inverse);

  &.small {
    --gt-icon-button-size: 26px;
    --music-play-size: 32px;
    gap: 2px;
    svg {
      width: 16px;
      height: 16px;
    }
  }
}
.volume,
.quality {
  display: flex;
}
.music-widget-volume {
  position: fixed;
  z-index: var(--ui-z-popover);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: var(--ui-radius-lg);
  background: var(--ui-overlay-mask-strong);
  backdrop-filter: var(--ui-backdrop-blur-lg);
  color: var(--ui-text-inverse);
  box-shadow: var(--ui-menu-shadow);
  font-size: var(--ui-font-size-xs);
  font-variant-numeric: tabular-nums;
  transform-origin: center bottom;

  &[data-placement='bottom'] {
    transform-origin: center top;
  }

  // Keep the pointer inside the panel when crossing the gap to the button.
  &::after {
    content: '';
    position: absolute;
    inset-inline: 0;
    height: 10px;
  }
  &[data-placement='top']::after {
    top: 100%;
  }
  &[data-placement='bottom']::after {
    bottom: 100%;
  }
}
.volume-pop-leave-active {
  pointer-events: none;
}
@media (prefers-reduced-motion: no-preference) {
  .volume-pop-enter-active {
    transition:
      opacity var(--ui-motion-duration-fast) var(--ui-motion-ease-standard),
      transform var(--ui-motion-duration-base) var(--ui-motion-ease-emphasized);
  }
  .volume-pop-leave-active {
    transition:
      opacity var(--ui-motion-duration-fast) var(--ui-motion-ease-exit),
      transform var(--ui-motion-duration-fast) var(--ui-motion-ease-exit);
  }
  .volume-pop-enter-from,
  .volume-pop-leave-to {
    opacity: 0;
    transform: scale(0.92, 0.72);
  }
}
.volume-track {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  width: 24px;
  height: 92px;
}
.volume-range {
  position: absolute;
  width: 92px;
  transform: rotate(-90deg);
  --gt-range-track-background: color-mix(in srgb, var(--ui-text-inverse) 30%, transparent);
  --gt-range-fill-background: var(--ui-text-inverse);
  --gt-range-thumb-background: var(--ui-text-inverse);
  --gt-range-thumb-border-color: var(--ui-text-inverse);
  --gt-range-thumb-size: 12px;
  &::part(track) {
    height: 4px;
    top: 10px;
  }
}
</style>
