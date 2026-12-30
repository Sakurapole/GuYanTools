<script lang="ts" setup>
import { applyAppSurface } from '@/windows/app_surface';
import { computed, onBeforeUnmount, onMounted, ref, watchPostEffect } from 'vue';
import { UiButton, UiCheckbox, UiIconButton } from '@guyantools/ui-vue';
import type { ScreenRecordingSetup } from '@/contracts/screen_recording';
import { formatTime, frameRates, RegionRecorder, type RecordingOptions } from './recorder';

type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'stopping' | 'preview';
const phase = ref<Phase>('idle');
const setup = ref<ScreenRecordingSetup>();
const fps = ref<RecordingOptions['fps']>(30);
const systemAudio = ref(false);
const microphone = ref(false);
const stats = ref({ elapsed: 0, fps: 0 });
const message = ref('');
const invalidDisplay = ref(false);
const playback = ref('');
const pixelRatio = ref(window.devicePixelRatio);
const player = ref<HTMLDivElement>();
const fitsOriginal = ref(false);
const preferredSize = ref<'original' | 'fit'>();
const originalSize = computed(() =>
  preferredSize.value ? preferredSize.value === 'original' : fitsOriginal.value
);
const active = computed(() => phase.value === 'recording' || phase.value === 'paused');
const disabled = computed(() => phase.value !== 'idle');
const action = computed(
  () =>
    ({
      idle: '开始',
      starting: '准备中',
      recording: '暂停',
      paused: '继续',
      stopping: '处理中',
      preview: '',
    })[phase.value]
);
let session: RegionRecorder | undefined;
let clock: number | undefined;
let unsubscribe: (() => void) | undefined;
let unsubscribeAppearance: (() => void) | undefined;
let closed = false;

// The controls only exist after setup has rendered, including on retry.
watchPostEffect(() => {
  if (setup.value && phase.value === 'idle') window.screenRecording.toolbarReady();
});

function refresh() {
  if (session) stats.value = session.stats;
}

function runClock() {
  phase.value = 'recording';
  refresh();
  clock = window.setInterval(refresh, 150);
}

function interrupt(reason: string) {
  if (active.value) void finish(reason);
  else if (phase.value === 'starting') {
    session?.dispose();
    session = undefined;
    phase.value = 'idle';
    message.value = reason;
  }
}

async function toggle() {
  if (phase.value === 'recording') {
    session.pause();
    window.clearInterval(clock);
    phase.value = 'paused';
    refresh();
  } else if (phase.value === 'paused') {
    session.resume();
    runClock();
  } else if (phase.value === 'idle' && setup.value && !invalidDisplay.value) {
    message.value = '';
    stats.value = { elapsed: 0, fps: 0 };
    phase.value = 'starting';
    const recording = new RegionRecorder(
      setup.value,
      {
        fps: fps.value,
        systemAudio: systemAudio.value,
        microphone: microphone.value,
      },
      interrupt
    );
    session = recording;
    try {
      await recording.start();
      if (session !== recording || closed) return;
      runClock();
    } catch (error) {
      if (session !== recording || closed) return;
      session = undefined;
      phase.value = 'idle';
      message.value =
        error instanceof DOMException
          ? '无法采集所选屏幕，请检查屏幕共享权限和音频设备'
          : error instanceof Error
            ? error.message
            : '无法开始录屏，请重试';
    }
  }
}

async function finish(reason = '') {
  if (!active.value || !session) return;
  phase.value = 'stopping';
  window.clearInterval(clock);
  const recording = session;
  try {
    const result = await recording.stop();
    if (closed) return;
    refresh();
    await window.screenRecording.preview();
    if (closed) return;
    playback.value = URL.createObjectURL(result);
    phase.value = 'preview';
    message.value = reason;
  } catch (error) {
    if (closed) return;
    phase.value = 'idle';
    message.value = error instanceof Error ? error.message : '录制失败，请重试';
  } finally {
    session = undefined;
  }
}

function close() {
  if (!active.value && phase.value !== 'stopping') window.close();
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape' && !active.value && phase.value !== 'preview') close();
}

function sizePreview() {
  pixelRatio.value = window.devicePixelRatio;
  if (!player.value || !setup.value) return;
  const { width, height } = player.value.getBoundingClientRect();
  const pixels = setup.value.region;
  fitsOriginal.value =
    Math.round(width * pixelRatio.value) >= pixels.width &&
    Math.round(height * pixelRatio.value) >= pixels.height;
}

function dispose() {
  if (closed) return;
  closed = true;
  window.clearInterval(clock);
  session?.dispose();
  unsubscribe?.();
  unsubscribeAppearance?.();
  if (playback.value) URL.revokeObjectURL(playback.value);
}

