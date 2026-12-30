<script lang="ts" setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { MusicAudioEffectsChain } from '@/contracts/music';
import {
  MUSIC_AUDIO_BANDS,
  MUSIC_AUDIO_EFFECT_LIMITS,
  MUSIC_AUDIO_PRESETS,
} from '@/contracts/music_audio_effects';
import UiButton from '../../components/ui/UiButton.vue';
import UiDialog from '../../components/ui/UiDialog.vue';
import UiIconButton from '../../components/ui/UiIconButton.vue';
import UiRange from '../../components/ui/UiRange.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import MusicIcon from './MusicIcon.vue';
import {
  formatFrequency,
  frequencyToSlider,
  sliderToFrequency,
  useMusicAudioEffects,
} from './useMusicAudioEffects';

const open = defineModel<boolean>({ required: true });
const api = window.musicApi;
const controls = useMusicAudioEffects(api);
const { config, devices, engine, busy, ready, error, flush } = controls;
const settingsOpen = ref(false);
const effects = computed(() => config.value.effectsConfig);
const disabled = computed(() => busy.value || !ready.value);
const curve = computed(() =>
  effects.value.eqBands
    .map((value, index) => `${(index + 0.5) * 10},${((12 - value) * 100) / 24}`)
    .join(' ')
);
const curveArea = computed(() => `5,50 ${curve.value} 95,50`);

const effectControls: {
  key: keyof MusicAudioEffectsChain;
  label: string;
  frequency?: boolean;
  noise?: boolean;
}[] = [
  { key: 'highPassHz', label: '低频截止', frequency: true },
  { key: 'lowPassHz', label: '高频截止', frequency: true },
  { key: 'saturation', label: '饱和失真' },
  { key: 'bitcrush', label: '比特降质', noise: true },
  { key: 'wowFlutter', label: '抖晃' },
  { key: 'vinylNoise', label: '黑胶噪声', noise: true },
  { key: 'stereoWidth', label: '立体声宽度' },
  { key: 'reverb', label: '空间混响' },
  { key: 'compressor', label: '动态压缩' },
];
const engineOptions = [
  { value: 'native', label: '原生 Rust' },
  { value: 'chromium', label: 'Chromium 回退' },
];
const replayGainOptions = [
  { value: 'off', label: '关闭' },
  { value: 'track', label: '单曲' },
  { value: 'album', label: '专辑' },
];
const deviceOptions = computed(() => {
  const options = [{ value: '', label: '系统默认' }];
  for (const device of devices.value) {
    options.push({
      value: device.id,
      label: device.isDefault ? `${device.name}（默认）` : device.name,
    });
  }
  const saved = config.value.outputDeviceId;
  if (saved && !devices.value.some(({ id }) => id === saved)) {
    return [...options, { value: saved, label: '已选设备不可用', disabled: true }];
  }
  return options;
});
const settingsSummary = computed(() => {
  if (!engine.value) return '';
  if (engine.value.active === 'chromium') return 'Chromium 回退';
  const saved = config.value.outputDeviceId;
  const activeDevice = saved ? devices.value.find(({ id }) => id === saved)?.name : undefined;
  return `原生 Rust · ${activeDevice ?? (saved ? '已选设备不可用' : '系统默认')}`;
});

function isEffectModified(control: (typeof effectControls)[number]) {
  const value = effects.value.effects[control.key];
  if (control.key === 'highPassHz') return value > 20;
  if (control.key === 'lowPassHz') return value < 20000;
  if (control.key === 'stereoWidth') return value !== 100;
  return value > 0;
}

function gain(value: number) {
  return value > 0 ? `+${value}` : String(value);
}

function changeBand(index: number, event: Event) {
  controls.setBand(index, (event.target as HTMLInputElement).valueAsNumber);
}

function resetBand(index: number) {
  controls.setBand(index, 0);
  void flush();
}

function changeEffect(control: (typeof effectControls)[number], position: number) {
  const [min, max] = MUSIC_AUDIO_EFFECT_LIMITS[control.key];
  controls.setEffect(
    control.key,
    control.frequency ? sliderToFrequency(position, min, max) : (position * max) / 100
  );
}

