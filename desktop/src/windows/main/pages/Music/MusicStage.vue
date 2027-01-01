<script lang="ts" setup>
import {
  computed,
  inject,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type { MusicAnalysisFrame, MusicLyrics, MusicSong } from '@/contracts/music';
import type { MusicVisualizerContext, MusicVisualizerSetting } from '@/contracts/music_visualizer';
import type { PlaybackState } from '@/contracts/plugin_media';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSliderField from '../../components/ui/UiSliderField.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import { DEFAULT_MUSIC_VISUALIZER_ID, musicVisualizers } from '../../music/visualizers';
import { findActiveLineIndex } from '../../music/visualizers/shared/lyrics';
import MusicIcon from './MusicIcon.vue';
import { playbackTime } from './useMusicPlayback';
import { requestMusicLyrics } from './useMusicLyrics';
import { MUSIC_THEME_KEY } from './useMusicTheme';

const STORAGE_KEY = 'music.visualizer.v1';
const SETTINGS_STORAGE_PREFIX = 'music.visualizer.settings.v1.';

const props = defineProps<{
  song: MusicSong | null;
  canComment?: boolean;
  state: PlaybackState | null;
  expanded: boolean;
  duration: number;
  preview: boolean;
}>();
const emit = defineEmits<{
  expand: [];
  seek: [seconds: number];
  audioEffects: [];
  comments: [];
  openThemePopover: [anchor: HTMLElement];
  regenerateTheme: [];
}>();
const musicTheme = inject(MUSIC_THEME_KEY, null);
const host = ref<HTMLElement>();
const active = ref(false);
const lyrics = shallowRef<MusicLyrics | null>(null);
const status = ref('');
const selected = ref(DEFAULT_MUSIC_VISUALIZER_ID);
const modes = musicVisualizers.list().map(({ id, label }) => ({ value: id, label }));
const settingsOpen = ref(false);
const settingsTriggerRef = ref<HTMLElement>();
const settingsPopoverRef = ref<HTMLElement>();
const popoverStyle = ref<Record<string, string>>({});
const visualizerSettings = ref<Record<string, unknown>>({});
const changes = new Set<() => void>();
const times = new Set<(time: number) => void>();
let audio: MusicAnalysisFrame | null = null;
let cleanup: (() => void) | undefined;
let releaseAnalysis: (() => void) | undefined;
const lines = computed(() => lyrics.value?.lines ?? []);
const current = ref(-1);
const clock = () => playbackTime(props.state);

const activeDefinition = computed(() => musicVisualizers.get(selected.value));
const activeSettings = computed<readonly MusicVisualizerSetting[]>(
  () => activeDefinition.value?.settings ?? []
);
const visibleSettings = computed(() =>
  activeSettings.value.filter((setting) => {
    if (!setting.visibleWhen) return true;
    return visualizerSettings.value[setting.visibleWhen.key] === setting.visibleWhen.value;
  })
);
const showTrackPill = computed(() => {
  if (selected.value === 'lyrics' && props.song && !status.value) {
    return false;
  }
  return Boolean(props.song || status.value);
});

function buildDefaultSettings(
  definitions: readonly MusicVisualizerSetting[]
): Record<string, unknown> {
  const defaults: Record<string, unknown> = {};
  for (const item of definitions) {
    defaults[item.key] = item.defaultValue;
  }
  return defaults;
}

function loadSettingsFor(modeId: string): Record<string, unknown> {
  const definitions = musicVisualizers.get(modeId)?.settings ?? [];
  const merged = buildDefaultSettings(definitions);
  if (!definitions.length) return merged;
  try {
    const raw = localStorage.getItem(`${SETTINGS_STORAGE_PREFIX}${modeId}`);
    if (!raw) return merged;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      for (const item of definitions) {
        if (item.key in record) {
          merged[item.key] = record[item.key];
        }
      }
    }
  } catch {
    return merged;
  }
  return merged;
}

