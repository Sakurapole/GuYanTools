<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { Play, Square } from '@lucide/vue';
import UiSelect from '../../../components/ui/UiSelect.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiCard from '../../../components/ui/UiCard.vue';
import type {
  AndroidInputConfig,
  AndroidInputState,
  AndroidInputStatus,
} from '@/contracts/android-tools';

const props = withDefaults(
  defineProps<{ deviceSerial: string; deviceReady: boolean; serviceAvailable?: boolean }>(),
  { serviceAvailable: true }
);
const config = ref<AndroidInputConfig | null>(null);
const status = ref<AndroidInputStatus>({
  state: 'windows',
  running: false,
  deviceSerial: '',
  virtualCursor: { x: 0, y: 0 },
});
const error = ref('');
const busy = ref(false);
const placements = [
  { label: '左侧', value: 'left' },
  { label: '右侧', value: 'right' },
  { label: '上方', value: 'top' },
  { label: '下方', value: 'bottom' },
];
let removeStatus: (() => void) | undefined;

const api = computed(() => window.androidApi?.input);
const running = computed(() => status.value.running);
const stateLabel: Record<AndroidInputState, string> = {
  windows: 'Windows',
  entering: '进入中',
  android: 'Android',
  returning: '返回中',
  suspended: '已暂停',
};
const errorLabels: Record<string, string> = {
  ANDROID_DEVICE_NOT_FOUND: '当前设备不可用，请在设备信息中选择一台已授权设备。',
  ANDROID_INPUT_BRIDGE_UNAVAILABLE: '系统输入桥接不可用，请确认当前运行环境为 Windows x64。',
  ANDROID_UHID_START_FAILED:
    'Android 输入服务启动失败，请检查 USB 调试和设备授权，并确认工具链包含 UHID 服务。',
  ANDROID_UHID_DISCONNECTED: 'Android 输入服务已断开，Windows 键鼠已恢复。',
  ANDROID_TOOL_UNAVAILABLE: 'Android 工具链缺少 UHID 服务文件，请重新安装或更新工具链。',
};
function errorMessage(cause: unknown) {
  const raw = cause instanceof Error ? cause.message : String(cause);
  const code = Object.keys(errorLabels).find((key) => raw.includes(key));
  return code ? errorLabels[code] : raw || '操作失败，请检查设备连接和工具链状态。';
}

async function load() {
  if (!api.value) return;
  try {
    config.value = await api.value.getConfig();
    status.value = await api.value.getStatus();
  } catch (cause) {
    error.value = errorMessage(cause);
  }
}
async function update(patch: Partial<AndroidInputConfig>) {
  if (!api.value || busy.value || running.value) return;
  busy.value = true;
  try {
    config.value = await api.value.updateConfig(patch);
    error.value = '';
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    busy.value = false;
  }
}
async function startOrStop(reason = 'user') {
  if (!api.value || busy.value) return;
  busy.value = true;
  try {
    if (running.value) await api.value.stop(reason);
    else {
      if (
        !config.value ||
        !props.deviceReady ||
        !props.deviceSerial ||
        props.serviceAvailable === false
      )
        return;
      const deviceSerial = props.deviceSerial;
      if (config.value.deviceSerial !== deviceSerial) {
        config.value = await api.value.updateConfig({ deviceSerial });
      }
      if (!props.deviceReady || props.deviceSerial !== deviceSerial) return;
      status.value = await api.value.start();
    }
    status.value = await api.value.getStatus();
    error.value = '';
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    busy.value = false;
  }
}
async function toggle() {
  try {
    status.value = (await api.value?.toggle()) ?? status.value;
  } catch (cause) {
    error.value = errorMessage(cause);
  }
}

onMounted(() => {
  void load();
  removeStatus = api.value?.onStatus((next) => {
    status.value = next;
  });
});
onUnmounted(() => removeStatus?.());
</script>