function effectPosition(control: (typeof effectControls)[number]) {
  const [min, max] = MUSIC_AUDIO_EFFECT_LIMITS[control.key];
  const value = effects.value.effects[control.key];
  return control.frequency ? frequencyToSlider(value, min, max) : (value * 100) / max;
}

watch(
  open,
  (visible, _previous, onCleanup) => {
    if (!visible) {
      settingsOpen.value = false;
      void flush();
      return;
    }
    void controls.load();
    const refresh = () => {
      void controls.refreshHardware().catch(() => {
        error.value = '无法刷新音频设备';
      });
    };
    const unsubscribe = api?.onAudioDevicesChanged?.(refresh);
    window.addEventListener('pointerup', flush);
    window.addEventListener('pointercancel', flush);
    onCleanup(() => {
      unsubscribe?.();
      window.removeEventListener('pointerup', flush);
      window.removeEventListener('pointercancel', flush);
    });
  },
  { immediate: true }
);
onBeforeUnmount(() => void flush());
</script>

<template>
  <UiDialog v-model="open" width="960px" aria-label="音频效果器" style="--gt-dialog-radius: 20px">
    <template #header>
      <header class="audio-effects-header">
        <div class="audio-effects-title">
          <h2>音频效果器</h2>
          <p>频段均衡与音频效果</p>
        </div>
        <div class="audio-effects-actions">
          <div class="engine-power-pill" :class="{ 'is-enabled': effects.enabled }">
            <span class="status-dot" aria-hidden="true" />
            <span>{{ effects.enabled ? '音频处理已开启' : '音频处理已关闭' }}</span>
          </div>
          <UiSwitch
            class="effects-switch"
            :model-value="effects.enabled"
            :disabled="disabled"
            aria-label="音频处理"
            @update:model-value="controls.setEnabled"
          />
          <UiIconButton
            class="fx-icon-btn"
            size="sm"
            aria-label="关闭"
            title="关闭"
            @click="open = false"
          >
            <MusicIcon name="close" />
          </UiIconButton>
        </div>
      </header>
    </template>

    <div class="audio-effects-body music-themed-dialog" @keyup="flush" @focusout="flush">
      <UiScrollbar class="audio-effects-scroll" :x="false" :y="true" :size="6" :smooth-wheel="true">
        <div class="audio-effects">
          <div class="presets">
            <div class="preset-list" role="group" aria-label="音频效果预设">
              <UiButton
                v-for="{ id, label } in MUSIC_AUDIO_PRESETS"
                :key="id"
                class="preset"
                size="sm"
                :disabled="disabled"
                :variant="id === effects.activePreset ? 'primary' : 'secondary'"
                :aria-pressed="id === effects.activePreset"
                @click="controls.selectPreset(id)"
                >{{ label }}</UiButton
              >
            </div>
            <UiIconButton
              class="fx-icon-btn"
              size="sm"
              :disabled="disabled"
              aria-label="重置当前预设"
              title="重置当前预设"
              @click="controls.reset"
            >
              <MusicIcon name="reset" />
            </UiIconButton>
          </div>

          <div class="effect-sections" :class="{ bypassed: !effects.enabled }">
            <section aria-labelledby="audio-bands-title">
              <div class="effect-section-heading">
                <h3 id="audio-bands-title">频段增益</h3>
                <span>双击滑块归零</span>
              </div>
              <div class="effect-card equalizer">
                <div class="axis" aria-hidden="true">
                  <span>+12 dB</span><span>0</span><span>−12 dB</span>
                </div>
                <div class="bands">
                  <div class="band-values" aria-hidden="true">
                    <span
                      v-for="(value, index) in effects.eqBands"
                      :key="index"
                      :class="{ 'is-active': value !== 0 }"
                      >{{ gain(value) }}</span
                    >
                  </div>
                  <div class="band-sliders">
                    <svg
                      class="eq-curve"
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <defs>
                        <linearGradient id="music-fx-eq-area" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" style="stop-color: var(--fx-curve-fill-top)" />
                          <stop offset="100%" style="stop-color: var(--fx-curve-fill-bottom)" />
                        </linearGradient>
                      </defs>
                      <polygon
                        class="eq-curve-area"
                        :points="curveArea"
                        fill="url(#music-fx-eq-area)"
                      />
                      <polyline
                        class="eq-curve-line"
                        :points="curve"
                        fill="none"
                        vector-effect="non-scaling-stroke"
                      />
                    </svg>
                    <input
                      v-for="(frequency, index) in MUSIC_AUDIO_BANDS"
                      :key="frequency"
                      class="band-slider"
                      type="range"
                      min="-12"
                      max="12"
                      step="0.5"
                      :value="effects.eqBands[index]"
                      :aria-label="`${frequency} Hz 频段增益`"
                      :aria-valuetext="`${gain(effects.eqBands[index])} dB`"
                      aria-orientation="vertical"
                      :disabled="disabled"
                      @input="changeBand(index, $event)"
                      @change="flush"
                      @dblclick="resetBand(index)"
                    />
                  </div>
                  <div class="band-frequencies" aria-hidden="true">
                    <span v-for="frequency in MUSIC_AUDIO_BANDS" :key="frequency">{{
                      frequency
                    }}</span>
                  </div>
                </div>
                <span class="frequency-unit" aria-hidden="true">Hz</span>
              </div>
            </section>

            <section aria-labelledby="audio-chain-title">
              <div class="effect-section-heading">
                <h3 id="audio-chain-title">效果链</h3>
                <span>在频段之后处理</span>
              </div>
              <div class="effect-card effect-grid">
                <div v-for="control in effectControls" :key="control.key" class="effect-control">
                  <div class="effect-label">
                    <span class="effect-name"
                      >{{ control.label }} <small v-if="control.noise">噪声</small></span
                    >
                    <output :class="{ 'is-active': isEffectModified(control) }">{{
                      control.frequency
                        ? formatFrequency(effects.effects[control.key])
                        : `${effects.effects[control.key]}%`
                    }}</output>
                  </div>
                  <UiRange
                    class="fx-range"
                    :model-value="effectPosition(control)"
                    :step="control.frequency ? 0.1 : control.key === 'stereoWidth' ? 0.5 : 1"
                    :disabled="disabled"
                    :aria-label="control.label"
                    @update:model-value="changeEffect(control, $event)"
                  />
                </div>
              </div>
            </section>
          </div>

          <p v-if="engine?.active === 'chromium'" class="engine-banner" role="status">
            {{
              engine.fallbackReason === 'native-busy'
                ? '此曲在切换播放焦点时使用 Chromium。'
                : engine.fallbackReason
                  ? '原生音频暂不可用，当前使用 Chromium。'
                  : '当前使用 Chromium。'
            }}
            音频处理设置将在原生引擎下生效。
          </p>
          <p v-if="error" class="audio-error" role="alert">{{ error }}</p>

          <details
            class="device-settings"
            :open="settingsOpen"
            @toggle="settingsOpen = ($event.target as HTMLDetailsElement).open"
          >
            <summary>
              <span class="settings-summary-title">
                <MusicIcon :name="settingsOpen ? 'up' : 'down'" />
                <span>播放与设备设置</span>
              </span>
              <span v-if="settingsSummary" class="settings-summary-meta">{{
                settingsSummary
              }}</span>
            </summary>
            <div class="settings-grid">
              <div class="settings-control">
                <span class="settings-field-label">输出设备</span>
                <UiSelect
                  class="fx-select"
                  :model-value="config.outputDeviceId ?? ''"
                  :options="deviceOptions"
                  :disabled="disabled || engine?.active !== 'native'"
                  aria-label="输出设备"
                  @update:model-value="controls.setDevice(String($event) || null)"
                />
              </div>
              <div class="settings-control">
                <div class="effect-label">
                  <span class="settings-field-label">音频引擎</span>
                  <span v-if="engine" class="settings-hint">
                    {{ engine.active === 'native' ? '原生 Rust' : 'Chromium' }}
                  </span>
                </div>
                <UiSelect
                  class="fx-select"
                  :model-value="engine?.configured ?? 'native'"
                  :options="engineOptions"
                  :disabled="disabled"
                  aria-label="音频引擎"
                  @update:model-value="
                    controls.setEngine($event === 'chromium' ? 'chromium' : 'native')
                  "
                />
              </div>
              <div class="settings-control">
                <span class="settings-field-label">ReplayGain</span>
                <UiSelect
                  class="fx-select"
                  :model-value="config.replayGainMode"
                  :options="replayGainOptions"
                  :disabled="disabled"
                  aria-label="ReplayGain"
                  @update:model-value="
                    controls.update(
                      { replayGainMode: $event === 'track' || $event === 'album' ? $event : 'off' },
                      true
                    )
                  "
                />
              </div>
              <div class="settings-control">
                <div class="effect-label">
                  <span class="settings-field-label">前级增益</span>
                  <output :class="{ 'is-active': config.preampDb !== 0 }"
                    >{{ gain(config.preampDb) }} dB</output
                  >
                </div>
                <UiRange
                  class="fx-range"
                  :model-value="(config.preampDb + 12) * 2"
                  :max="48"
                  :disabled="disabled"
                  aria-label="前级增益"
                  @update:model-value="controls.update({ preampDb: $event / 2 - 12 })"
                />
              </div>
              <div class="settings-control settings-control--switch">
                <span class="settings-field-label">Gapless 无缝衔接</span>
                <UiSwitch
                  class="effects-switch"
                  :model-value="config.gapless"
                  :disabled="disabled"
                  aria-label="Gapless 无缝衔接"
                  @update:model-value="controls.update({ gapless: $event }, true)"
                />
              </div>
              <div class="settings-control">
                <div class="effect-label">
                  <span class="settings-field-label">Crossfade 交叉淡变</span>
                  <output :class="{ 'is-active': config.crossfadeSec > 0 }"
                    >{{ config.crossfadeSec.toFixed(1) }} s</output
                  >
                </div>
                <UiRange
                  class="fx-range"
                  :model-value="config.crossfadeSec"
                  :max="12"
                  :step="0.1"
                  :disabled="disabled"
                  aria-label="Crossfade 交叉淡变"
                  @update:model-value="controls.update({ crossfadeSec: $event })"
                />
              </div>
            </div>
          </details>
        </div>
      </UiScrollbar>
    </div>
  </UiDialog>
