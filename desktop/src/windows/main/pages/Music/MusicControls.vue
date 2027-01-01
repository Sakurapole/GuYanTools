<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type {
  MusicAudioQuality,
  MusicQueueRequest,
  MusicQueueSnapshot,
  MusicSong,
} from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';
import UiButton from '../../components/ui/UiButton.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiRange from '../../components/ui/UiRange.vue';
import MusicArtwork from './MusicArtwork.vue';
import MusicTrackList from './MusicTrackList.vue';
import MusicIcon from './MusicIcon.vue';
import { formatTime } from './useMusicPlayback';
import {
  canStep,
  loopNames,
  nextMode,
  qualityLabels,
  qualityOptions,
  useMusicQuality,
  useMusicVolume,
} from './useMusicControls';

const props = withDefaults(
  defineProps<{
    queue: MusicQueueSnapshot;
    queueOpen?: boolean;
    state: PlaybackState | null;
    song: MusicSong | null;
    duration: number;
    position: number;
    expanded: boolean;
    liked: boolean;
    canLocate?: boolean;
    canComment?: boolean;
    preferredQuality?: MusicAudioQuality;
    actualQuality?: MusicAudioQuality;
    qualitySwitching?: boolean;
  }>(),
  {
    queueOpen: false,
    canLocate: false,
    preferredQuality: 'standard',
    qualitySwitching: false,
  }
);

const emit = defineEmits<{
  queue: [request: MusicQueueRequest];
  toggle: [];
  seek: [position: number];
  command: [action: () => Promise<unknown> | undefined];
  quality: [quality: MusicAudioQuality];
  showQueue: [];
  closeQueue: [];
  queueAction: [action: 'clear' | 'shuffle' | 'save'];
  audioEffects: [];
  stage: [];
  like: [];
  comments: [];
  locate: [];
}>();

const playing = computed(() => props.state?.status === 'playing');
const { isLocalSong, displayedQuality, isQualityDowngraded, qualityTooltip } =
  useMusicQuality(props);
const { volume, volumePercent, changeVolume, toggleMute, handleVolumeWheel } = useMusicVolume(
  () => props.state,
  (action) => emit('command', action),
  () => {
    qualityMenuOpen.value = false;
    openVolumeSlider();
  }
);
const isExpanded = ref(false);
const showVolumeSlider = ref(false);
const qualityMenuOpen = ref(false);
const isPointerInsideCapsule = ref(false);
const isPointerInsideVolume = ref(false);
const isDraggingVolume = ref(false);
const capsuleRef = ref<HTMLElement>();
const volumeRef = ref<HTMLElement>();
const qualityRef = ref<HTMLElement>();
let collapseTimer: ReturnType<typeof setTimeout> | undefined;
let volumeHideTimer: ReturnType<typeof setTimeout> | undefined;

function openCapsule() {
  clearTimeout(collapseTimer);
  isExpanded.value = true;
}

function handleCapsuleMouseEnter() {
  isPointerInsideCapsule.value = true;
  openCapsule();
}

function handleCapsuleMouseLeave() {
  isPointerInsideCapsule.value = false;
  scheduleCollapse();
}

function scheduleCollapse() {
  clearTimeout(collapseTimer);
  const keepOpen = () =>
    props.queueOpen ||
    qualityMenuOpen.value ||
    isDraggingVolume.value ||
    isPointerInsideCapsule.value;
  if (keepOpen()) return;
  collapseTimer = setTimeout(() => {
    if (keepOpen()) return;
    isExpanded.value = false;
    showVolumeSlider.value = false;
  }, 150);
}

watch(
  () => props.queueOpen,
  (open) => {
    if (open) {
      qualityMenuOpen.value = false;
      showVolumeSlider.value = false;
      openCapsule();
    } else {
      scheduleCollapse();
    }
  },
  { immediate: true }
);

function handleFocusOut(event: FocusEvent) {
  if (isPointerInsideCapsule.value || isDraggingVolume.value) return;
  const next = event.relatedTarget;
  if (!(next instanceof Node) || !(event.currentTarget as HTMLElement).contains(next)) {
    scheduleCollapse();
  }
}

