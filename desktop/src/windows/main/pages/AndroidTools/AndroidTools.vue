<script lang="ts" setup>
import { computed, onActivated, onDeactivated, ref, watch, type Component } from 'vue';
import {
  Cast,
  ChevronRight,
  CircleAlert,
  CircleStop,
  Download,
  Info,
  Keyboard,
  LayoutGrid,
  Mouse,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Settings2,
  Smartphone,
  Usb,
  Volume2,
  Wifi,
  X,
  Zap,
} from '@lucide/vue';
import type {
  AndroidDevice,
  AndroidDeviceState,
  AndroidMirrorInput,
  AndroidSession,
} from '@/contracts/android-tools';
import UiButton from '../../components/ui/UiButton.vue';
import UiScrollbar from '../../components/ui/UiScrollbar.vue';
import UiSwitch from '../../components/ui/UiSwitch.vue';
import AndroidFastbootPanel from './components/AndroidFastbootPanel.vue';
import AndroidInputSharingPanel from './components/AndroidInputSharingPanel.vue';
import AndroidMirrorPanel from './components/AndroidMirrorPanel.vue';
import AndroidWirelessDialog from './components/AndroidWirelessDialog.vue';
import { useAndroidTools } from './useAndroidTools';

const {
  toolchain,
  devices,
  selectedSerial,
  selected,
  ready,
  canStart,
  sessions,
  activeSession,
  stats,
  loading,
  refreshing,
  busy,
  error,
  download,
  downloading,
  refresh,
  installTools,
  applyDevices,
  startSession,
  stopSession,
  disconnect,
  sharingSerial,
  stopSharing,
} = useAndroidTools();
const wirelessOpen = ref(false);
const duplicateOnDevice = ref(false);
const otgKeyboard = ref(true);
const otgMouse = ref(true);
const fastboot = ref<InstanceType<typeof AndroidFastbootPanel>>();
const scroll = ref<InstanceType<typeof UiScrollbar>>();
const audioSupported = computed(() => (selected.value?.sdkLevel ?? 30) >= 30);
const duplicateSupported = computed(() => (selected.value?.sdkLevel ?? 0) >= 33);
const otgSupported = computed(() => selected.value?.transport === 'adb-usb' && selected.value.usb);
const available = computed(() => !!toolchain.value?.available);
const canDisconnect = computed(
  () => selected.value?.transport === 'adb-tcpip' && !/^emulator-\d+$/.test(selectedSerial.value)
);

type AndroidFunctionId = 'mirror' | 'audio' | 'otg' | 'fastboot' | 'input';
const functionDefinitions: Array<{
  id: AndroidFunctionId;
  label: string;
  description: string;
  icon: Component;
}> = [
  {
    id: 'mirror',
    label: '屏幕投射',
    description: '通过 USB 或局域网投屏到 Windows',
    icon: Cast,
  },
  {
    id: 'audio',
    label: '音频回传',
    description: '将设备声音播放到电脑',
    icon: Volume2,
  },
  {
    id: 'otg',
    label: 'OTG 键鼠',
    description: '仅通过 OTG 共享键鼠',
    icon: Keyboard,
  },
  {
    id: 'input',
    label: '无缝键鼠共享',
    description: '将 Windows 键鼠延伸到 Android',
    icon: Mouse,
  },
  {
    id: 'fastboot',
    label: 'Fastboot',
    description: '读取变量与安全重启',
    icon: Zap,
  },
];
const pinnedFunctionIds = ref<AndroidFunctionId[]>(loadPinnedFunctions());
const activeView = ref<'collection' | 'devices' | 'tools' | AndroidFunctionId>('mirror');

function loadPinnedFunctions(): AndroidFunctionId[] {
  try {
    const raw = localStorage.getItem('android-tools-pinned-functions');
    if (!raw) return ['mirror'];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is AndroidFunctionId =>
          functionDefinitions.some((item) => item.id === id)
        )
      : ['mirror'];
  } catch {
    return ['mirror'];
  }
}