</template>

<style scoped lang="scss">
:global([data-gt-overlay='dialog'] [part='panel']:has(.audio-effects-body)) {
  --fx-panel-bg: var(--music-surface-strong, var(--ui-surface-dialog));
  --fx-panel-border: var(--music-border, var(--ui-border-subtle));
  --fx-panel-shadow: var(--music-popover-shadow, var(--ui-panel-shadow));
  --fx-panel-backdrop: var(--music-acrylic-filter, var(--ui-acrylic-filter));
  --fx-card-bg: var(--music-surface-panel-muted, var(--ui-surface-panel-muted));
  --fx-card-border: var(--music-border, var(--ui-border-subtle));
  --fx-pill-bg: var(--music-button-secondary-bg, var(--ui-button-secondary-bg));
  --fx-pill-hover-bg: var(--music-button-secondary-hover-bg, var(--ui-button-secondary-hover-bg));
  --fx-pill-border: var(--music-button-secondary-border, var(--ui-button-secondary-border));
  --fx-pill-hover-border: var(
    --music-button-secondary-hover-border,
    var(--ui-button-secondary-hover-border)
  );
  --fx-pill-active-bg: var(--music-button-primary-bg, var(--ui-button-primary-bg));
  --fx-pill-active-hover-bg: var(
    --music-button-primary-hover-bg,
    var(--ui-button-primary-hover-bg)
  );
  --fx-pill-active-text: var(--music-button-primary-text, var(--ui-button-primary-text));
  --fx-pill-active-shadow: var(--music-button-primary-shadow, var(--ui-button-primary-shadow));
  --fx-text-primary: var(--music-ink, var(--ui-text-primary));
  --fx-text-secondary: var(--music-ink-secondary, var(--ui-text-secondary));
  --fx-text-muted: var(--music-ink-muted, var(--ui-text-muted));
  --fx-track: var(--music-range-track, var(--gt-range-track-background));
  --fx-zero-line: var(--music-border, var(--ui-border-subtle));
  --fx-accent: var(--music-accent, var(--primary-color));
  --fx-accent-ink: var(--music-accent-ink, var(--gt-color-primary));
  --fx-curve-fill-top: color-mix(
    in srgb,
    var(--music-accent, var(--primary-color)) 26%,
    transparent
  );
  --fx-curve-fill-bottom: color-mix(
    in srgb,
    var(--music-accent, var(--primary-color)) 2%,
    transparent
  );
  --fx-thumb-bg: var(--music-range-thumb, var(--primary-color));
  --fx-thumb-border: var(--music-range-thumb-border, var(--theme-surface));
  --fx-thumb-shadow: var(--music-range-thumb-shadow, none);
  --fx-badge-bg: var(--music-hover-bg, var(--ui-surface-panel-muted));
  --fx-badge-border: var(--music-border, var(--ui-border-subtle));
  --fx-switch-off-bg: var(--music-switch-bg, var(--gt-switch-background));
  --fx-switch-thumb-bg: var(--music-switch-thumb, var(--gt-switch-thumb-background));
  --fx-scrollbar-thumb: var(--music-scroll-thumb, var(--scrollbar-thumb));
  --fx-scrollbar-thumb-hover: var(--music-scroll-thumb-hover, var(--scrollbar-thumb-hover));
  --fx-control-bg: var(--music-surface-input, var(--ui-select-bg));
  --fx-control-border: var(--music-border, var(--ui-select-border));

  overflow: hidden;
  max-height: calc(100vh - 40px);
  border-color: var(--fx-panel-border);
  background: var(--fx-panel-bg);
  box-shadow: var(--fx-panel-shadow);
  backdrop-filter: var(--fx-panel-backdrop);
  -webkit-backdrop-filter: var(--fx-panel-backdrop);
}

