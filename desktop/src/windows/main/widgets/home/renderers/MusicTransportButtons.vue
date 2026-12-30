<script lang="ts" setup>
import type { MusicQueueRequest, MusicQueueSnapshot } from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';
import MusicIcon from '../../../pages/Music/MusicIcon.vue';
import { canStep } from '../../../pages/Music/useMusicControls';
import UiIconButton from '../../../components/ui/UiIconButton.vue';

defineProps<{ queue: MusicQueueSnapshot; status?: PlaybackState['status'] }>();
const emit = defineEmits<{ queue: [request: MusicQueueRequest]; toggle: [] }>();
</script>

<template>
  <UiIconButton
    shape="circle"
    aria-label="上一首"
    :disabled="!canStep(queue, 'previous')"
    @click="emit('queue', { action: 'previous' })"
  >
    <MusicIcon name="previous" />
  </UiIconButton>
  <UiIconButton
    class="toggle"
    shape="circle"
    :aria-label="status === 'playing' ? '暂停' : '播放'"
    :disabled="queue.currentIndex < 0 || status === 'loading'"
    @click="emit('toggle')"
  >
    <MusicIcon :name="status === 'playing' ? 'pause' : 'play'" />
  </UiIconButton>
  <UiIconButton
    shape="circle"
    aria-label="下一首"
    :disabled="!canStep(queue, 'next')"
    @click="emit('queue', { action: 'next' })"
  >
    <MusicIcon name="next" />
  </UiIconButton>
</template>

<style scoped lang="scss">
.toggle {
  --gt-icon-button-size: var(--music-play-size, 40px);
  --gt-icon-button-background: var(--ui-text-inverse);
  --gt-icon-button-color: var(--ui-button-primary-text);
  --gt-icon-button-shadow: var(--ui-shadow-md);
  --ui-icon-button-hover-bg: color-mix(in srgb, var(--ui-text-inverse) 90%, transparent);
  --ui-icon-button-hover-text: var(--ui-button-primary-text);

  svg {
    width: calc(var(--music-play-size, 40px) / 2);
    height: calc(var(--music-play-size, 40px) / 2);
  }
}
</style>
