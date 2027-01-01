<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { Cast, ChevronDown, Plus, SlidersHorizontal, Square } from '@lucide/vue';
import {
  ANDROID_MIRROR_PROFILES,
  ANDROID_MIRROR_FRAME_RATES,
  androidMirrorBitRate,
  type AndroidDevice,
  type AndroidMirrorBuffer,
  type AndroidMirrorFrameRate,
  type AndroidMirrorInput,
  type AndroidMirrorStats,
  type AndroidMirrorProfile,
  type AndroidSession,
  type AndroidVideoCodec,
} from '@/contracts/android-tools';
import UiButton from '../../../components/ui/UiButton.vue';
import UiSelect from '../../../components/ui/UiSelect.vue';
import UiStateCard from '../../../components/ui/UiStateCard.vue';
import UiSwitch from '../../../components/ui/UiSwitch.vue';

const props = defineProps<{
  device?: AndroidDevice;
  session?: AndroidSession;
  stats?: AndroidMirrorStats;
  canStart: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{
  start: [input: AndroidMirrorInput];
  stop: [sessionId: string];
  wireless: [];
}>();

const qualityLabels: Record<AndroidMirrorProfile, string> = {
  turbo: '极速',
  smooth: '流畅',
  balanced: '均衡',
  hd: '高清',
};
const frameRates = ANDROID_MIRROR_FRAME_RATES.map((fps) => ({ label: fps + ' fps', value: fps }));
const buffers = [
  { label: '0 ms · 低延迟', value: 0 },
  { label: '16 ms', value: 16 },
  { label: '32 ms', value: 32 },
];
const inputs = [
  { label: 'UHID', value: 'uhid' },
  { label: 'SDK', value: 'sdk' },
];
const codecs = [
  { label: '自动', value: 'auto' },
  { label: 'H.264', value: 'h264' },
  { label: 'VP8', value: 'vp8' },
];
const codec = ref<'auto' | AndroidVideoCodec>('auto');
const codecName = computed(() =>
  codec.value === 'auto' && profile.value === 'turbo'
    ? '自动'
    : codec.value === 'vp8'
      ? 'VP8'
      : 'H.264'
);
const profile = ref<AndroidMirrorProfile>('balanced');
const maxFps = ref<AndroidMirrorFrameRate>(60);
const bufferMs = ref<AndroidMirrorBuffer>(0);
const audio = ref(true);
const control = ref(true);
const fullscreen = ref(false);
const keyboard = ref<'uhid' | 'sdk'>('uhid');
const mouse = ref<'uhid' | 'sdk'>('uhid');
const audioSupported = computed(() => (props.device?.sdkLevel ?? 30) >= 30);
const mirroring = computed(() => props.session?.mode === 'mirror-control');
const locked = computed(() => props.busy || Boolean(props.session));
const wireless = computed(() => props.device?.transport === 'adb-tcpip');
function chooseProfile(key: AndroidMirrorProfile) {
  profile.value = key;
  maxFps.value = ANDROID_MIRROR_PROFILES[key].defaultFps;
}

watch(
  () => props.device?.serial,
  () => {
    chooseProfile(wireless.value ? 'smooth' : 'balanced');
    bufferMs.value = 0;
  },
  { immediate: true }
);

function start() {
  if (!props.canStart || !props.device) return;
  emit('start', {
    deviceSerial: props.device.serial,
    profile: profile.value,
    maxFps: maxFps.value,
    codec: codec.value,
    bufferMs: bufferMs.value,
    audio: audio.value && audioSupported.value,
    control: control.value,
    keyboard: keyboard.value,
    mouse: mouse.value,
    fullscreen: fullscreen.value,
  });
}
</script>

<template>
  <div class="projection" data-testid="android-function-content-mirror">
    <figure class="projection-illustration">
      <svg
        aria-hidden="true"
        viewBox="0 0 420 230"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linejoin="round"
      >
        <path d="M24 196h372" stroke="var(--ui-text-subtle)" stroke-dasharray="4 4" opacity=".6" />
        <rect x="38" y="48" width="76" height="148" rx="10" fill="var(--panel)" />
        <rect
          x="44"
          y="60"
          width="64"
          height="124"
          rx="4"
          fill="var(--tint)"
          stroke="var(--primary-color)"
          stroke-width="1"
        />
        <path d="M68 54h16" stroke-linecap="round" />
        <path
          d="M44 152l18-26 14 16 14-24 18 34v32H44Z"
          fill="var(--mountain)"
          stroke-width="1.2"
        />
        <circle cx="92" cy="84" r="6" fill="var(--panel)" stroke-width="1.2" />
        <path d="M126 122h66" stroke-dasharray="4 3" />
        <path
          v-if="wireless || !device"
          d="M150 106q12-9 24 0M144 96q18-15 36 0"
          stroke="var(--primary-color)"
          stroke-linecap="round"
        />
        <path
          v-else
          d="M154 105v-8h12v8m-16 0h20v4q0 6-6 6h-8q-6 0-6-6zM160 115v7"
          stroke-linecap="round"
          fill="var(--panel)"
        />
        <circle cx="160" cy="122" r="4" fill="var(--primary-color)" stroke-width="1.2" />
        <rect x="204" y="34" width="180" height="124" rx="8" fill="var(--panel)" />
        <rect
          x="212"
          y="42"
          width="164"
          height="106"
          rx="3"
          fill="var(--tint)"
          stroke="var(--primary-color)"
          stroke-width="1"
        />
        <path d="M282 158l-6 38h36l-6-38M262 196h64" fill="var(--panel)" stroke-linecap="round" />
        <path
          d="M212 124l40-36 34 24 36-36 54 48v24H212Z"
          fill="var(--mountain)"
          stroke-width="1.2"
        />
        <circle cx="344" cy="64" r="8" fill="var(--panel)" stroke-width="1.2" />
      </svg>
      <figcaption>
        {{
          mirroring && session?.status === 'running'
            ? '正在 Windows 独立窗口中投屏'
            : '画面将在 Windows 独立窗口中显示'
        }}
      </figcaption>
    </figure>

    <div v-if="!device" class="projection-empty">
      <UiStateCard
        class="guide"
        state="empty"
        title="未发现 Android 设备"
        description="连接 USB 并开启 USB 调试后，在手机上允许这台电脑调试。手机和电脑在同一局域网时，也可以无线连接。"
      />
      <UiButton variant="primary" @click="emit('wireless')">
        <template #prefix><Plus :size="16" /></template>无线连接
      </UiButton>
    </div>
    <div v-else-if="mirroring && session" class="projection-settings live">
      <div class="heading">
        <h3>投屏状态</h3>
        <span
          >scrcpy<template v-if="stats">
            · {{ stats.codec === 'vp8' ? 'VP8' : 'H.264' }}</template
          ></span
        >
      </div>
      <div class="live-counter" role="status">
        <template v-if="session.status === 'running' && stats">
          <strong>{{ stats.fps }}</strong> fps
        </template>
        <span v-else>{{
          session.status === 'starting'
            ? '正在连接设备…'
            : session.status === 'stopping'
              ? '正在停止…'
              : '等待帧率数据…'
        }}</span>
      </div>
      <dl class="stream-data">
        <div>
          <dt>画面尺寸</dt>
          <dd>{{ stats?.width && stats?.height ? stats.width + ' × ' + stats.height : '—' }}</dd>
        </div>
        <div>
          <dt>最近一秒跳帧</dt>
          <dd>{{ stats ? stats.skipped + ' 帧' : '—' }}</dd>
        </div>
        <div>
          <dt>键鼠控制</dt>
          <dd>
            {{
              session.keyboard === 'disabled'
                ? '仅查看'
                : session.keyboard.toUpperCase() + ' / ' + session.mouse.toUpperCase()
            }}
          </dd>
        </div>
      </dl>
      <p class="hint">
        {{
          stats && stats.skipped > 2
            ? '显示端跳帧较多时，可停止投屏后选择流畅档或降低帧率上限。'
            : '这里显示最近一秒的渲染帧率。手机画面静止时，帧率会自动降低。'
        }}
      </p>
      <UiButton
        block
        size="lg"
        variant="secondary"
        class="launch"
        :disabled="busy || session.status === 'stopping'"
        data-testid="stop-mirror"
        @click="emit('stop', session.sessionId)"
      >
        <template #prefix><Square :size="16" /></template
        >{{
          session.status === 'stopping'
            ? '正在停止…'
            : session.status === 'starting'
              ? '取消启动'
              : '停止投屏'
        }}
      </UiButton>
    </div>
    <div v-else class="projection-settings">
      <div class="heading">
        <h3>投屏设置</h3>
        <span>scrcpy · {{ codecName }}</span>
      </div>
      <div class="quality">
        <span>画质预设</span>
        <div class="profiles" role="group" aria-label="画质预设">
          <button
            v-for="(label, key) in qualityLabels"
            :key="key"
            type="button"
            :aria-pressed="profile === key"
            :disabled="locked"
            :data-testid="'profile-' + key"
            @click="chooseProfile(key)"
          >
            {{ label }}
          </button>
        </div>
        <dl class="params">
          <div>
            <dt>最长边</dt>
            <dd>{{ ANDROID_MIRROR_PROFILES[profile].maxSize }} px</dd>
          </div>
          <div>
            <dt>帧率上限</dt>
            <dd>{{ maxFps }} fps</dd>
          </div>
          <div>
            <dt>码率</dt>
            <dd>{{ androidMirrorBitRate(profile, maxFps) }} Mbps</dd>
          </div>
        </dl>
        <p v-if="profile === 'turbo'" class="hint turbo-hint">
          降低分辨率以优先保持流畅。{{
            codec === 'auto'
              ? '首次启动会检查设备编码能力。'
              : '实际帧率取决于手机刷新率和编码能力。'
          }}
        </p>
      </div>
      <div class="option">
        <span>音频同步</span>
        <UiSwitch
          :model-value="audio && audioSupported"
          :disabled="locked || !audioSupported"
          aria-label="音频同步"
          data-testid="mirror-audio"
          @update:model-value="audio = $event"
        />
      </div>
      <p v-if="!audioSupported" class="hint">Android 11 及以上才支持音频回传，当前仅传输画面。</p>
      <p v-else-if="audio && device.sdkLevel === 30" class="hint">
        Android 11 设备需要在启动音频回传时保持解锁。
      </p>
      <div class="option">
        <span>允许键鼠控制</span>
        <UiSwitch
          v-model="control"
          :disabled="locked"
          aria-label="允许键鼠控制"
          data-testid="mirror-control"
        />
      </div>
      <details class="advanced">
        <summary>
          <SlidersHorizontal :size="15" />高级设置<ChevronDown class="chevron" :size="15" />
        </summary>
        <div class="advanced-fields">
          <label
            >帧率上限<UiSelect
              v-model="maxFps"
              size="sm"
              aria-label="帧率上限"
              data-testid="max-fps"
              :options="frameRates"
              :disabled="locked"
          /></label>
          <label
            >视频缓冲<UiSelect
              v-model="bufferMs"
              size="sm"
              aria-label="视频缓冲"
              data-testid="video-buffer"
              :options="buffers"
              :disabled="locked"
          /></label>
          <label
            >视频编码<UiSelect
              v-model="codec"
              size="sm"
              aria-label="视频编码"
              data-testid="video-codec"
              :options="codecs"
              :disabled="locked"
          /></label>
          <div class="option">
            <span>全屏启动</span
            ><UiSwitch v-model="fullscreen" :disabled="locked" aria-label="全屏启动" />
          </div>
          <template v-if="control">
            <label
              >键盘模式<UiSelect
                v-model="keyboard"
                size="sm"
                aria-label="键盘模式"
                :options="inputs"
                :disabled="locked"
            /></label>
            <label
              >鼠标模式<UiSelect
                v-model="mouse"
                size="sm"
                aria-label="鼠标模式"
                :options="inputs"
                :disabled="locked"
            /></label>
          </template>
        </div>
        <p class="hint">高帧率取决于设备和画面变化。网络抖动时可增加缓冲，画面也会稍晚显示。</p>
        <p v-if="codec === 'vp8'" class="hint">
          VP8 需要兼容的 scrcpy 和设备编码器，启动不支持时会尝试 H.264。
        </p>
        <p v-if="control" class="hint">
          UHID 可能需要设置手机的实体键盘布局。部分设备需额外允许调试控制，SDK
          模式对中文输入有限制。
        </p>
      </details>
      <UiButton
        block
        size="lg"
        variant="primary"
        class="launch"
        data-testid="start-mirror"
        :disabled="!canStart"
        @click="start"
      >
        <template #prefix><Cast :size="18" /></template>开始投屏
      </UiButton>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.projection {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(330px, 42%, 460px);
  border-radius: var(--ui-layout-card-radius, 12px);
  border: 1px solid var(--line);
  background: var(--android-sheen, none), var(--panel);
  box-shadow: var(--android-edge, none);
  backdrop-filter: var(--android-panel-filter, none);
  overflow: hidden;
  --mountain: color-mix(in srgb, var(--primary-color) 38%, var(--panel));
}
.projection-illustration {
  --grid-line: color-mix(in srgb, var(--accent) 7%, transparent);
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 18px;
  margin: 0;
  padding: 24px 16px;
  border-inline-end: 1px solid var(--line);
  color: var(--accent);
  background:
    linear-gradient(var(--grid-line) 1px, transparent 1px) center / 22px 22px,
    linear-gradient(to right, var(--grid-line) 1px, transparent 1px) center / 22px 22px,
    var(--illustration-base, color-mix(in srgb, var(--primary-color) 4%, var(--panel)));
  svg {
    width: min(100%, 420px);
    height: auto;
  }
  figcaption {
    color: var(--ui-text-secondary);
    text-align: center;
    font-size: 13px;
  }
}
.projection-empty,
.projection-settings {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: clamp(18px, 2cqi, 28px);
}
.projection-empty {
  align-items: center;
  justify-content: center;
  gap: 18px;
}
.guide {
  --gt-state-card-border-color: transparent;
  --gt-state-card-shadow: none;
  --gt-state-card-background: transparent;
  --gt-state-card-description-color: var(--ui-text-secondary);
  --gt-state-card-description-max-width: 280px;
  --gt-state-card-gap: 12px;
}
.guide::part(label) {
  display: none;
}
.guide::part(description) {
  font-size: 13px;
  line-height: 1.8;
}
.live {
  gap: 14px;
}
.live-counter {
  color: var(--accent);
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-variant-numeric: tabular-nums;
  min-height: 72px;
  strong {
    font-size: 46px;
    font-weight: 550;
    letter-spacing: -0.03em;
  }
  span {
    margin: auto 0;
  }
}
.stream-data {
  font-variant-numeric: tabular-nums;
  div {
    display: flex;
    gap: 8px;
    justify-content: space-between;
    align-items: center;
    min-height: 41px;
    border-top: 1px solid var(--line);
  }
}
.live .launch {
  margin-top: auto;
}
.heading,
.option,
summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
h3,
dl,
dd,
p {
  margin: 0;
}
h3 {
  font-size: 16px;
  font-weight: 600;
}
.heading span,
dt,
.hint,
.quality > span,
label {
  font-size: 12px;
  color: var(--ui-text-secondary);
}
.quality {
  margin: 22px 0 10px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--line);
}
.profiles {
  display: flex;
  gap: 2px;
  margin: 8px 0 14px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--tint);
  button {
    flex: 1;
    padding: 7px 2px;
    border-radius: 6px;
    border: 0;
    color: var(--ui-text-secondary);
    font: inherit;
    background: transparent;
    cursor: pointer;
    &:hover:not(:disabled) {
      color: var(--accent);
    }
    &[aria-pressed='true'] {
      color: var(--accent);
      font-weight: 600;
      box-shadow: 0 1px 3px var(--line);
      background: var(--ui-surface-base);
    }
    &:disabled {
      cursor: default;
    }
  }
}
.params {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  font-variant-numeric: tabular-nums;
  dd {
    margin-top: 2px;
    font-weight: 550;
    white-space: nowrap;
  }
}
.option {
  min-height: 44px;
  font-weight: 500;
}
.option + .option {
  border-top: 1px solid var(--line);
}
summary {
  cursor: pointer;
  color: var(--ui-text-secondary);
  font-size: 13px;
  padding: 10px 0;
  list-style: none;
  .chevron {
    margin-inline-start: auto;
  }
  &:hover {
    color: var(--accent);
  }
}
details[open] .chevron {
  transform: rotate(180deg);
}
.advanced-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 4px 0 10px;
  label {
    display: grid;
    min-width: 0;
    gap: 5px;
  }
  .option {
    align-self: end;
    min-height: 34px;
    font-size: 13px;
  }
}
.hint + .hint {
  margin-top: 6px;
}
.hint {
  line-height: 1.6;
}
.turbo-hint {
  margin-top: 10px;
}
.launch {
  margin-top: 12px;
}
button:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
@container workbench (max-width: 620px) {
  .projection {
    grid-template-columns: minmax(0, 1fr);
  }
  .projection-illustration {
    flex-direction: row;
    padding: 10px 16px;
    gap: 10px;
    border-inline-end: 0;
    border-bottom: 1px solid var(--line);
    svg {
      max-width: 160px;
      width: 43%;
    }
    figcaption {
      max-width: 150px;
      font-size: 12px;
    }
  }
  .quality {
    margin-top: 14px;
    padding-bottom: 14px;
  }
}
</style>