:global([data-gt-overlay='dialog'] [part='panel']:has(.audio-effects-body) > [part='header']) {
  background: transparent;
  border-bottom: 0;
}

:global([data-gt-overlay='dialog'] [part='panel']:has(.audio-effects-body) > [part='body']) {
  display: grid;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr);
  overflow: hidden;
}

.audio-effects-header,
.audio-effects-body {
  --effects-padding: clamp(18px, 2.6vw, 26px);
  color: var(--fx-text-primary);
}

.audio-effects-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px 16px;
  flex-wrap: wrap;
  padding: 18px var(--effects-padding) 10px;
}

.audio-effects-title {
  h2 {
    margin: 0;
    font-size: 1.15rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--fx-text-primary);
  }
  p {
    margin: 2px 0 0;
    font-size: 0.78rem;
    color: var(--fx-text-muted);
  }
}

.audio-effects-actions,
.presets,
.effect-section-heading,
.effect-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.audio-effects-actions {
  gap: 10px;
}

.engine-power-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 0.8rem;
  color: var(--fx-text-secondary);
  transition: color 180ms ease;

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--fx-text-muted);
    transition:
      background-color 180ms ease,
      box-shadow 180ms ease;
  }

  &.is-enabled {
    color: var(--fx-text-primary);

    .status-dot {
      background: var(--fx-accent);
      box-shadow: 0 0 8px var(--fx-accent);
    }
  }
}