function togglePinnedFunction(id: AndroidFunctionId) {
  pinnedFunctionIds.value = pinnedFunctionIds.value.includes(id)
    ? pinnedFunctionIds.value.filter((item) => item !== id)
    : [...pinnedFunctionIds.value, id];
  try {
    localStorage.setItem('android-tools-pinned-functions', JSON.stringify(pinnedFunctionIds.value));
  } catch {
    error.value = '无法保存常用功能，本次更改只在当前页面生效。';
  }
  if (pinnedFunctionIds.value.includes(id)) activeView.value = id;
}

const pinnedFunctions = computed(() =>
  functionDefinitions.filter((item) => pinnedFunctionIds.value.includes(item.id))
);

const stateLabels: Record<AndroidDeviceState, string> = {
  device: '已连接',
  unauthorized: '未授权',
  offline: '离线',
  bootloader: 'Bootloader',
  'no-permissions': '无权限',
  unknown: '未知状态',
};

const transportLabels: Record<AndroidDevice['transport'], string> = {
  'adb-usb': 'USB',
  'adb-tcpip': '局域网',
  'fastboot-usb': 'Fastboot USB',
};

const sessionModeLabels: Record<AndroidSession['mode'], string> = {
  'mirror-control': '屏幕投射',
  'audio-only': '音频回传',
  otg: 'OTG 键鼠',
};

const sessionStatusLabels: Record<AndroidSession['status'], string> = {
  starting: '启动中',
  running: '运行中',
  stopping: '停止中',
  exited: '已退出',
  failed: '启动失败',
};

const deviceHint = computed(() => {
  const target = selected.value;
  if (!target || target.state === 'device') return '';
  if (target.state === 'unauthorized')
    return target.transport === 'adb-usb'
      ? '请在设备上允许 USB 调试授权，然后刷新设备列表。'
      : '请在手机上确认无线调试授权，必要时重新配对。';
  if (target.state === 'offline') return '当前设备已离线，请重新连接并刷新。';
  return '当前设备无法使用 ADB，请检查调试权限和连接状态。';
});

const toolSource = {
  configured: '自定义目录',
  managed: '应用托管',
  bundled: '应用内置',
  development: '开发目录',
};
const showDevice = computed(
  () =>
    activeView.value !== 'fastboot' &&
    activeView.value !== 'tools' &&
    activeView.value !== 'collection'
);
const selectedMode = computed(() =>
  functionDefinitions.find((item) => item.id === activeView.value)
);
const activeMode = computed(() =>
  activeSession.value?.mode === 'mirror-control'
    ? 'mirror'
    : activeSession.value?.mode === 'audio-only'
      ? 'audio'
      : 'otg'
);
const anySession = computed(() => Boolean(sessions.value.length || sharingSerial.value));

watch(activeView, () => {
  void scroll.value?.scrollTo({ top: 0 });
});
watch(selectedSerial, () => {
  duplicateOnDevice.value = false;
});
onActivated(() => {
  if (!loading.value) void reload();
});
onDeactivated(() => {
  wirelessOpen.value = false;
});

function openDevice(serial: string) {
  selectedSerial.value = serial;
  if (!showDevice.value) activeView.value = 'mirror';
}

function connect(devices: AndroidDevice[], address: string) {
  applyDevices(devices, address);
  activeView.value = 'mirror';
  error.value = '';
}

function startMirror(input: AndroidMirrorInput) {
  if (input.deviceSerial !== selectedSerial.value) return;
  void startSession('mirror-control', () => window.androidApi.startMirror(input));
}

function startAudio() {
  if (!audioSupported.value) return;
  void startSession('audio-only', () =>
    window.androidApi.startAudio({
      deviceSerial: selectedSerial.value,
      duplicateOnDevice: duplicateSupported.value && duplicateOnDevice.value,
    })
  );
}

function startOtg() {
  if (!otgSupported.value || (!otgKeyboard.value && !otgMouse.value)) return;
  void startSession('otg', () =>
    window.androidApi.startOtg({
      deviceSerial: selectedSerial.value,
      keyboard: otgKeyboard.value,
      mouse: otgMouse.value,
    })
  );
}

async function reload() {
  await refresh();
  if (available.value) await fastboot.value?.scan();
}
</script>

