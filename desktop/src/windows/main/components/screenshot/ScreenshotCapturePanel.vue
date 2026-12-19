<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import IconRenderer from '../ui/IconRenderer.vue';
import UiButton from '../ui/UiButton.vue';
import UiIconButton from '../ui/UiIconButton.vue';
import { useScreenshotStore } from '../../stores/screenshot_store';

const store = useScreenshotStore();
const latestResult = computed(() => store.latestResult);
const imageSrc = computed(() =>
  latestResult.value ? `data:image/png;base64,${latestResult.value.image.pngBase64}` : ''
);
const stateLabel = computed(() => {
  switch (store.sessionState?.state) {
    case 'selecting':
      return '正在等待框选';
    case 'editing':
      return '正在编辑截图';
    case 'outputting':
      return '正在输出截图';
    case 'cancelled':
      return '截图已取消';
    case 'failed':
      return '截图插件异常';
    default:
      return '截图';
  }
});

onMounted(() => store.ensureCaptureSubscription());
onBeforeUnmount(() => store.disposeCaptureSubscription());

async function startCapture() {
  await store.startCapture();
}
</script>

<template>
  <div v-if="store.supported" class="screenshot-capture">
    <UiIconButton
      v-if="!store.panelOpen && !store.capturing"
      class="screenshot-capture__launcher"
      variant="secondary"
      size="lg"
      shape="circle"
      title="截图"
      @click="startCapture"
    >
      <IconRenderer icon="iconify:lucide:scan-line" :size="18" />
    </UiIconButton>

    <section v-else class="screenshot-capture__panel" aria-label="截图状态和结果">
      <header class="screenshot-capture__header">
        <div class="screenshot-capture__title">
          <IconRenderer icon="iconify:lucide:scan-line" :size="16" />
          <span>{{ stateLabel }}</span>
        </div>
        <div class="screenshot-capture__header-actions">
          <UiIconButton
            v-if="store.capturing"
            variant="ghost"
            size="sm"
            shape="square"
            title="取消截图"
            @click="store.cancelCapture"
          >
            <IconRenderer icon="iconify:lucide:x" :size="15" />
          </UiIconButton>
          <UiIconButton
            v-if="!store.capturing"
            variant="ghost"
            size="sm"
            shape="square"
            title="关闭"
            @click="store.closePanel"
          >
            <IconRenderer icon="iconify:lucide:x" :size="15" />
          </UiIconButton>
        </div>
      </header>

      <div v-if="store.capturing" class="screenshot-capture__waiting">
        <IconRenderer icon="iconify:lucide:scan" :size="18" />
        <span>截图插件已打开，请在屏幕上框选区域。</span>
      </div>

      <template v-if="latestResult">
        <div class="screenshot-capture__meta">
          <span>{{ Math.round(latestResult.image.region.width) }} × {{ Math.round(latestResult.image.region.height) }}</span>
          <span>{{ latestResult.image.byteSize }} bytes</span>
        </div>

        <div class="screenshot-capture__preview">
          <img :src="imageSrc" alt="截图结果" draggable="false" />
        </div>

        <p v-if="store.error" class="screenshot-capture__error">{{ store.error }}</p>

        <footer class="screenshot-capture__footer">
          <UiButton size="sm" variant="secondary" :disabled="store.copyingToClipboard" @click="store.copyToClipboard">
            <template #prefix><IconRenderer icon="iconify:lucide:clipboard-copy" :size="13" /></template>
            {{ store.copyingToClipboard ? '复制中' : '复制' }}
          </UiButton>
          <UiButton size="sm" variant="secondary" :disabled="store.savingToFile" @click="store.saveToFile">
            <template #prefix><IconRenderer icon="iconify:lucide:download" :size="13" /></template>
            {{ store.savingToFile ? '保存中' : '保存' }}
          </UiButton>
        </footer>
      </template>
    </section>
  </div>
</template>

<style lang="scss" scoped>
.screenshot-capture {
  position: fixed;
  right: 18px;
  bottom: 58px;
  z-index: calc(var(--ui-z-sticky) + 8);
  pointer-events: none;
}

.screenshot-capture__launcher {
  display: inline-flex;
  width: 40px;
  height: 40px;
  min-height: 40px;
  pointer-events: auto;
  box-shadow: var(--ui-shadow-popover, var(--ui-shadow-lg));

  &::part(base) {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    min-height: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
  }
}

.screenshot-capture__panel {
  display: grid;
  width: min(360px, calc(100vw - 28px));
  max-height: min(620px, calc(100vh - 90px));
  gap: 10px;
  padding: 12px;
  pointer-events: auto;
  border: 1px solid color-mix(in srgb, var(--ui-border-subtle) 86%, transparent);
  border-radius: var(--ui-radius-lg);
  background: color-mix(in srgb, var(--ui-surface-elevated) 96%, transparent);
  box-shadow: var(--ui-shadow-popover, var(--ui-shadow-lg));
  color: var(--ui-text-primary);
}

.screenshot-capture__header,
.screenshot-capture__title,
.screenshot-capture__header-actions,
.screenshot-capture__meta,
.screenshot-capture__footer,
.screenshot-capture__waiting {
  display: flex;
  align-items: center;
}

.screenshot-capture__header { justify-content: space-between; gap: 12px; }
.screenshot-capture__title { gap: 7px; font-size: var(--ui-font-size-sm); font-weight: 750; }
.screenshot-capture__header-actions { gap: 4px; }
.screenshot-capture__waiting { gap: 8px; min-height: 72px; color: var(--ui-text-secondary); font-size: var(--ui-font-size-xs); }
.screenshot-capture__meta { gap: 8px; color: var(--ui-text-muted); font-size: var(--ui-font-size-xs); }
.screenshot-capture__preview { max-height: 260px; overflow: auto; border: 1px solid var(--ui-border-subtle); border-radius: var(--ui-radius-md); background: var(--ui-surface-panel); }
.screenshot-capture__preview img { display: block; width: 100%; height: auto; user-select: none; }
.screenshot-capture__error { margin: 0; color: var(--ui-danger-color); font-size: var(--ui-font-size-xs); }
.screenshot-capture__footer { justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
</style>