onMounted(async () => {
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', sizePreview);
  window.addEventListener('pagehide', dispose, { once: true });
  unsubscribe = window.screenRecording.onDisplayChanged(() => {
    invalidDisplay.value = true;
    const reason = '显示器已更改，请重新框选';
    interrupt(reason);
    if (phase.value === 'idle') message.value = reason;
  });
  let appearanceUpdated = false;
  unsubscribeAppearance = window.screenRecording.onAppearanceChanged((appearance) => {
    appearanceUpdated = true;
    applyAppSurface(appearance);
  });
  const initial = await window.screenRecording.setup();
  if (closed) return;
  setup.value = initial;
  if (!appearanceUpdated) {
    applyAppSurface({ theme: initial.theme, surfaceMode: initial.surfaceMode ?? 'normal' });
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('resize', sizePreview);
  window.removeEventListener('pagehide', dispose);
  dispose();
});
</script>

<template>
  <main v-if="setup" :data-phase="phase">
    <header v-if="phase === 'preview'" class="player-bar">
      <strong>录屏回放</strong>
      <span class="summary"
        >{{ formatTime(stats.elapsed) }} · {{ setup.region.width }} ×
        {{ setup.region.height }}</span
      >
      <UiButton
        class="scale"
        size="sm"
        :title="originalSize ? '缩放至当前窗口' : '每个视频像素对应一个屏幕像素'"
        @click="preferredSize = originalSize ? 'fit' : 'original'"
        >{{ originalSize ? '适应窗口' : '原始大小' }}</UiButton
      >
      <a
        v-if="setup.canSave"
        class="save"
        :href="playback"
        :download="'录屏-' + Date.now() + '.webm'"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
        </svg>
        保存视频
      </a>
    </header>
    <section v-else-if="message" class="alert" role="alert">
      <span>{{ message }}</span>
      <UiButton v-if="!invalidDisplay" size="sm" @click="message = ''">返回设置</UiButton>
    </section>
    <section v-else class="controls" aria-label="区域录屏">
      <div class="time" title="拖动工具栏">
        <strong role="timer" aria-label="录制时长">{{ formatTime(stats.elapsed) }}</strong>
        <span>{{ setup.region.width }} × {{ setup.region.height }}</span>
      </div>
      <div v-if="!disabled" class="rates" role="group" aria-label="录制帧率">
        <span>FPS</span>
        <button
          v-for="rate in frameRates"
          :key="rate"
          type="button"
          :aria-pressed="rate === fps"
          :aria-label="rate + ' FPS'"
          @click="fps = rate"
        >
          {{ rate }}
        </button>
      </div>
      <div v-else class="meter" role="status">
        <span>{{ phase === 'paused' ? '已暂停' : phase === 'recording' ? '录制中' : action }}</span>
        <strong :title="'当前为采集帧率，目标 ' + fps + ' FPS'"
          >{{ stats.fps || (phase === 'paused' ? 0 : fps) }} FPS</strong
        >
      </div>
      <div class="sources" role="group" aria-label="录制音频">
        <UiCheckbox v-model="systemAudio" size="sm" :disabled="disabled">系统声音</UiCheckbox>
        <UiCheckbox v-model="microphone" size="sm" :disabled="disabled">麦克风</UiCheckbox>
      </div>
      <div class="actions">
        <UiButton
          size="sm"
          variant="primary"
          :disabled="disabled && !active"
          :title="action + '录制'"
          @click="toggle"
        >
          <template #prefix
            ><i :class="phase === 'recording' ? 'pause' : phase === 'paused' ? 'play' : 'start'"
          /></template>
          {{ action }}
        </UiButton>
        <UiButton size="sm" :disabled="!active" title="结束录制" @click="finish()">
          <template #prefix><i class="stop" /></template>结束
        </UiButton>
      </div>
    </section>
    <UiIconButton
      v-if="!active"
      class="close"
      size="sm"
      :disabled="phase === 'stopping'"
      :title="phase === 'preview' ? '关闭回放，未保存的录屏将丢弃' : '退出录屏'"
      @click="close"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
    </UiIconButton>
    <div v-else class="grip" title="拖动录屏工具栏" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path d="M8 5h.1M16 5h.1M8 12h.1M16 12h.1M8 19h.1M16 19h.1" />
      </svg>
    </div>
    <template v-if="phase === 'preview'">
      <div v-if="message" class="notice" role="status">{{ message }}</div>
      <div
        ref="player"
        class="player"
        :class="{ 'original-size': originalSize }"
        :style="{
          '--clip-width': setup.region.width / pixelRatio + 'px',
          '--clip-height': setup.region.height / pixelRatio + 'px',
        }"
      >
        <video
          :src="playback"
          aria-label="录屏回放"
          controls
          playsinline
          controlslist="nodownload"
          @loadedmetadata="sizePreview"
        />
      </div>
    </template>
  </main>