<template>
  <main class="android-tools-page">
    <header class="toolbar">
      <h1><Smartphone :size="21" />安卓工具箱</h1>
      <span class="status" :class="{ ok: available }" role="status">
        {{ loading ? '检查工具链…' : available ? 'ADB / scrcpy 就绪' : '工具链未就绪' }}
      </span>
      <UiButton
        size="sm"
        title="刷新工具链和设备"
        :disabled="refreshing || downloading"
        data-testid="android-refresh"
        @click="reload"
      >
        <template #prefix><RefreshCw :size="15" :class="{ spinning: refreshing }" /></template>刷新
      </UiButton>
    </header>
    <div class="workspace">
      <aside class="rail" aria-label="设备和工具">
        <UiScrollbar class="rail-scroll" :x="false">
          <div class="rail-top">
            <div class="rail-heading">
              <h2>
                设备 <span>({{ devices.length }})</span>
              </h2>
              <button
                class="plain"
                type="button"
                title="设备信息"
                aria-label="设备信息"
                data-testid="android-sidebar-devices"
                @click="activeView = 'devices'"
              >
                <Info :size="16" />
              </button>
            </div>
            <div class="device-list" aria-label="Android 设备">
              <button
                v-for="device in devices"
                :key="device.serial"
                type="button"
                class="device"
                :aria-pressed="device.serial === selectedSerial"
                :data-testid="'device-' + device.serial"
                :title="device.serial"
                @click="openDevice(device.serial)"
              >
                <span class="dot" :class="{ online: device.state === 'device' }" />
                <span class="device-copy">
                  <strong>{{ device.model || device.serial }}</strong>
                  <small>{{
                    device.model ? device.serial : transportLabels[device.transport]
                  }}</small>
                </span>
                <span class="transport" :title="transportLabels[device.transport]">
                  <component :is="device.transport === 'adb-usb' ? Usb : Wifi" :size="16" />
                  <small v-if="device.state !== 'device'">{{ stateLabels[device.state] }}</small>
                </span>
              </button>
              <p v-if="!devices.length" class="no-devices">
                {{ loading ? '正在查找设备…' : available ? '暂未连接设备' : '请先准备工具链' }}
              </p>
            </div>
            <button
              type="button"
              class="add-device"
              :disabled="!available || downloading"
              data-testid="wireless-open"
              @click="wirelessOpen = true"
            >
              <Plus :size="17" />无线连接
            </button>
            <nav class="shortcuts" aria-label="常用功能">
              <button
                type="button"
                class="shortcut"
                data-testid="android-sidebar-collection"
                :aria-pressed="activeView === 'collection'"
                @click="activeView = 'collection'"
              >
                <LayoutGrid :size="16" />全部功能<ChevronRight :size="14" />
              </button>
              <button
                v-for="item in pinnedFunctions"
                :key="item.id"
                type="button"
                class="shortcut"
                :aria-pressed="activeView === item.id"
                :data-testid="'android-sidebar-pinned-' + item.id"
                @click="activeView = item.id"
              >
                <component :is="item.icon" :size="16" />{{ item.label }}<Pin :size="13" />
              </button>
            </nav>
          </div>
        </UiScrollbar>
        <button
          class="tools-link"
          type="button"
          data-testid="tools-manage"
          @click="activeView = 'tools'"
        >
          <span><Settings2 :size="17" />工具链管理<ChevronRight :size="15" /></span>
          <small v-if="available"
            >ADB {{ toolchain?.versions.adb }} · scrcpy {{ toolchain?.versions.scrcpy }}</small
          >
          <small v-else>{{
            downloading ? '正在安装 ' + download.percent + '%' : '查看安装与诊断'
          }}</small>
        </button>
      </aside>
      <UiScrollbar ref="scroll" class="main-scroll" :x="false">
        <div class="workbench">
          <nav class="functions" aria-label="安卓工具箱功能">
            <button
              v-for="item in functionDefinitions"
              :key="item.id"
              type="button"
              :aria-pressed="activeView === item.id"
              :data-testid="'android-function-tab-' + item.id"
              @click="activeView = item.id"
            >
              <component :is="item.icon" :size="17" />{{ item.label }}
            </button>
          </nav>

          <div v-if="error" class="notice error" role="alert">
            <CircleAlert :size="17" /><span>{{ error }}</span>
            <button type="button" class="plain" aria-label="关闭提示" @click="error = ''">
              <X :size="16" />
            </button>
          </div>

          <div v-if="loading" class="loading" role="status">正在读取设备和会话…</div>
          <section v-else-if="activeView === 'collection'">
            <h2 class="section-title">全部功能</h2>
            <div class="android-tools-function-grid" data-testid="android-function-collection">
              <div
                v-for="item in functionDefinitions"
                :key="item.id"
                class="android-tools-function-card surface"
              >
                <button class="function-action" type="button" @click="activeView = item.id">
                  <component :is="item.icon" :size="20" />
                  <span
                    ><strong>{{ item.label }}</strong
                    ><small>{{ item.description }}</small></span
                  >
                </button>
                <button
                  class="plain"
                  type="button"
                  :data-testid="'pin-function-' + item.id"
                  :aria-pressed="pinnedFunctionIds.includes(item.id)"
                  :aria-label="
                    (pinnedFunctionIds.includes(item.id) ? '取消固定' : '固定') + item.label
                  "
                  @click="togglePinnedFunction(item.id)"
                >
                  <component :is="pinnedFunctionIds.includes(item.id) ? PinOff : Pin" :size="16" />
                </button>
              </div>
            </div>
          </section>

          <section
            v-else-if="!available || activeView === 'tools'"
            class="surface feature toolchain"
          >
            <h2><Settings2 :size="19" />工具链管理</h2>
            <div
              v-if="!available"
              class="notice"
              role="alert"
              data-testid="android-toolchain-error"
            >
              <CircleAlert :size="17" /><span
                ><strong>工具链不可用</strong
                >{{
                  toolchain?.errorMessage || '请下载 Windows x64 工具链，或在设置中选择已有目录。'
                }}</span
              >
            </div>
            <dl class="values" v-if="toolchain">
              <div>
                <dt>状态</dt>
                <dd>
                  {{ available ? '可用' : '未就绪' }} · {{ toolchain.platform }} /
                  {{ toolchain.architecture }}
                </dd>
              </div>
              <div v-if="toolchain.rootPath">
                <dt>{{ toolchain.source ? toolSource[toolchain.source] : '安装目录' }}</dt>
                <dd>{{ toolchain.rootPath }}</dd>
              </div>
              <div v-if="available">
                <dt>版本</dt>
                <dd>
                  ADB {{ toolchain.versions.adb }} · scrcpy {{ toolchain.versions.scrcpy }} ·
                  Fastboot {{ toolchain.versions.fastboot }}
                </dd>
              </div>
              <div v-if="available">
                <dt>无缝键鼠服务</dt>
                <dd>
                  {{
                    toolchain.inputServiceAvailable === false
                      ? '未安装，不影响投屏和音频回传'
                      : '可用'
                  }}
                </dd>
              </div>
            </dl>
            <p>
              从 Google 和 GitHub 下载 Platform-Tools 37.0.1 与 scrcpy
              4.1，校验后切换到应用托管目录。自定义目录中的文件将保留。
            </p>
            <div
              v-if="downloading"
              data-testid="android-toolchain-progress"
              role="status"
              class="progress"
            >
              <progress max="100" :value="download.percent" /><span
                >{{ download.current || '准备下载' }} · {{ download.percent }}%</span
              >
            </div>
            <div class="actions">
              <UiButton
                variant="primary"
                data-testid="download-android-toolchain"
                :disabled="
                  !toolchain ||
                  toolchain.platform !== 'win32' ||
                  toolchain.architecture !== 'x64' ||
                  downloading ||
                  anySession
                "
                @click="installTools"
              >
                <template #prefix><Download :size="16" /></template
                >{{ downloading ? '正在安装…' : available ? '重新下载安装' : '下载并安装工具链' }}
              </UiButton>
              <UiButton v-if="available" @click="activeView = 'mirror'">返回投屏</UiButton>
              <UiButton v-else :disabled="refreshing || downloading" @click="refresh"
                >重新检查</UiButton
              >
            </div>
            <p v-if="anySession">请先停止正在运行的会话，再更新工具链。</p>
          </section>

          <AndroidFastbootPanel v-else-if="activeView === 'fastboot'" ref="fastboot" />
          <template v-else>
            <div v-if="selected" class="device-heading">
              <h2>{{ selected.model || selected.serial }}</h2>
              <span class="status" :class="{ ok: ready }"
                >{{ transportLabels[selected.transport] }} {{ stateLabels[selected.state] }}</span
              >
              <span v-if="selected.model" class="serial">序列号 {{ selected.serial }}</span>
              <span v-if="selected.androidVersion">Android {{ selected.androidVersion }}</span>
              <UiButton
                v-if="canDisconnect"
                class="disconnect"
                size="sm"
                variant="ghost"
                :disabled="!!activeSession || sharingSerial === selectedSerial || !!busy"
                data-testid="disconnect-wireless"
                @click="disconnect(selectedSerial)"
                >断开连接</UiButton
              >
            </div>
            <div v-if="deviceHint" class="notice" role="status">
              <CircleAlert :size="16" />{{ deviceHint }}
            </div>
            <div
              v-if="
                activeSession && selectedMode && activeMode !== activeView && activeView !== 'input'
              "
              class="notice"
            >
              <Info :size="16" />此设备正在使用{{
                sessionModeLabels[activeSession.mode]
              }}，请先停止该会话。
            </div>

            <section
              v-if="activeView === 'devices'"
              class="surface feature"
              data-testid="android-device-information"
            >
              <h2><Info :size="18" />设备信息</h2>
              <dl v-if="selected" class="values">
                <div>
                  <dt>序列号</dt>
                  <dd>{{ selected.serial }}</dd>
                </div>
                <div>
                  <dt>型号</dt>
                  <dd>{{ selected.model || '未提供' }}</dd>
                </div>
                <div>
                  <dt>产品代号</dt>
                  <dd>{{ selected.product || '未提供' }}</dd>
                </div>
                <div>
                  <dt>系统版本</dt>
                  <dd>
                    {{ selected.androidVersion ? 'Android ' + selected.androidVersion : '未读取' }}
                  </dd>
                </div>
                <div>
                  <dt>SDK 级别</dt>
                  <dd>{{ selected.sdkLevel ?? '未读取' }}</dd>
                </div>
              </dl>
              <p v-else>连接 USB 并允许调试，或添加局域网设备。</p>
              <div class="actions">
                <UiButton variant="primary" @click="activeView = 'mirror'">前往投屏</UiButton>
              </div>
            </section>

            <AndroidMirrorPanel
              v-else-if="activeView === 'mirror'"
              :device="selected"
              :session="activeSession"
              :stats="activeSession && stats[activeSession.sessionId]"
              :can-start="canStart"
              :busy="!!busy"
              @wireless="wirelessOpen = true"
              @start="startMirror"
              @stop="stopSession"
            />
            <section
              v-else-if="activeView === 'audio'"
              class="surface feature"
              data-testid="android-function-content-audio"
            >
              <h2><Volume2 :size="20" />音频回传</h2>
              <p>只将设备声音传到 Windows，手机画面保持不变。部分应用可能限制音频采集。</p>
              <p v-if="selected && !audioSupported" class="notice" data-testid="audio-unsupported">
                Android 11 及以上才支持音频回传。
              </p>
              <p v-else-if="selected?.sdkLevel === 30" class="notice">
                Android 11 设备需要在启动音频回传时保持解锁。
              </p>
              <div v-if="duplicateSupported" class="setting">
                手机同时播放声音<UiSwitch
                  v-model="duplicateOnDevice"
                  aria-label="手机同时播放声音"
                  :disabled="!canStart"
                  data-testid="duplicate-audio"
                />
              </div>
              <p v-else-if="selected && audioSupported">
                Android 13 及以上可以让手机和电脑同时播放声音。
              </p>
              <div class="actions">
                <UiButton
                  variant="primary"
                  :disabled="!canStart || !audioSupported"
                  data-testid="start-audio"
                  @click="startAudio"
                  >开始音频回传</UiButton
                >
              </div>
            </section>
            <section
              v-else-if="activeView === 'otg'"
              class="surface feature"
              data-testid="android-function-content-otg"
            >
              <h2><Keyboard :size="20" />OTG 键鼠</h2>
              <p>
                通过 USB 直接控制手机，不传输画面或声音。切换 USB 模式时，设备可能暂时从 ADB
                列表中消失。
              </p>
              <p v-if="selected && !otgSupported" class="notice">
                OTG 仅支持 USB 连接，请选择有线设备。
              </p>
              <div class="setting">
                使用键盘<UiSwitch
                  v-model="otgKeyboard"
                  aria-label="使用键盘"
                  :disabled="!canStart || !otgSupported"
                />
              </div>
              <div class="setting">
                使用鼠标<UiSwitch
                  v-model="otgMouse"
                  aria-label="使用鼠标"
                  :disabled="!canStart || !otgSupported"
                />
              </div>
              <div class="actions">
                <UiButton
                  variant="primary"
                  :disabled="!canStart || !otgSupported || (!otgKeyboard && !otgMouse)"
                  data-testid="start-otg"
                  @click="startOtg"
                  >启动 OTG 键鼠</UiButton
                >
              </div>
            </section>
            <AndroidInputSharingPanel
              v-else-if="activeView === 'input'"
              :device-serial="selectedSerial"
              :device-ready="ready"
              :service-available="toolchain?.inputServiceAvailable !== false"
            />
            <p v-if="!selected && (activeView === 'audio' || activeView === 'otg')" class="notice">
              请先连接一台已授权的 Android 设备。
            </p>
          </template>

          <section
            v-if="!loading && (available || anySession)"
            class="sessions"
            aria-label="运行中的会话"
          >
            <h2>运行中的会话</h2>
            <p v-if="!anySession" class="sessions-empty">暂无运行中的会话</p>
            <article v-if="sharingSerial" class="session surface">
              <span class="session-icon"><Mouse :size="18" /></span>
              <div class="session-copy">
                <div>
                  <strong>{{ sharingSerial }}</strong><span class="session-mode"
                    >无缝键鼠共享 · 运行中</span
                  >
                </div>
                <small>双击 Esc 可紧急释放键鼠</small>
              </div>
              <UiButton class="stop" size="sm" data-testid="stop-sharing" @click="stopSharing">
                <template #prefix><CircleStop :size="15" /></template>停止共享
              </UiButton>
            </article>
            <article v-for="session in sessions" :key="session.sessionId" class="session surface">
              <span class="session-icon"
                ><component
                  :is="
                    session.mode === 'mirror-control'
                      ? Cast
                      : session.mode === 'otg'
                        ? Keyboard
                        : Volume2
                  "
                  :size="18"
              /></span>
              <div class="session-copy">
                <div>
                  <strong>{{
                    devices.find((item) => item.serial === session.deviceSerial)?.model ||
                    session.deviceSerial
                  }}</strong>
                  <span class="session-mode"
                    >{{ sessionModeLabels[session.mode] }} ·
                    {{ sessionStatusLabels[session.status] }}</span
                  >
                </div>
                <small
                  >{{ session.deviceSerial
                  }}<template v-if="session.mode === 'mirror-control'">
                    ·
                    {{
                      session.keyboard === 'disabled'
                        ? '仅查看'
                        : session.keyboard.toUpperCase() +
                          ' 键盘 / ' +
                          session.mouse.toUpperCase() +
                          ' 鼠标'
                    }}</template
                  ></small
                >
              </div>
              <span
                v-if="stats[session.sessionId]"
                class="stats"
                :data-testid="'mirror-stats-' + session.sessionId"
                title="scrcpy 最近一秒的渲染帧率和跳帧数，静止画面会降低帧率"
              >
                <span v-if="stats[session.sessionId].width"
                  >{{ stats[session.sessionId].width }} × {{ stats[session.sessionId].height }} ·
                </span>
                <strong>{{ stats[session.sessionId].fps }} fps</strong>
                <span v-if="stats[session.sessionId].skipped">
                  · 跳过 {{ stats[session.sessionId].skipped }} 帧</span
                >
              </span>
              <UiButton
                class="stop"
                size="sm"
                :disabled="!!busy || session.status === 'stopping'"
                :data-testid="'stop-' + session.sessionId"
                @click="stopSession(session.sessionId)"
              >
                <template #prefix><CircleStop :size="15" /></template>停止
              </UiButton>
            </article>
          </section>
        </div>
      </UiScrollbar>
    </div>
    <AndroidWirelessDialog
      v-if="wirelessOpen"
      @close="wirelessOpen = false"
      @connected="connect"
      @paired="refresh"
    />
  </main>
</template>

<style lang="scss" scoped>
@use './android-tools';
</style>
