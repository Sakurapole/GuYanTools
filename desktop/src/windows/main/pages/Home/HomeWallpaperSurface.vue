<script lang="ts" setup>
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import type { HomeWallpaperSelection } from '@/contracts/home_wallpaper';

const props = defineProps<{ source: HomeWallpaperSelection; opacity?: number }>();
const emit = defineEmits<{ ready: [value: boolean]; configure: [] }>();
const video = ref<HTMLVideoElement>();
const active = ref(false);
const error = ref('');
const revision = ref(0);
const api = window.homeWallpaperApi;
let current = '';
let reconnects = 0;
let removeRefresh: (() => void) | undefined;

function syncVisibility() {
  active.value = !document.hidden;
}

function activate() {
  document.addEventListener('visibilitychange', syncVisibility);
  removeRefresh ??= api?.onRefresh((lease) => {
    if (current === lease && active.value) revision.value++;
  });
  syncVisibility();
}

function deactivate() {
  document.removeEventListener('visibilitychange', syncVisibility);
  removeRefresh?.();
  removeRefresh = undefined;
  active.value = false;
}

// The main process only returns the verified, dedicated wallpaper window.
// No screen fallback, audio track or arbitrary renderer-selected source.
const sourceKey = computed(() => JSON.stringify(props.source));
watch(
  [active, sourceKey, revision],
  async ([enabled, key], previous, cleanup) => {
    if (previous?.[1] !== key || !enabled) reconnects = 0;
    error.value = '';
    emit('ready', false);
    if (!enabled || !video.value) return;
    if (!api || !navigator.mediaDevices?.getUserMedia) {
      error.value = '当前环境无法显示动态壁纸';
      return;
    }
    const element = video.value;
    const lease = crypto.randomUUID();
    current = lease;
    let live = true;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    let retry: number | undefined;
    function release() {
      if (!live) return;
      live = false;
      if (current === lease) current = '';
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (element.srcObject === stream) element.srcObject = null;
      void api?.stop(lease).catch(() => {});
      emit('ready', false);
    }
    cleanup(() => {
      window.clearTimeout(retry);
      release();
    });
    const fail = () => {
      if (!live) return;
      error.value = '动态壁纸不可用，已显示自定义背景';
      release();
    };
    try {
      const source = await api.start(lease, JSON.parse(sourceKey.value));
      if (!live) return;
      if (!/^window:[1-9]\d*:0$/.test(source.sourceId)) throw new Error('无效的壁纸窗口');
      const capture: MediaTrackConstraints & { mandatory: Record<string, string | number> } = {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: source.sourceId,
          maxFrameRate: 30,
        },
      };
      timer = window.setTimeout(fail, 7500);
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: capture });
      if (!live) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error('没有壁纸视频轨道');
      track.addEventListener(
        'ended',
        () => {
          if (!live) return;
          // A display or driver change can recreate the player window before
          // Wallpaper Engine updates its selection. Reacquire only this source.
          if (!active.value || reconnects >= 2) {
            fail();
            return;
          }
          release();
          retry = window.setTimeout(() => {
            if (active.value) revision.value++;
          }, 900 * ++reconnects);
        },
        { once: true }
      );
      element.srcObject = stream;
      await element.play();
      if (!live) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        reconnects = 0;
      }, 60000);
      emit('ready', true);
    } catch {
      fail();
    }
  },
  { flush: 'post' }
);
onMounted(activate);
onActivated(activate);
onDeactivated(deactivate);
onBeforeUnmount(deactivate);
</script>

<template>
  <video
    ref="video"
    class="home-wallpaper-surface"
    :style="{ opacity: opacity ?? 1 }"
    muted
    autoplay
    playsinline
    aria-hidden="true"
  />
  <button v-if="error" class="home-wallpaper-error" type="button" @click="emit('configure')">
    {{ error }} · 重新选择
  </button>
</template>

<style scoped lang="scss">
.home-wallpaper-surface {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}
.home-wallpaper-error {
  position: absolute;
  z-index: 4;
  bottom: 20px;
  right: 16px;
  padding: 8px 12px;
  background: var(--ui-menu-bg);
  color: var(--ui-text-primary);
  border: 1px solid var(--ui-border-subtle);
  box-shadow: var(--ui-shadow-md);
  border-radius: var(--ui-radius-sm);
  cursor: pointer;
}
</style>