function persistSettings(modeId: string, value: Record<string, unknown>) {
  try {
    localStorage.setItem(`${SETTINGS_STORAGE_PREFIX}${modeId}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota or sandbox errors.
  }
}

function updateSetting(key: string, value: unknown) {
  visualizerSettings.value = {
    ...visualizerSettings.value,
    [key]: value,
  };
  persistSettings(selected.value, visualizerSettings.value);
  notifyChange();
}

function resetActiveSettings() {
  const defaults = buildDefaultSettings(activeSettings.value);
  visualizerSettings.value = defaults;
  persistSettings(selected.value, defaults);
  notifyChange();
}

function getStringSetting(setting: MusicVisualizerSetting): string {
  const value = visualizerSettings.value[setting.key];
  return typeof value === 'string' ? value : String(setting.defaultValue);
}

function getNumberSetting(setting: MusicVisualizerSetting): number {
  const value = visualizerSettings.value[setting.key];
  return typeof value === 'number' && Number.isFinite(value) ? value : Number(setting.defaultValue);
}

function getBooleanSetting(setting: MusicVisualizerSetting): boolean {
  const value = visualizerSettings.value[setting.key];
  return typeof value === 'boolean' ? value : Boolean(setting.defaultValue);
}

function formatSliderValue(setting: Extract<MusicVisualizerSetting, { type: 'number' }>): string {
  const value = getNumberSetting(setting);
  const formatted = Number.isInteger(setting.step) ? String(value) : value.toFixed(1);
  return setting.unit ? `${formatted}${setting.unit}` : formatted;
}

function updatePopoverPosition() {
  const trigger = settingsTriggerRef.value;
  if (!trigger || !settingsOpen.value) return;
  const rect = trigger.getBoundingClientRect();
  const panelWidth = settingsPopoverRef.value?.offsetWidth || 264;
  const panelHeight = settingsPopoverRef.value?.offsetHeight || 220;
  const margin = 12;
  const gap = 8;

  let left = rect.right - panelWidth;
  left = Math.max(margin, Math.min(window.innerWidth - panelWidth - margin, left));

  let top = rect.bottom + gap;
  if (top + panelHeight + margin > window.innerHeight && rect.top - gap - panelHeight >= margin) {
    top = rect.top - gap - panelHeight;
  }

  popoverStyle.value = {
    top: `${Math.round(top)}px`,
    left: `${Math.round(left)}px`,
    width: `${panelWidth}px`,
  };
}

function toggleSettings() {
  settingsOpen.value = !settingsOpen.value;
}

function handleDocumentPointerDown(event: PointerEvent) {
  if (!settingsOpen.value) return;
  const target = event.target as Node | null;
  if (!target) return;
  if (settingsTriggerRef.value?.contains(target) || settingsPopoverRef.value?.contains(target)) {
    return;
  }
  // Keep popover open when interacting with a teleported gt-select dropdown menu.
  if (
    target instanceof Element &&
    target.closest('.gt-select-menu, [data-gt-overlay], gt-select')
  ) {
    return;
  }
  settingsOpen.value = false;
}

function handleDocumentKeydown(event: KeyboardEvent) {
  if (settingsOpen.value && event.key === 'Escape') {
    settingsOpen.value = false;
  }
}

watch(settingsOpen, async (open) => {
  if (open) {
    await nextTick();
    updatePopoverPosition();
    window.addEventListener('resize', updatePopoverPosition);
    window.addEventListener('scroll', updatePopoverPosition, true);
    document.addEventListener('pointerdown', handleDocumentPointerDown);
    document.addEventListener('keydown', handleDocumentKeydown);
  } else {
    window.removeEventListener('resize', updatePopoverPosition);
    window.removeEventListener('scroll', updatePopoverPosition, true);
    document.removeEventListener('pointerdown', handleDocumentPointerDown);
    document.removeEventListener('keydown', handleDocumentKeydown);
  }
});

const activeLineText = computed(() =>
  current.value >= 0 ? (lines.value[current.value]?.fullText ?? '') : ''
);
const artistText = computed(() =>
  props.song ? props.song.artists.map((artist) => artist.name).join('、') || '本地音乐' : ''
);

const context: MusicVisualizerContext = {
  get song() {
    return props.song;
  },
  get lines() {
    return lines.value;
  },
  staticMode: false,
  staticLineIndex: null,
  lyricTime: { get: clock },
  audio: {
    getPower: () => audio?.power ?? 0,
    getBands: () => audio?.bands ?? { bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0 },
    getSpectrum: () => audio?.spectrum ?? null,
  },
  getDuration: () => props.duration,
  getLineIndex: () => findActiveLineIndex(lines.value, clock()),
  isPaused: () => !active.value || props.state?.status !== 'playing',
  getSettings: () => ({ ...visualizerSettings.value }),
  getTheme: () => musicTheme?.visualizerThemeSnapshot.value ?? null,
  seek: (seconds: number) => emit('seek', seconds),
  onChange(listener) {
    changes.add(listener);
    return () => changes.delete(listener);
  },
  onLyricTime(listener) {
    times.add(listener);
    return () => times.delete(listener);
  },
};

function notifyChange() {
  changes.forEach((listener) => listener());
}

function syncTime() {
  const time = clock();
  current.value = findActiveLineIndex(lines.value, time);
  times.forEach((listener) => listener(time));
}

watch(
  () => props.song?.ref,
  async (_, __, onCleanup) => {
    audio = null;
    lyrics.value = null;
    current.value = -1;
    const song = props.song;
    if (!song || song.sourceId === 'local') {
      status.value = '';
      notifyChange();
      return;
    }
    let canceled = false;
    onCleanup(() => {
      canceled = true;
    });
    status.value = '正在加载歌词…';
    notifyChange();
    try {
      const result = await requestMusicLyrics(song);
      if (canceled) return;
      lyrics.value = result ?? null;
      status.value = result?.isPureMusic ? '纯音乐' : result?.lines.length ? '' : '暂无歌词';
      notifyChange();
    } catch {
      if (!canceled) {
        status.value = '歌词加载失败';
        notifyChange();
      }
    }
  },
  { immediate: true }
);

watch([() => props.state, lines], syncTime, { immediate: true });
watch([() => props.state?.status, lines, () => props.song?.ref], notifyChange);
watch(() => musicTheme?.visualizerThemeSnapshot.value, notifyChange);
watch(selected, (mode) => {
  localStorage.setItem(STORAGE_KEY, mode);
  settingsOpen.value = false;
  visualizerSettings.value = loadSettingsFor(mode);
});

function mount() {
  cleanup?.();
  cleanup = undefined;
  if (!active.value || !host.value) return;
  cleanup = musicVisualizers.get(selected.value)?.mount(host.value, context) || undefined;
}

// Only remount when switching visualizer mode; song/lyric changes update in place via onChange.
watch(selected, mount, { flush: 'post' });

function activate() {
  if (active.value) return;
  active.value = true;
  releaseAnalysis = window.musicApi?.onAnalysis((frame) => {
    audio = frame;
  });
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved && musicVisualizers.get(saved)) {
    selected.value = saved;
  } else {
    selected.value = DEFAULT_MUSIC_VISUALIZER_ID;
    localStorage.setItem(STORAGE_KEY, DEFAULT_MUSIC_VISUALIZER_ID);
  }
  visualizerSettings.value = loadSettingsFor(selected.value);
  mount();
}

function deactivate() {
  active.value = false;
  settingsOpen.value = false;
  window.removeEventListener('resize', updatePopoverPosition);
  window.removeEventListener('scroll', updatePopoverPosition, true);
  document.removeEventListener('pointerdown', handleDocumentPointerDown);
  document.removeEventListener('keydown', handleDocumentKeydown);
  cleanup?.();
  cleanup = undefined;
  releaseAnalysis?.();
  releaseAnalysis = undefined;
}

onMounted(activate);
onActivated(activate);
onDeactivated(deactivate);
onBeforeUnmount(deactivate);
</script>

<template>
  <section class="stage" aria-label="正在播放">
    <div ref="host" class="visualizer" />
    <header class="stage-header">
      <div class="header-group header-group--left">
        <UiSelect v-model="selected" :options="modes" size="sm" aria-label="播放效果" />
        <div v-if="showTrackPill" class="track-pill">
          <strong>{{ song?.title || '等待播放' }}<small v-if="preview">试听</small></strong>
          <span v-if="artistText" class="track-pill__meta">{{ artistText }}</span>
          <span v-if="status" class="track-pill__status">{{ status }}</span>
        </div>
      </div>
      <div class="header-group header-group--right">
        <UiIconButton
          v-if="canComment && song"
          class="stage-btn"
          aria-label="查看歌曲评论"
          title="歌曲评论"
          @click="emit('comments')"
        >
          <MusicIcon name="comment" />
        </UiIconButton>
        <UiIconButton
          v-if="musicTheme"
          class="stage-btn"
          :active="musicTheme.enabled.value"
          :aria-label="`封面主题配色（当前：${musicTheme.displayName.value}）`"
          :title="`封面主题配色（当前：${musicTheme.displayName.value}）`"
          @click="emit('openThemePopover', $event.currentTarget as HTMLElement)"
        >
          <MusicIcon name="palette" />
        </UiIconButton>
        <div v-if="activeSettings.length > 0" ref="settingsTriggerRef" class="settings-trigger">
          <UiIconButton
            class="stage-btn"
            aria-label="歌词样式设置"
            title="歌词样式设置"
            :aria-expanded="settingsOpen"
            @click="toggleSettings"
          >
            <MusicIcon name="settings" />
          </UiIconButton>
        </div>
        <UiIconButton
          class="stage-btn"
          aria-label="音频效果器"
          title="音频效果器"
          @click="emit('audioEffects')"
        >
          <MusicIcon name="sliders" />
        </UiIconButton>
        <UiIconButton
          class="stage-btn"
          :aria-label="expanded ? '退出沉浸模式' : '沉浸模式'"
          :title="expanded ? '退出沉浸模式' : '沉浸模式'"
          @click="emit('expand')"
        >
          <MusicIcon :name="expanded ? 'collapse' : 'expand'" />
        </UiIconButton>
      </div>
    </header>
    <span class="spoken" aria-live="polite">{{ activeLineText }}</span>
    <Teleport to="body">
      <div
        v-if="settingsOpen && activeSettings.length > 0"
        ref="settingsPopoverRef"
        class="music-viz-popover"
        :style="popoverStyle"
        role="dialog"
        aria-label="歌词样式设置"
      >
        <div class="music-viz-popover__header">
          <span>歌词样式</span>
          <button type="button" class="music-viz-popover__reset" @click="resetActiveSettings">
            恢复默认
          </button>
        </div>
        <div class="music-viz-popover__body">
          <div v-for="setting in visibleSettings" :key="setting.key" class="music-viz-popover__row">
            <template v-if="setting.type === 'select'">
              <label class="music-viz-popover__label">{{ setting.label }}</label>
              <UiSelect
                :model-value="getStringSetting(setting)"
                :options="setting.options"
                size="sm"
                :aria-label="setting.label"
                @update:model-value="updateSetting(setting.key, $event)"
              />
            </template>
            <template v-else-if="setting.type === 'number'">
              <UiSliderField
                :model-value="getNumberSetting(setting)"
                :min="setting.min"
                :max="setting.max"
                :step="setting.step"
                :label="setting.label"
                :value-text="formatSliderValue(setting)"
                :aria-label="setting.label"
                @update:model-value="updateSetting(setting.key, $event)"
              />
            </template>
            <template v-else-if="setting.type === 'boolean'">
              <div class="music-viz-popover__switch-row">
                <span class="music-viz-popover__label">{{ setting.label }}</span>
                <UiSwitch
                  :model-value="getBooleanSetting(setting)"
                  :aria-label="setting.label"
                  @update:model-value="updateSetting(setting.key, $event)"
                />
              </div>
            </template>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped lang="scss">
.stage {
  position: relative;
  isolation: isolate;
  container-type: size;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
  border-radius: var(--ui-radius-lg);
  background: var(--music-bg-page, var(--theme-surface-page, #0d111a));
  overflow: hidden;
  transition: background-color 320ms ease;
}

.visualizer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: auto;
  z-index: 1;
}

.stage-header {
  position: absolute;
  inset: 14px 16px auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  z-index: 5;
  pointer-events: none;
}

.header-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  pointer-events: auto;
}

.header-group--left {
  flex: 1 1 auto;
}

.header-group--left gt-select {
  flex: 0 0 118px;
  width: 118px;
  --ui-select-bg: var(--music-surface-elevated, var(--ui-select-bg));
  --ui-select-border: var(--music-border, var(--ui-select-border));
  --ui-select-text: var(--music-ink, var(--ui-select-text));
  --ui-select-arrow: var(--music-ink-secondary, var(--ui-select-arrow));
  --ui-select-focus-border: var(--music-border-accent, var(--primary-color));
}

.header-group--left gt-select::part(trigger) {
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  box-shadow: var(--music-panel-shadow, var(--ui-panel-shadow));
}

.track-pill {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: min(460px, 55vw);
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--music-border, rgba(255, 255, 255, 0.16));
  background: var(--music-surface-elevated, rgba(12, 16, 24, 0.44));
  color: var(--music-ink, rgba(244, 247, 252, 0.94));
  font-size: 12px;
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  box-shadow: var(--music-panel-shadow, 0 6px 20px rgba(0, 0, 0, 0.18));
  white-space: nowrap;
  overflow: hidden;
  transition:
    background-color 240ms ease,
    border-color 240ms ease,
    color 220ms ease;
}

.track-pill strong {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-pill small {
  margin-left: 6px;
  color: var(--ui-state-warning, #f59e0b);
  font-weight: 600;
}

.track-pill__meta {
  color: var(--music-ink-secondary, currentColor);
  opacity: 0.84;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-pill__status {
  color: var(--music-ink-muted, currentColor);
  opacity: 0.8;
  flex-shrink: 0;
}

.stage-btn {
  --gt-icon-button-size: 32px;
  --gt-icon-button-background: var(--music-surface-elevated, rgba(12, 16, 24, 0.44));
  --gt-icon-button-border-color: var(--music-border, rgba(255, 255, 255, 0.16));
  --gt-icon-button-color: var(--music-ink, rgba(244, 247, 252, 0.92));
  --ui-icon-button-hover-bg: var(--music-active-bg, rgba(102, 204, 255, 0.18));
  --ui-icon-button-hover-text: var(--music-accent-ink, var(--music-ink));
  backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  -webkit-backdrop-filter: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  box-shadow: var(--music-panel-shadow, var(--ui-panel-shadow));
}

.stage-btn[active],
.stage-btn:hover {
  --gt-icon-button-border-color: var(--music-border-accent, rgba(102, 204, 255, 0.36));
  --gt-icon-button-color: var(--music-accent-ink, var(--music-ink));
}

.spoken {
  position: absolute;
  width: 1px;
  height: 1px;
  clip-path: inset(50%);
  overflow: hidden;
}

@container (max-height: 325px) {
  .stage-header {
    inset: 6px 10px auto;
  }
  .track-pill__meta {
    display: none;
  }
}

.settings-trigger {
  display: inline-flex;
}

:global(.music-viz-popover) {
  --ui-text-primary: var(--music-ink, var(--theme-ink));
  --ui-text-secondary: var(--music-ink-secondary, var(--theme-ink-secondary));
  --ui-text-muted: var(--music-ink-muted, var(--theme-ink-muted));
  --ui-primary-color: var(--music-accent, var(--theme-primary-bg));
  --ui-border-subtle: var(--music-border, var(--theme-border));
  --ui-input-bg: var(--music-surface-input, var(--theme-surface));
  --ui-select-bg: var(--music-surface-input, var(--theme-surface));
  --ui-select-border: var(--music-border, var(--theme-border));
  --ui-select-text: var(--music-ink, var(--theme-ink));
  --ui-select-arrow: var(--music-ink-muted, var(--theme-ink-muted));
  --ui-select-focus-border: var(--music-border-accent, var(--theme-primary-bg));
  --gt-range-track-background: var(--music-range-track, var(--theme-border));
  --gt-range-fill-background: var(--music-range-fill, var(--theme-primary-bg));
  --gt-range-thumb-background: var(--music-range-thumb, var(--theme-primary-bg));
  --gt-range-thumb-border-color: var(--music-range-thumb-border, var(--theme-surface));
  --gt-range-thumb-shadow: var(--music-range-thumb-shadow, none);
  --gt-switch-background: var(--music-switch-bg, var(--theme-border));
  --gt-switch-thumb-background: var(--music-switch-thumb, var(--theme-surface));

  position: fixed;
  z-index: var(--ui-z-popover, 1200);
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border-radius: 14px;
  border: 1px solid var(--music-border, rgba(255, 255, 255, 0.16));
  background: var(--music-surface-strong, rgba(16, 20, 28, 0.86));
  color: var(--music-ink, rgba(244, 247, 252, 0.94));
  box-shadow: var(--music-popover-shadow, 0 18px 42px rgba(0, 0, 0, 0.42));
  backdrop-filter: var(--music-acrylic-filter, blur(18px) saturate(1.4));
  -webkit-backdrop-filter: var(--music-acrylic-filter, blur(18px) saturate(1.4));
}

:global(.music-viz-popover__header) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: var(--music-ink, inherit);
}

:global(.music-viz-popover__reset) {
  border: 0;
  background: transparent;
  color: var(--music-accent-ink, inherit);
  opacity: 0.84;
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
  transition:
    background-color 140ms ease,
    opacity 140ms ease;
}

:global(.music-viz-popover__reset:hover) {
  opacity: 1;
  background: var(--music-hover-bg, rgba(102, 204, 255, 0.14));
}

:global(.music-viz-popover__body) {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

:global(.music-viz-popover__row) {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

:global(.music-viz-popover__label) {
  font-size: 12px;
  color: var(--music-ink-secondary, inherit);
}

:global(.music-viz-popover__switch-row) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

:global(.music-viz-popover gt-select::part(trigger)) {
  backdrop-filter: var(--music-control-acrylic-filter, blur(16px) saturate(1.5));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, blur(16px) saturate(1.5));
}
</style>