.effects-switch {
  --gt-switch-background: var(--fx-switch-off-bg);
  --gt-switch-thumb-background: var(--fx-switch-thumb-bg);
  --ui-primary-color: var(--fx-accent);
}

.fx-icon-btn {
  --ui-icon-button-text: var(--fx-text-secondary);
  --ui-icon-button-hover-text: var(--fx-text-primary);
  --ui-icon-button-hover-bg: var(--fx-pill-hover-bg);
  --gt-icon-button-color: var(--fx-text-secondary);
}

.audio-effects-body {
  display: grid;
  min-height: 0;
  grid-template-rows: minmax(0, 1fr);
  overflow: hidden;
}

.audio-effects-scroll {
  min-height: 0;
  height: 100%;
  --gt-scrollbar-track: transparent;
  --gt-scrollbar-thumb: var(--fx-scrollbar-thumb);
  --ui-scrollbar-thumb-color: var(--fx-scrollbar-thumb);
  --ui-scrollbar-thumb-hover-color: var(--fx-scrollbar-thumb-hover);
}

.audio-effects {
  padding: 6px var(--effects-padding) 20px;
}

.presets {
  gap: 10px;
}

.preset-list {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.preset {
  flex: none;
  --ui-radius-sm: 10px;
  --ui-control-height-sm: 32px;
  --ui-control-padding-x-sm: 14px;
  --ui-font-size-sm: 13px;
  --ui-button-secondary-bg: var(--fx-pill-bg);
  --ui-button-secondary-hover-bg: var(--fx-pill-hover-bg);
  --ui-button-secondary-border: var(--fx-pill-border);
  --ui-button-secondary-hover-border: var(--fx-pill-hover-border);
  --ui-button-secondary-text: var(--fx-text-secondary);
  --ui-button-secondary-shadow: var(--music-button-secondary-shadow, none);
  --ui-button-primary-bg: var(--fx-pill-active-bg);
  --ui-button-primary-hover-bg: var(--fx-pill-active-hover-bg);
  --ui-button-primary-border: var(--music-button-primary-border, transparent);
  --ui-button-primary-text: var(--fx-pill-active-text);
  --ui-button-primary-shadow: var(--fx-pill-active-shadow);
  backdrop-filter: var(--music-control-acrylic-filter, var(--fx-panel-backdrop));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, var(--fx-panel-backdrop));
}

