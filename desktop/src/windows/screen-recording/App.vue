<script lang="ts" setup>
import { applyAppSurface } from '@/windows/app_surface';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { UiButton, UiIconButton } from '@guyantools/ui-vue';
import type { ScreenRecordingSetup } from '@/contracts/screen_recording';

const setup = ref<ScreenRecordingSetup>();
const pixelRatio = ref(window.devicePixelRatio);
const player = ref<HTMLDivElement>();
const video = ref<HTMLVideoElement>();
const fitsOriginal = ref(false);
const preferredSize = ref<'original' | 'fit'>();
const originalSize = computed(() =>
  preferredSize.value ? preferredSize.value === 'original' : fitsOriginal.value
);
const saving = ref(false);
const saved = ref(false);
const error = ref('');
const duration = computed(() => {
  const seconds = Math.floor((setup.value?.durationMs ?? 0) / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
});
let unsubscribe: (() => void) | undefined;
let closed = false;

function close() {
  if (!saving.value) window.close();
}

function sizePreview() {
  pixelRatio.value = window.devicePixelRatio;
  if (!player.value || !setup.value) return;
  const { width, height } = player.value.getBoundingClientRect();
  fitsOriginal.value =
    Math.round(width * pixelRatio.value) >= setup.value.width &&
    Math.round(height * pixelRatio.value) >= setup.value.height;
}

function metadata() {
  const media = video.value;
  if (!media || !setup.value) return;
  if (media.videoWidth && media.videoHeight) {
    setup.value.width = media.videoWidth;
    setup.value.height = media.videoHeight;
  }
  if (!setup.value.durationMs && Number.isFinite(media.duration))
    setup.value.durationMs = Math.round(media.duration * 1000);
  sizePreview();
}

async function save() {
  if (!setup.value?.canSave || saving.value) return;
  saving.value = true;
  error.value = '';
  try {
    if ((await window.screenRecording.save()) === 'saved') saved.value = true;
  } catch {
    error.value = '保存失败，请检查插件权限和目标目录后重试';
  } finally {
    saving.value = false;
  }
}

function dispose() {
  if (closed) return;
  closed = true;
  unsubscribe?.();
  window.removeEventListener('resize', sizePreview);
  window.removeEventListener('pagehide', dispose);
}
onMounted(async () => {
  window.addEventListener('resize', sizePreview);
  window.addEventListener('pagehide', dispose, { once: true });
  let appearanceUpdated = false;
  unsubscribe = window.screenRecording.onAppearanceChanged((appearance) => {
    appearanceUpdated = true;
    applyAppSurface(appearance);
  });
  try {
    const initial = await window.screenRecording.setup();
    if (closed) return;
    setup.value = initial;
    if (!appearanceUpdated)
      applyAppSurface({ theme: initial.theme, surfaceMode: initial.surfaceMode ?? 'normal' });
  } catch {
    error.value = '无法打开本次录屏';
  }
});
onBeforeUnmount(dispose);
</script>

<template>
  <main data-phase="preview">
    <header class="player-bar">
      <strong>录屏回放</strong>
      <template v-if="setup">
        <span class="summary">{{ duration }} · {{ setup.width }} × {{ setup.height }}</span>
        <UiButton
          class="scale"
          size="sm"
          :title="originalSize ? '缩放至当前窗口' : '每个视频像素对应一个屏幕像素'"
          @click="preferredSize = originalSize ? 'fit' : 'original'"
          >{{ originalSize ? '适应窗口' : '原始大小' }}</UiButton
        >
        <UiButton v-if="setup.canSave" size="sm" variant="primary" :disabled="saving" @click="save">
          <template #prefix>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
            </svg>
          </template>
          {{ saving ? '保存中' : saved ? '另存为' : '保存视频' }}
        </UiButton>
      </template>
      <UiIconButton
        class="close"
        size="sm"
        :disabled="saving"
        :title="saved ? '关闭回放' : '关闭回放，未保存的录屏将丢弃'"
        @click="close"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6 18 18M6 18 18 6" /></svg>
      </UiIconButton>
    </header>
    <div v-if="error || setup?.notice" class="notice" role="status">
      {{ error || setup?.notice }}
    </div>
    <div
      v-if="setup"
      ref="player"
      class="player"
      :class="{ 'original-size': originalSize }"
      :style="{
        '--clip-width': setup.width / pixelRatio + 'px',
        '--clip-height': setup.height / pixelRatio + 'px',
      }"
    >
      <video
        ref="video"
        :src="setup.mediaUrl"
        aria-label="录屏回放"
        controls
        playsinline
        controlslist="nodownload"
        @loadedmetadata="metadata"
        @durationchange="metadata"
        @error="error = '无法播放此视频，可以保存后尝试本地播放器'"
      />
    </div>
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
.player-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  app-region: drag;
  padding: 0 52px 0 16px;
}
gt-button,
gt-icon-button {
  app-region: no-drag;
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
.close {
  position: absolute;
  right: 9px;
  top: 14px;
}
.notice {
  overflow-wrap: anywhere;
  color: var(--gt-color-danger);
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
@media (max-width: 540px) {
  .player-bar .summary {
    display: none;
  }
  .scale {
    margin-left: auto;
  }
}
</style>