<template>
  <UiCard
    class="android-input-sharing-panel"
    padding="lg"
    radius="md"
    data-testid="android-input-sharing-panel"
  >
    <div class="android-tools-panel__heading">
      <div>
        <h2>无缝键鼠共享</h2>
        <p>将鼠标从屏幕边缘移入 Android，使用快捷键或反向边缘返回。</p>
      </div>
      <span
        class="android-tools-status"
        :class="{
          'android-tools-status--ok': running,
          'android-tools-status--error': status.state === 'suspended',
        }"
        ><span class="android-tools-status__dot" />{{ stateLabel[status.state] }}</span
      >
    </div>
    <fieldset v-if="config" class="android-input-sharing-form" :disabled="busy || running">
      <label
        >Android 位置
        <UiSelect
          aria-label="Android 位置"
          :options="placements"
          :model-value="config.placement"
          :disabled="busy || running"
          @update:model-value="update({ placement: $event as AndroidInputConfig['placement'] })"
      /></label>
      <label
        >Android 宽度（像素）<input
          type="number"
          min="320"
          max="16384"
          :value="config.androidWidth"
          @change="update({ androidWidth: Number(($event.target as HTMLInputElement).value) })"
      /></label>
      <label
        >Android 高度（像素）<input
          type="number"
          min="320"
          max="16384"
          :value="config.androidHeight"
          @change="update({ androidHeight: Number(($event.target as HTMLInputElement).value) })"
      /></label>
      <label
        >边缘延迟（毫秒）<input
          type="number"
          min="0"
          max="5000"
          :value="config.edgeDelayMs"
          @change="update({ edgeDelayMs: Number(($event.target as HTMLInputElement).value) })"
      /></label>
      <label
        >边缘阻力（像素）<input
          type="number"
          min="1"
          max="100"
          :value="config.edgeThresholdPx"
          @change="update({ edgeThresholdPx: Number(($event.target as HTMLInputElement).value) })"
      /></label>
      <label
        >切换快捷键<input
          :value="config.toggleShortcut"
          @change="update({ toggleShortcut: ($event.target as HTMLInputElement).value })"
      /></label>
      <label class="android-input-sharing-check"
        ><input
          type="checkbox"
          :checked="config.preserveWinKey"
          @change="update({ preserveWinKey: ($event.target as HTMLInputElement).checked })"
        />保留 Win 键</label
      >
      <label class="android-input-sharing-check"
        ><input
          type="checkbox"
          :checked="config.preserveAltTab"
          @change="update({ preserveAltTab: ($event.target as HTMLInputElement).checked })"
        />保留 Alt+Tab</label
      >
      <label class="android-input-sharing-check"
        ><input
          type="checkbox"
          :checked="config.preserveVolumeKeys"
          @change="update({ preserveVolumeKeys: ($event.target as HTMLInputElement).checked })"
        />保留音量键</label
      >
    </fieldset>
    <div
      v-if="config"
      class="android-input-sharing-preview"
      :data-placement="config.placement"
      aria-label="Android 屏幕位置预览"
    >
      <span>Windows</span><strong>Android</strong>
    </div>
    <div class="android-tools-actions">
      <UiButton
        variant="primary"
        size="sm"
        :disabled="
          busy ||
          (!running &&
            (!deviceReady || !props.deviceSerial || !config || serviceAvailable === false))
        "
        data-testid="input-start-stop"
        @click="startOrStop()"
        ><template #prefix><component :is="running ? Square : Play" :size="15" /></template
        >{{ running ? '停止共享' : '开始共享' }}</UiButton
      ><UiButton variant="secondary" size="sm" :disabled="!running" @click="toggle"
        >切换目标</UiButton
      ><UiButton
        variant="ghost"
        size="sm"
        :disabled="!running"
        data-testid="input-emergency"
        @click="startOrStop('emergency')"
        >紧急释放</UiButton
      >
    </div>
    <p v-if="running" class="android-tools-help">
      正在共享到 {{ status.deviceSerial }}，双击 Esc 可紧急释放。
    </p>
    <p v-else-if="serviceAvailable === false" class="android-tools-help">
      缺少独立的 Android UHID 服务，请在设置中选择包含该服务的工具链。投屏和音频不受影响。
    </p>
    <p v-else-if="!deviceReady" class="android-tools-help">请先选择一台已授权的 Android 设备。</p>
    <p
      v-if="error || status.errorCode"
      class="android-tools-alert android-tools-alert--error"
      role="alert"
    >
      {{ error || status.errorMessage || status.errorCode }}
    </p>
  </UiCard>
</template>

<style lang="scss" scoped>
.android-input-sharing-panel {
  border-radius: var(--ui-layout-card-radius, var(--ui-radius-md));
  .surface-acrylic &,
  .surface-liquid-glass & {
    --gt-card-background: var(--panel);
    --ui-card-shadow: var(--android-edge, none);
    background-image: var(--android-sheen, none);
    backdrop-filter: var(--android-panel-filter, none);

    &::part(base) {
      background: transparent;
    }
  }
}
.android-tools-panel__heading,
.android-tools-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.android-tools-panel__heading {
  justify-content: space-between;
  margin-bottom: 20px;
}
h2 {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
}
p {
  font-size: 13px;
  line-height: 1.65;
  color: var(--ui-text-secondary);
  margin: 8px 0 0;
}
.android-tools-alert--error {
  color: var(--ui-state-error);
}
.android-tools-status--ok {
  color: var(--ui-state-success);
}
fieldset {
  margin: 0;
  border: 0;
  padding: 0;
  min-width: 0;
}
.android-input-sharing-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 210px), 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.android-input-sharing-form label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-xs);
  font-weight: 650;
}
.android-input-sharing-form input:not([type='checkbox']),
.android-input-sharing-form select {
  min-width: 0;
  min-height: var(--ui-control-height-sm);
  box-sizing: border-box;
  padding: 6px 10px;
  border: var(--ui-border-width-thin) solid var(--ui-input-border);
  border-radius: var(--ui-radius-sm);
  background: var(--ui-input-bg);
  color: var(--ui-input-text);
  font: inherit;
}
.android-input-sharing-check {
  flex-direction: row !important;
  align-items: center;
  gap: 8px !important;
  margin-top: 8px;
}
.android-input-sharing-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 58px;
  margin-bottom: 14px;
  border: var(--ui-border-width-thin) dashed var(--ui-border-subtle);
  border-radius: var(--ui-radius-sm);
  color: var(--ui-text-secondary);
  font-size: var(--ui-font-size-xs);
}
.android-input-sharing-preview strong {
  display: grid;
  min-width: 84px;
  min-height: 34px;
  place-items: center;
  border: var(--ui-border-width-thin) solid var(--ui-border-accent-soft);
  border-radius: var(--ui-radius-sm);
  color: var(--ui-text-primary);
  font-size: var(--ui-font-size-sm);
}
.android-input-sharing-preview[data-placement='left'],
.android-input-sharing-preview[data-placement='top'] {
  flex-direction: row-reverse;
}
.android-input-sharing-preview[data-placement='top'] {
  flex-direction: column-reverse;
}
.android-input-sharing-preview[data-placement='bottom'] {
  flex-direction: column;
}
</style>
