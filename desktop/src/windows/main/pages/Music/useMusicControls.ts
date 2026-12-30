import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type {
  MusicAudioQuality,
  MusicLoopMode,
  MusicQueueSnapshot,
  MusicSong,
} from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';

export const qualityOptions: { id: MusicAudioQuality; label: string; desc: string }[] = [
  { id: 'standard', label: '标准', desc: '128k · 流畅' },
  { id: 'high', label: '极高', desc: '320k · 高品质' },
  { id: 'lossless', label: '无损', desc: 'FLAC · CD 级' },
  { id: 'hires', label: 'Hi-Res', desc: '超清母带 · 支持源生效' },
];
export const qualityLabels: Record<MusicAudioQuality, string> = {
  standard: '标准',
  high: '极高',
  lossless: '无损',
  hires: 'Hi-Res',
};

export function useMusicQuality(props: {
  song: MusicSong | null;
  preferredQuality: MusicAudioQuality;
  actualQuality?: MusicAudioQuality;
}) {
  const isLocalSong = computed(() => props.song?.sourceId === 'local');
  const displayedQuality = computed(() =>
    props.song && !isLocalSong.value && props.actualQuality
      ? props.actualQuality
      : props.preferredQuality
  );
  const isQualityDowngraded = computed(
    () =>
      Boolean(props.song) &&
      !isLocalSong.value &&
      Boolean(props.actualQuality) &&
      props.actualQuality !== props.preferredQuality
  );
  const qualityTooltip = computed(() => {
    if (isLocalSong.value) return '本地文件无须切换音质';
    if (isQualityDowngraded.value && props.actualQuality)
      return `首选音质：${qualityLabels[props.preferredQuality]} · 当前实际：${qualityLabels[props.actualQuality]}`;
    return `音质：${qualityLabels[props.preferredQuality]}`;
  });
  return { isLocalSong, displayedQuality, isQualityDowngraded, qualityTooltip };
}

export const loopNames: Record<MusicLoopMode, string> = {
  off: '顺序播放',
  shuffle: '随机播放',
  all: '列表循环',
  one: '单曲循环',
};

export const nextMode: Record<MusicLoopMode, MusicLoopMode> = {
  off: 'shuffle',
  shuffle: 'one',
  one: 'off',
  all: 'off',
};

export function canStep(queue: MusicQueueSnapshot, direction: 'previous' | 'next') {
  if (!queue.items[queue.currentIndex]) return false;
  if (queue.loopMode === 'all' || queue.loopMode === 'shuffle') return true;
  return direction === 'previous'
    ? queue.currentIndex > 0
    : queue.currentIndex + 1 < queue.items.length;
}

const VOLUME_WHEEL_STEP = 0.01;
function clampVolume(value: number) {
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
}

export function useMusicVolume(
  getState: () => PlaybackState | null,
  operate: (action: () => Promise<unknown> | undefined) => void,
  openSlider: () => void
) {
  const pendingVolume = ref<number | null>(null);
  const volume = computed(
    () => pendingVolume.value ?? (getState()?.muted ? 0 : (getState()?.volume ?? 1))
  );
  const volumePercent = computed(() => Math.round(volume.value * 100));
  let pendingVolumeTimer: ReturnType<typeof setTimeout> | undefined;
  let volumeCommandSeq = 0;
  function changeVolume(rawValue: number) {
    if (!getState()) return;
    const next = clampVolume(rawValue);
    const seq = ++volumeCommandSeq;
    pendingVolume.value = next;
    clearTimeout(pendingVolumeTimer);
    pendingVolumeTimer = setTimeout(() => {
      if (seq === volumeCommandSeq) pendingVolume.value = null;
    }, 500);
    operate(async () => {
      const musicApi = window.musicApi;
      try {
        if (getState()?.muted && next > 0) await musicApi?.setMuted(false);
        await musicApi?.setVolume(next);
      } catch (error) {
        if (seq === volumeCommandSeq) {
          clearTimeout(pendingVolumeTimer);
          pendingVolume.value = null;
        }
        throw error;
      }
    });
  }

  function toggleMute() {
    if (!getState()) return;
    volumeCommandSeq += 1;
    clearTimeout(pendingVolumeTimer);
    pendingVolume.value = null;
    operate(() => window.musicApi?.setMuted(!getState()?.muted));
  }

  function handleVolumeWheel(event: WheelEvent) {
    if (!getState() || !Number.isFinite(event.deltaY) || event.deltaY === 0) return;
    openSlider();
    const delta = event.deltaY < 0 ? VOLUME_WHEEL_STEP : -VOLUME_WHEEL_STEP;
    const next = clampVolume(volume.value + delta);
    if (next !== volume.value) changeVolume(next);
  }

  watch(
    [() => getState()?.volume, () => getState()?.muted, () => getState()?.playerId],
    ([nextVolume, nextMuted, nextPlayerId], [, , prevPlayerId]) => {
      if (!getState() || nextMuted || nextPlayerId !== prevPlayerId) {
        clearTimeout(pendingVolumeTimer);
        pendingVolume.value = null;
        return;
      }
      if (pendingVolume.value === null || nextVolume === undefined) return;
      if (Math.abs(nextVolume - pendingVolume.value) < 0.005) {
        clearTimeout(pendingVolumeTimer);
        pendingVolume.value = null;
      }
    }
  );

  onBeforeUnmount(() => clearTimeout(pendingVolumeTimer));
  return { volume, volumePercent, changeVolume, toggleMute, handleVolumeWheel };
}