</template>

<style scoped lang="scss">
:global(body) {
  margin: 0;
  overflow: hidden;
}
main {
  --ui-font-family: 'Geist Variable', 'Microsoft YaHei UI', sans-serif;
  --ui-control-padding-x-sm: 10px;
  display: flex;
  flex-direction: column;
  height: 100vh;
  font: 13px/1.4 var(--ui-font-family);
  color: var(--gt-color-text);
  background: var(--gt-color-surface);
  user-select: none;
}
header,
section {
  app-region: drag;
  padding: 0 52px 0 16px;
}
.controls,
.alert,
.player-bar,
.rates,
.sources,
.actions,
.meter,
.save {
  display: flex;
  align-items: center;
  gap: 10px;
}
.controls,
.alert {
  flex: 1;
  justify-content: space-between;
}
button,
a,
gt-checkbox,
gt-button,
gt-icon-button {
  app-region: no-drag;
}
button,
a {
  color: inherit;
  font: inherit;
  border: 0;
  border-radius: var(--ui-radius-xs);
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid var(--gt-color-primary);
    outline-offset: 2px;
  }
}
svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.close,
.grip {
  position: absolute;
  right: 9px;
  top: calc(50% - 14px);
}
.grip {
  app-region: drag;
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  cursor: move;
  color: var(--gt-color-text-muted);
  svg {
    stroke-width: 4;
  }
}
.time {
  cursor: move;
  display: grid;
  gap: 2px;
  font-variant-numeric: tabular-nums;
  strong {
    font:
      600 17px/1.2 'Geist Mono Variable',
      monospace;
  }
  span {
    color: var(--theme-ink-secondary);
    font-size: 11px;
    text-align: center;
  }
}
.rates {
  gap: 2px;
  background: var(--gt-color-surface-muted);
  border: 1px solid var(--gt-color-border);
  border-radius: var(--ui-radius-sm);
  padding: 3px;
  span {
    font-size: 11px;
    margin: 0 5px;
    font-weight: 600;
    color: var(--theme-ink-secondary);
  }
  button {
    width: 27px;
    height: 26px;
    padding: 0;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    background: transparent;
    &:hover {
      background: var(--gt-color-overlay);
    }
    &[aria-pressed='true'] {
      color: var(--gt-color-primary-action-text);
      background: var(--gt-color-primary-action);
    }
  }
}
.meter {
  width: 155px;
  justify-content: center;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  strong {
    min-width: 50px;
    border-left: 1px solid var(--gt-color-border);
    padding-left: 12px;
  }
  &::before {
    content: '';
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--gt-color-text-muted);
  }
}
[data-phase='recording'] .meter::before {
  background: var(--gt-color-danger);
}
.sources {
  white-space: nowrap;
  gap: 14px;
}
.actions {
  gap: 6px;
}
i {
  display: inline-block;
  width: 10px;
  height: 10px;
  background: currentColor;
  &.start {
    border-radius: 50%;
  }
  &.play {
    clip-path: polygon(10% 0, 100% 50%, 10% 100%);
  }
  &.pause {
    background: linear-gradient(90deg, currentColor 35%, transparent 35% 65%, currentColor 65%);
  }
  &.stop {
    border-radius: 2px;
    color: var(--gt-color-danger);
  }
}
.alert,
.notice {
  color: var(--gt-color-danger);
}
.notice {
  padding: 4px 16px 10px;
}
.player-bar {
  flex: 0 0 56px;
  strong {
    font-size: 15px;
  }
  .summary {
    font-variant-numeric: tabular-nums;
    color: var(--theme-ink-secondary);
    margin-right: auto;
  }
}
[data-phase='preview'] .close {
  top: 14px;
}
.save {
  gap: 6px;
  text-decoration: none;
  background: var(--gt-color-primary-action);
  color: var(--gt-color-primary-action-text);
  font-weight: 600;
  padding: 7px 12px;
  border-radius: var(--ui-radius-sm);
  &:hover {
    background: var(--gt-color-primary-action-hover);
  }
}
.player {
  display: flex;
  overflow: auto;
  min-height: 0;
  flex: 1;
  background: #000;
}
video {
  margin: auto;
  flex: none;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.original-size video:not(:fullscreen) {
  width: var(--clip-width);
  height: var(--clip-height);
}
@media (max-width: 639px) {
  .controls {
    display: grid;
    grid-template-columns: 1fr 1fr;
    justify-items: center;
    gap: 6px;
    padding: 8px 44px 8px 8px;
  }
  .sources {
    gap: 8px;
  }
}
@media (max-width: 540px) {
  .player-bar .summary {
    display: none;
  }
  .scale {
    margin-left: auto;
  }
}
</style>