function openVolumeSlider() {
  clearTimeout(volumeHideTimer);
  if (qualityMenuOpen.value) return;
  openCapsule();
  showVolumeSlider.value = true;
}

function handleVolumeMouseEnter() {
  isPointerInsideVolume.value = true;
  openVolumeSlider();
}

function handleVolumeMouseLeave() {
  isPointerInsideVolume.value = false;
  scheduleHideVolumeSlider();
}

function scheduleHideVolumeSlider() {
  clearTimeout(volumeHideTimer);
  if (isDraggingVolume.value || isPointerInsideVolume.value) return;
  volumeHideTimer = setTimeout(() => {
    if (isDraggingVolume.value || isPointerInsideVolume.value) return;
    showVolumeSlider.value = false;
  }, 180);
}

function handleVolumeFocusOut(event: FocusEvent) {
  if (isPointerInsideVolume.value || isDraggingVolume.value) return;
  const next = event.relatedTarget;
  if (!(next instanceof Node) || !volumeRef.value?.contains(next)) {
    scheduleHideVolumeSlider();
  }
}

function stopVolumeDrag(event: PointerEvent) {
  isDraggingVolume.value = false;
  window.removeEventListener('pointerup', stopVolumeDrag);
  window.removeEventListener('pointercancel', stopVolumeDrag);
  const target = event.target;
  const insideVolume = target instanceof Node && Boolean(volumeRef.value?.contains(target));
  const insideCapsule = target instanceof Node && Boolean(capsuleRef.value?.contains(target));
  if (!isPointerInsideVolume.value && !insideVolume) {
    scheduleHideVolumeSlider();
  }
  if (!isPointerInsideCapsule.value && !insideCapsule) {
    scheduleCollapse();
  }
}

function startVolumeDrag() {
  if (!props.state) return;
  isDraggingVolume.value = true;
  clearTimeout(collapseTimer);
  clearTimeout(volumeHideTimer);
  window.addEventListener('pointerup', stopVolumeDrag);
  window.addEventListener('pointercancel', stopVolumeDrag);
}

function toggleQualityMenu() {
  if (isLocalSong.value || props.qualitySwitching) return;
  openCapsule();
  const nextOpen = !qualityMenuOpen.value;
  qualityMenuOpen.value = nextOpen;
  if (nextOpen) {
    clearTimeout(volumeHideTimer);
    showVolumeSlider.value = false;
  }
}

function selectQuality(quality: MusicAudioQuality) {
  qualityMenuOpen.value = false;
  if (quality !== props.preferredQuality) emit('quality', quality);
  if (!isPointerInsideCapsule.value) scheduleCollapse();
}

function handlePointerDown(event: PointerEvent) {
  const target = event.target;
  if (props.queueOpen && target instanceof Node && !capsuleRef.value?.contains(target)) {
    emit('closeQueue');
  }
  if (!qualityMenuOpen.value) return;
  if (!(target instanceof Node) || !qualityRef.value?.contains(target)) {
    qualityMenuOpen.value = false;
    if (!isPointerInsideCapsule.value) scheduleCollapse();
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && qualityMenuOpen.value) {
    event.stopPropagation();
    qualityMenuOpen.value = false;
    if (!isPointerInsideCapsule.value) scheduleCollapse();
  }
}

const trackSubtitle = computed(() => {
  if (props.state?.status === 'loading') return '正在载入…';
  if (!props.song) return '等待播放';
  return props.song.artists.map((artist) => artist.name).join('、') || '本地音乐';
});