.preset::part(base) {
  font-weight: 500;
  letter-spacing: 0.01em;
}

.effect-sections {
  margin-top: 18px;
  display: grid;
  gap: 18px;
  transition: opacity 180ms ease;
}

.effect-sections.bypassed {
  --fx-accent: var(--fx-text-muted);
  --fx-accent-ink: var(--fx-text-muted);
  --fx-thumb-bg: var(--fx-text-muted);
  --fx-thumb-border: var(--fx-text-muted);
  opacity: 0.72;

  .eq-curve-area {
    opacity: 0;
  }
}

.effect-section-heading {
  margin: 0 2px 8px;

  h3 {
    margin: 0;
    font-size: 0.88rem;
    font-weight: 600;
    color: var(--fx-text-primary);
  }

  > span {
    font-size: 0.75rem;
    color: var(--fx-text-muted);
  }
}

.effect-card {
  border: 1px solid var(--fx-card-border);
  border-radius: 16px;
  background: var(--fx-card-bg);
}

.equalizer {
  --eq-height: 148px;
  --eq-thumb: 14px;
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) max-content;
  gap: 10px;
  align-items: center;
  padding: 14px clamp(12px, 2.2vw, 22px) 13px;
  font-variant-numeric: tabular-nums;
  font-size: 0.76rem;
}

.axis {
  color: var(--fx-text-muted);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: var(--eq-height);
  text-align: right;
}

.frequency-unit {
  align-self: end;
  color: var(--fx-text-muted);
}

.band-values,
.band-sliders,
.band-frequencies {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  text-align: center;
}

.band-values {
  margin-bottom: 5px;
  color: var(--fx-text-muted);

  .is-active {
    color: var(--fx-accent-ink);
    font-weight: 600;
  }
}

.band-frequencies {
  margin-top: 6px;
  color: var(--fx-text-muted);
}

.band-sliders {
  position: relative;
  height: var(--eq-height);
  isolation: isolate;
  background: linear-gradient(var(--fx-zero-line), var(--fx-zero-line)) center / 100% 1px no-repeat;
}

.eq-curve {
  pointer-events: none;
  position: absolute;
  inset: calc(var(--eq-thumb) / 2) 0;
  width: 100%;
  height: calc(100% - var(--eq-thumb));
  z-index: -1;
  overflow: visible;
}

.eq-curve-area {
  transition: opacity 180ms ease;
}

.eq-curve-line {
  stroke: var(--fx-accent);
  stroke-width: 1.75;
  stroke-linejoin: round;
  stroke-linecap: round;
  transition: stroke 180ms ease;
}

.band-slider {
  appearance: none;
  writing-mode: vertical-lr;
  direction: rtl;
  block-size: min(26px, 100%);
  inline-size: 100%;
  margin: 0 auto;
  background: linear-gradient(var(--fx-track), var(--fx-track)) center / 3px 100% no-repeat;
  border: 0;
  border-radius: 6px;
  cursor: ns-resize;

  &::-webkit-slider-runnable-track {
    background: transparent;
  }

  &::-webkit-slider-thumb {
    appearance: none;
    width: var(--eq-thumb);
    height: var(--eq-thumb);
    margin-inline: 0;
    border-radius: 50%;
    border: 2px solid var(--fx-thumb-border);
    background: var(--fx-thumb-bg);
    box-shadow: var(--fx-thumb-shadow);
    transition:
      transform 140ms ease,
      border-color 180ms ease,
      box-shadow 140ms ease;
  }

  &:hover:not(:disabled)::-webkit-slider-thumb {
    transform: scale(1.16);
  }

  &:focus-visible {
    outline: 2px solid var(--fx-accent);
    outline-offset: 2px;
  }

  &:disabled {
    cursor: default;
  }
}

.effect-grid,
.settings-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px clamp(18px, 2.8vw, 32px);
  padding: 18px clamp(14px, 2.2vw, 22px);
}

.effect-control {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.effect-label {
  gap: 8px;

  .effect-name,
  .settings-field-label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 0.84rem;
    color: var(--fx-text-primary);
  }

  small {
    padding: 1px 6px;
    border-radius: 5px;
    border: 1px solid var(--fx-badge-border);
    background: var(--fx-badge-bg);
    color: var(--fx-text-muted);
    font-size: 0.68rem;
    font-weight: 500;
    line-height: 1.4;
  }

  output {
    color: var(--fx-text-muted);
    white-space: nowrap;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
    transition: color 180ms ease;

    &.is-active {
      color: var(--fx-accent-ink);
      font-weight: 500;
    }
  }
}

.fx-range {
  --gt-range-track-background: var(--fx-track);
  --gt-range-fill-background: var(--fx-accent);
  --gt-range-thumb-background: var(--fx-thumb-bg);
  --gt-range-thumb-size: 14px;
  --gt-range-thumb-border-color: var(--fx-thumb-border);
  --gt-range-thumb-shadow: var(--fx-thumb-shadow);
}

.fx-range::part(track) {
  height: 4px;
  border-radius: 999px;
}

.fx-range::part(fill) {
  border-radius: 999px;
}

.engine-banner {
  margin: 14px 0 0;
  padding: 9px 13px;
  border: 1px solid var(--fx-card-border);
  border-radius: 12px;
  background: var(--fx-card-bg);
  color: var(--fx-text-secondary);
  font-size: 0.8rem;
  line-height: 1.5;
}

.audio-error {
  margin: 10px 2px 0;
  font-size: 0.82rem;
  color: var(--gt-color-danger);
}

.device-settings {
  margin-top: 14px;
  border: 1px solid var(--fx-card-border);
  border-radius: 14px;
  background: var(--fx-card-bg);
  overflow: hidden;

  summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 11px 16px;
    cursor: pointer;
    list-style: none;
    font-size: 0.84rem;
    font-weight: 500;
    color: var(--fx-text-secondary);
    transition:
      background-color 140ms ease,
      color 140ms ease;

    &:hover {
      background: var(--fx-pill-bg);
      color: var(--fx-text-primary);
    }
  }

  summary::-webkit-details-marker {
    display: none;
  }
}

.settings-summary-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.settings-summary-meta {
  font-size: 0.76rem;
  font-weight: 400;
  color: var(--fx-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.settings-grid {
  border-top: 1px solid var(--fx-card-border);
  padding: 16px;
}

.settings-control {
  display: grid;
  align-content: start;
  justify-items: stretch;
  gap: 6px;
  min-width: 0;
}

.settings-control--switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  align-self: center;
  min-height: 36px;
}

.settings-field-label {
  font-size: 0.82rem;
  color: var(--fx-text-secondary);
}

.settings-hint {
  font-size: 0.74rem;
  color: var(--fx-text-muted);
}

.fx-select {
  --ui-select-bg: var(--fx-control-bg);
  --ui-select-border: var(--fx-control-border);
  --ui-select-text: var(--fx-text-primary);
  --ui-select-arrow: var(--fx-text-secondary);
  --ui-select-dropdown-bg: var(--fx-panel-bg);
  --ui-select-dropdown-border: var(--fx-panel-border);
  --ui-select-disabled-bg: var(--fx-card-bg);
  --ui-select-disabled-text: var(--fx-text-muted);
}

.fx-select::part(trigger) {
  backdrop-filter: var(--music-control-acrylic-filter, var(--fx-panel-backdrop));
  -webkit-backdrop-filter: var(--music-control-acrylic-filter, var(--fx-panel-backdrop));
}

@media (max-width: 720px) {
  .effect-grid,
  .settings-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .equalizer {
    --eq-thumb: 12px;
    gap: 6px;
    font-size: 0.7rem;
  }
}
@media (max-width: 460px) {
  .effect-grid,
  .settings-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