onMounted(() => {
  document.addEventListener('pointerdown', handlePointerDown);
  document.addEventListener('keydown', handleKeydown);
});
onBeforeUnmount(() => {
  clearTimeout(collapseTimer);
  clearTimeout(volumeHideTimer);
  window.removeEventListener('pointerup', stopVolumeDrag);
  window.removeEventListener('pointercancel', stopVolumeDrag);
  document.removeEventListener('pointerdown', handlePointerDown);
  document.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
  <footer
    ref="capsuleRef"
    class="capsule-player"
    :class="{ 'capsule-player--expanded': isExpanded, 'capsule-player--queue': queueOpen }"
    aria-label="悬浮胶囊播放器"
    @mouseenter="handleCapsuleMouseEnter"
    @mouseleave="handleCapsuleMouseLeave"
    @focusin="openCapsule"
    @focusout="handleFocusOut"
  >
    <Transition name="queue-slide">
      <section v-if="queueOpen" class="capsule-queue" aria-label="播放队列" @wheel.stop>
        <header>
          <strong>播放队列</strong>
          <span>{{ queue.items.length }} 首</span>
          <UiButton
            size="sm"
            variant="ghost"
            :disabled="queue.items.length < 2"
            @click="emit('queueAction', 'shuffle')"
            >打乱</UiButton
          >
          <UiButton
            size="sm"
            variant="ghost"
            :disabled="!queue.items.length"
            @click="emit('queueAction', 'save')"
            >存歌单</UiButton
          >
          <UiButton
            size="sm"
            variant="ghost"
            :disabled="!queue.items.length"
            @click="emit('queueAction', 'clear')"
            >清空</UiButton
          >
          <UiIconButton
            size="sm"
            aria-label="收起播放队列"
            title="收起播放队列"
            @click="emit('closeQueue')"
          >
            <MusicIcon name="close" />
          </UiIconButton>
        </header>
        <MusicTrackList
          v-if="queue.items.length"
          :items="queue.items"
          :current-index="queue.currentIndex"
          label="当前播放列表"
          @play="emit('queue', { action: 'play', index: $event })"
        >
          <template #actions="{ index }">
            <UiIconButton
              size="sm"
              aria-label="移出队列"
              title="移出队列"
              @click="emit('queue', { action: 'remove', index })"
            >
              <MusicIcon name="close" />
            </UiIconButton>
          </template>
        </MusicTrackList>
        <p v-else>队列为空</p>
      </section>
    </Transition>

    <div class="capsule-left" :aria-hidden="!isExpanded">
      <div
        class="capsule-cover"
        :class="{ 'capsule-cover--spinning': playing }"
        role="button"
        tabindex="0"
        :aria-label="expanded ? '返回书库画布' : '打开沉浸舞台'"
        :title="expanded ? '返回书库画布' : '打开沉浸舞台'"
        @click="emit('stage')"
        @keydown.enter.prevent="emit('stage')"
        @keydown.space.prevent="emit('stage')"
      >
        <MusicArtwork :seed="song?.ref || 'favorites'" :url="song?.coverUrl" />
      </div>

      <UiIconButton
        class="capsule-play-btn"
        shape="circle"
        size="md"
        :title="playing ? '暂停' : '播放'"
        :aria-label="playing ? '暂停' : '播放'"
        :disabled="!song || state?.status === 'loading'"
        @click="emit('toggle')"
      >
        <MusicIcon :name="playing ? 'pause' : 'play'" />
      </UiIconButton>

      <div class="capsule-step-controls">
        <UiIconButton
          size="sm"
          title="上一首"
          aria-label="上一首"
          :disabled="!song || !canStep(queue, 'previous')"
          @click="emit('queue', { action: 'previous' })"
        >
          <MusicIcon name="previous" />
        </UiIconButton>
        <UiIconButton
          size="sm"
          title="下一首"
          aria-label="下一首"
          :disabled="!song || !canStep(queue, 'next')"
          @click="emit('queue', { action: 'next' })"
        >
          <MusicIcon name="next" />
        </UiIconButton>
      </div>
    </div>

    <div class="capsule-center">
      <div class="capsule-track-head" :aria-hidden="!isExpanded">
        <strong class="capsule-title">{{ song?.title || '尚未选择歌曲' }}</strong>
        <span class="capsule-artist">{{ trackSubtitle }}</span>
      </div>

      <div class="capsule-timeline">
        <span class="capsule-time">{{ formatTime(position) }}</span>
        <UiRange
          class="capsule-range"
          aria-label="播放进度"
          :model-value="position"
          :max="duration || 1"
          :step="0.1"
          :disabled="!state?.seekable"
          @change="emit('seek', $event)"
        />
        <span class="capsule-time">{{ formatTime(duration) }}</span>
      </div>
    </div>

    <div class="capsule-right" :aria-hidden="!isExpanded">
      <UiIconButton
        v-if="canLocate && song"
        class="capsule-locate-btn"
        size="sm"
        title="定位到当前播放卡片"
        aria-label="定位到当前播放卡片"
        @click="emit('locate')"
      >
        <MusicIcon name="locate" />
      </UiIconButton>

      <UiIconButton
        v-if="song"
        size="sm"
        :active="liked"
        :title="liked ? '取消喜欢' : '喜欢'"
        :aria-label="liked ? '取消喜欢当前歌曲' : '喜欢当前歌曲'"
        @click="emit('like')"
      >
        <MusicIcon :name="liked ? 'liked' : 'heart'" />
      </UiIconButton>

      <UiIconButton
        v-if="canComment && song"
        size="sm"
        title="歌曲评论"
        aria-label="查看当前歌曲评论"
        @click="emit('comments')"
      >
        <MusicIcon name="comment" />
      </UiIconButton>

      <div
        ref="volumeRef"
        class="capsule-volume"
        @mouseenter="handleVolumeMouseEnter"
        @mouseleave="handleVolumeMouseLeave"
        @focusin="openVolumeSlider"
        @focusout="handleVolumeFocusOut"
        @wheel.prevent.stop="handleVolumeWheel"
      >
        <UiIconButton
          size="sm"
          :title="state?.muted ? '取消静音' : '静音'"
          aria-label="切换静音"
          :disabled="!state"
          @click="toggleMute"
        >
          <MusicIcon :name="volume ? 'volume' : 'mute'" />
        </UiIconButton>
        <div
          v-if="showVolumeSlider && state"
          class="capsule-volume-popover"
          @mouseenter="handleVolumeMouseEnter"
          @pointerdown="startVolumeDrag"
          @click.stop
        >
          <span class="capsule-volume-value" aria-hidden="true">{{ volumePercent }}%</span>
          <div class="capsule-volume-slider-wrap">
            <UiRange
              class="capsule-volume-range"
              aria-label="音量"
              aria-orientation="vertical"
              :model-value="volume"
              :min="0"
              :max="1"
              :step="0.01"
              @change="changeVolume"
            />
          </div>
        </div>
      </div>

      <UiIconButton
        size="sm"
        :title="loopNames[queue.loopMode]"
        :aria-label="loopNames[queue.loopMode]"
        :active="queue.loopMode !== 'off'"
        @click="
          emit('queue', {
            action: 'loop',
            mode: queue.loopMode === 'one' ? 'all' : nextMode[queue.loopMode],
          })
        "
      >
        <MusicIcon :name="queue.loopMode === 'shuffle' ? 'shuffle' : 'repeat'" /><sup
          v-if="queue.loopMode === 'one'"
          class="loop-one"
          >1</sup
        >
      </UiIconButton>

      <div ref="qualityRef" class="capsule-quality">
        <UiButton
          class="capsule-quality-btn"
          size="sm"
          variant="ghost"
          :disabled="isLocalSong || qualitySwitching"
          :aria-label="qualityTooltip"
          :aria-expanded="qualityMenuOpen"
          aria-haspopup="menu"
          :title="qualityTooltip"
          @click="toggleQualityMenu"
        >
          {{ qualityLabels[displayedQuality] }}
        </UiButton>
        <div
          v-if="qualityMenuOpen"
          class="capsule-quality-popover"
          role="menu"
          aria-label="选择音质"
          @click.stop
        >
          <UiButton
            v-for="option in qualityOptions"
            :key="option.id"
            class="capsule-quality-option"
            :class="{ 'is-selected': option.id === preferredQuality }"
            size="sm"
            variant="ghost"
            block
            role="menuitemradio"
            :aria-checked="option.id === preferredQuality"
            @click="selectQuality(option.id)"
          >
            <span class="quality-option-inner">
              <span class="quality-option-copy">
                <strong>{{ option.label }}</strong>
                <small>{{ option.desc }}</small>
              </span>
              <MusicIcon
                v-if="option.id === preferredQuality"
                name="check"
                class="quality-option-check"
              />
            </span>
          </UiButton>
          <p v-if="isQualityDowngraded && actualQuality" class="capsule-quality-note">
            当前曲目实际播放：{{ qualityLabels[actualQuality] }}
          </p>
        </div>
      </div>

      <UiIconButton
        size="sm"
        aria-label="音频效果器"
        title="音频效果器"
        @click="emit('audioEffects')"
      >
        <MusicIcon name="sliders" />
      </UiIconButton>

      <UiIconButton
        size="sm"
        :active="queueOpen"
        :aria-expanded="queueOpen"
        :aria-label="queueOpen ? '隐藏播放队列' : '显示播放队列'"
        title="播放队列"
        @click="emit('showQueue')"
      >
        <MusicIcon name="queue" />
      </UiIconButton>
    </div>
  </footer>
</template>

<style scoped lang="scss">
.capsule-player {
  --capsule-bg: var(
    --music-surface-elevated,
    color-mix(in srgb, var(--theme-surface) 64%, transparent)
  );
  --capsule-popover-bg: var(
    --music-surface-strong,
    color-mix(in srgb, var(--theme-surface) 82%, transparent)
  );
  --capsule-border: var(--music-border, var(--theme-border));
  --capsule-text: var(--music-ink, var(--ui-text-primary));
  --capsule-muted: var(--music-ink-secondary, var(--ui-text-secondary));
  --capsule-play-bg: var(--music-button-primary-bg, var(--ui-button-primary-bg));
  --capsule-play-hover-bg: var(--music-button-primary-hover-bg, var(--ui-button-primary-hover-bg));
  --capsule-play-fg: var(--music-button-primary-text, var(--ui-button-primary-text));

  position: absolute;
  bottom: 16px;
  left: 50%;
  z-index: 16;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0;
  width: 268px;
  height: 40px;
  padding: 0 18px;
  box-sizing: border-box;
  border-radius: 999px;
  border: 1px solid var(--capsule-border);
  background: var(--capsule-bg);
  color: var(--capsule-text);
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  box-shadow: var(--music-panel-shadow, var(--ui-panel-shadow));
  transform: translateX(-50%);
  transition:
    width 340ms cubic-bezier(0.22, 1, 0.36, 1),
    height 340ms cubic-bezier(0.22, 1, 0.36, 1),
    padding 340ms cubic-bezier(0.22, 1, 0.36, 1),
    gap 340ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 240ms ease,
    border-color 240ms ease,
    box-shadow 240ms ease,
    color 220ms ease;
}

.capsule-player--expanded {
  width: min(696px, calc(100% - 128px));
  height: 60px;
  padding: 0 14px;
  gap: 12px;
  border-color: var(--music-border-accent-soft, var(--capsule-border));
  box-shadow: var(--music-panel-shadow-hover, var(--ui-panel-shadow-hover));
}

.capsule-left,
.capsule-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  max-width: 0;
  opacity: 0;
  overflow: hidden;
  pointer-events: none;
  transform: scale(0.9);
  transition:
    max-width 320ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 220ms ease,
    transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
}

.capsule-player--expanded .capsule-left {
  max-width: 156px;
  opacity: 1;
  pointer-events: auto;
  transform: scale(1);
}

.capsule-player--expanded .capsule-right {
  max-width: 316px;
  opacity: 1;
  overflow: visible;
  pointer-events: auto;
  transform: scale(1);
}

.capsule-cover {
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  overflow: hidden;
  border: 1px solid var(--capsule-border);
  cursor: pointer;
  animation: capsule-spin 22s linear infinite paused;
  transition: transform 160ms ease;
}

.capsule-cover--spinning {
  border-color: var(--music-border-accent, var(--capsule-border));
  animation-play-state: running;
}

.capsule-cover:hover {
  transform: scale(1.06);
}

@keyframes capsule-spin {
  to {
    transform: rotate(360deg);
  }
}

.capsule-play-btn {
  --gt-icon-button-size: 36px;
  --gt-icon-button-background: var(--capsule-play-bg);
  --gt-icon-button-color: var(--capsule-play-fg);
  --gt-icon-button-border-color: var(--music-button-primary-border, transparent);
  --ui-icon-button-hover-bg: var(--capsule-play-hover-bg);
  --ui-icon-button-hover-text: var(--capsule-play-fg);
  backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  box-shadow: var(--music-button-primary-shadow, 0 4px 14px rgba(0, 0, 0, 0.24));
}

.capsule-step-controls {
  display: flex;
  align-items: center;
  gap: 2px;
}

.capsule-step-controls gt-icon-button,
.capsule-right gt-icon-button {
  --gt-icon-button-size: 28px;
  --gt-icon-button-color: var(--capsule-muted);
  --ui-icon-button-hover-bg: var(--music-hover-bg, var(--ui-icon-button-hover-bg));
  --ui-icon-button-hover-text: var(--capsule-text);
}

.capsule-right gt-icon-button[active] {
  --gt-icon-button-color: var(--music-accent-ink, var(--primary-color));
  --gt-icon-button-background: var(--music-active-bg, transparent);
}

.capsule-center {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 0;
  transition: gap 260ms ease;
}

.capsule-player--expanded .capsule-center {
  gap: 3px;
}

.capsule-track-head {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 6px;
  max-height: 0;
  opacity: 0;
  overflow: hidden;
  transition:
    max-height 260ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 200ms ease;
}

.capsule-player--expanded .capsule-track-head {
  max-height: 22px;
  opacity: 1;
}

.capsule-title,
.capsule-artist {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.capsule-title {
  font-size: 12.5px;
  font-weight: 650;
  color: var(--capsule-text);
}

.capsule-artist {
  font-size: 11px;
  color: var(--capsule-muted);
}

.capsule-timeline {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
}

.capsule-time {
  flex: 0 0 auto;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--capsule-muted);
  letter-spacing: 0.02em;
}

.capsule-range {
  flex: 1 1 auto;
  min-width: 0;
  --gt-range-track-background: var(--music-range-track, var(--gt-range-track-background));
  --gt-range-fill-background: var(--music-range-fill, var(--primary-color));
  --gt-range-thumb-background: var(--music-range-thumb, var(--primary-color));
  --gt-range-thumb-border-color: var(--music-range-thumb-border, var(--theme-surface));
  --gt-range-thumb-size: 10px;
  --gt-range-thumb-shadow: var(--music-range-thumb-shadow, none);
}

.capsule-range::part(track) {
  height: 3.5px;
  top: 10.25px;
}

.capsule-volume {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.capsule-volume-popover {
  position: absolute;
  bottom: calc(100% + 12px);
  left: 50%;
  z-index: 19;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 42px;
  padding: 8px 4px 10px;
  border-radius: 18px;
  background: var(--capsule-popover-bg);
  border: 1px solid var(--capsule-border);
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  box-shadow: var(--music-popover-shadow, var(--ui-panel-shadow));
  transform: translateX(-50%);
}

/* Hover bridge between volume trigger and floating popover. */
.capsule-volume-popover::after {
  content: '';
  position: absolute;
  top: 100%;
  left: -8px;
  right: -8px;
  height: 16px;
}

.capsule-volume-value {
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  color: var(--capsule-muted);
  user-select: none;
}

.capsule-volume-slider-wrap {
  position: relative;
  width: 24px;
  height: 92px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.capsule-volume-range {
  position: absolute;
  width: 92px;
  height: 24px;
  transform: rotate(-90deg);
  transform-origin: center;
  --gt-range-track-background: var(--music-range-track, var(--gt-range-track-background));
  --gt-range-fill-background: var(--music-range-fill, var(--primary-color));
  --gt-range-thumb-background: var(--music-range-thumb, var(--primary-color));
  --gt-range-thumb-border-color: var(--music-range-thumb-border, var(--theme-surface));
  --gt-range-thumb-size: 11px;
  --gt-range-thumb-shadow: var(--music-range-thumb-shadow, none);
}

.capsule-volume-range::part(track) {
  height: 4px;
  top: 10px;
}

.capsule-quality {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.capsule-quality-btn {
  --ui-control-height-sm: 24px;
  --ui-control-padding-x-sm: 7px;
  --ui-radius-sm: 7px;
  --ui-font-size-sm: 11px;
  --ui-button-ghost-bg: var(
    --music-button-secondary-bg,
    color-mix(in srgb, var(--capsule-text) 8%, transparent)
  );
  --ui-button-ghost-hover-bg: var(
    --music-button-secondary-hover-bg,
    color-mix(in srgb, var(--capsule-text) 16%, transparent)
  );
  --ui-button-ghost-text: var(--capsule-text);
  --ui-button-ghost-hover-text: var(--capsule-text);
  backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, var(--music-acrylic-filter));
}

.capsule-quality-popover {
  position: absolute;
  bottom: calc(100% + 12px);
  right: -8px;
  z-index: 19;
  display: grid;
  gap: 2px;
  width: 188px;
  padding: 6px;
  border-radius: 14px;
  border: 1px solid var(--capsule-border);
  background: var(--capsule-popover-bg);
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  box-shadow: var(--music-popover-shadow, var(--ui-panel-shadow));
}

.capsule-quality-option {
  --ui-control-height-sm: auto;
  --ui-control-padding-x-sm: 10px;
  --ui-radius-sm: 9px;
  --gt-button-justify-content: stretch;
  --gt-button-label-flex: 1 1 auto;
  --ui-button-ghost-text: var(--capsule-text);
  --ui-button-ghost-hover-bg: var(
    --music-select-option-hover,
    color-mix(in srgb, var(--gt-color-primary) 14%, transparent)
  );
  --ui-button-ghost-hover-text: var(--capsule-text);
}

.capsule-quality-option.is-selected {
  --ui-button-ghost-bg: var(
    --music-select-option-selected,
    color-mix(in srgb, var(--gt-color-primary) 18%, transparent)
  );
}

.capsule-quality-option::part(base) {
  padding-block: 7px;
}

.quality-option-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  text-align: left;
}

.quality-option-copy {
  display: grid;
  gap: 1px;
  min-width: 0;

  strong {
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.3;
  }

  small {
    font-size: 10.5px;
    font-weight: 400;
    color: var(--capsule-muted);
    line-height: 1.2;
  }
}

.quality-option-check {
  flex: 0 0 auto;
  color: var(--music-accent-ink, var(--gt-color-primary));
}

.capsule-quality-note {
  margin: 2px 4px 2px;
  padding-top: 6px;
  border-top: 1px solid var(--capsule-border);
  font-size: 10.5px;
  line-height: 1.3;
  color: var(--capsule-muted);
}

.capsule-player--queue {
  --queue-surface: var(
    --music-surface-strong,
    color-mix(in srgb, var(--theme-surface) 82%, transparent)
  );
  border-radius: 0 0 20px 20px;
  background: var(--queue-surface);
}
.capsule-queue {
  position: absolute;
  bottom: calc(100% + 1px);
  inset-inline: -1px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  height: min(340px, 48cqh);
  padding: 10px 12px 6px;
  box-sizing: border-box;
  border: 1px solid var(--capsule-border);
  border-bottom: 0;
  border-radius: 20px 20px 0 0;
  background: var(--queue-surface);
  color: var(--capsule-text);
  box-shadow: var(--music-popover-shadow, var(--ui-panel-shadow));
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding-left: 6px;
  }
  header span {
    color: var(--capsule-muted);
    font-size: 12px;
    margin-right: auto;
  }
  p {
    margin: auto;
    color: var(--capsule-muted);
  }
}
.queue-slide-enter-active,
.queue-slide-leave-active {
  clip-path: inset(0);
  transition:
    clip-path 200ms ease,
    opacity 180ms ease;
}
.queue-slide-enter-from,
.queue-slide-leave-to {
  clip-path: inset(100% 0 0);
  opacity: 0;
}
.loop-one {
  font-size: 9px;
  margin-left: 1px;
  color: var(--music-accent-ink, var(--primary-color));
}

@container (max-width: 640px) {
  .capsule-player--expanded {
    width: calc(100% - 24px);
    padding: 0 10px;
    gap: 8px;
  }
  .capsule-step-controls {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .queue-slide-enter-active,
  .queue-slide-leave-active,
  .capsule-player,
  .capsule-left,
  .capsule-right,
  .capsule-track-head,
  .capsule-cover {
    transition: none;
    animation: none;
  }
}
</style>
