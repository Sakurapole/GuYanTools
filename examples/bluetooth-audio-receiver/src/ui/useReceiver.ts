import type { NativeCoreApi } from '@guyantools/plugin-sdk';
import { useWidget } from '@guyantools/plugin-sdk/vue';
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';

interface Device {
  id: string;
  name: string;
}

interface ReceiverState {
  generation: number;
  revision: number;
  devices: Device[];
  active: { sessionId: string; device: Device; connected: boolean } | null;
  issue: keyof typeof issues | null;
}

const issues = {
  unsupported: '需要 Windows 10 2004 或更高版本，并安装支持蓝牙音频的驱动。',
  noAdapter: '请检查电脑的蓝牙硬件和驱动，确认适配器支持经典蓝牙。',
  radioOff: '请在蓝牙设置中打开电脑的蓝牙，然后刷新。',
  scanFailed: '无法读取音频设备。请检查电脑的蓝牙设置，然后刷新。',
  scanTimeout: '读取设备超时。请检查电脑的蓝牙是否已开启，然后刷新。',
  deviceUnavailable: '设备已不可用。请确认它仍与电脑配对，然后刷新。',
  denied: 'Windows 拒绝了连接。请检查蓝牙权限，并关闭其他音频接收程序。',
  timeout: '连接超时。请确认设备在附近且已开启蓝牙，然后重试。',
  openFailed: '无法连接。请检查手机的媒体音频设置，必要时重新配对。',
  disconnected: '音频连接已断开。确认设备仍在附近后，可以重新连接。',
};

const permissionTip = '请在插件管理中选择完整运行，并在权限中允许「运行插件原生核心」。';
type Action = 'refresh' | 'connect' | 'disconnect' | 'settings';

function errorText(error: unknown) {
  const message = String(error);
  if (/NATIVE_CORE_HASH_MISMATCH/.test(message))
    return '原生核心校验失败，请重新安装可信的插件包。';
  if (/PERMISSION_DENIED|native\.execute/i.test(message)) return permissionTip;
  if (/ARTIFACT_UNAVAILABLE/.test(message)) return '请安装与当前 Windows 版本和架构匹配的插件包。';
  if (/RECEIVER_SETTINGS_FAILED/.test(message))
    return '无法打开蓝牙设置。请按 Win + I，在 Windows 设置中搜索「蓝牙」。';
  if (/RECEIVER_.*STALE|RECEIVER_BUSY/.test(message)) return '设备或连接已变化，请刷新后重试。';
  return '暂时无法获取接收器状态，请刷新重试。';
}

export function useReceiver(core: NativeCoreApi, allowed: boolean) {
  const widget = useWidget();
  const state = shallowRef<ReceiverState>();
  const refreshing = ref(false);
  const pending = ref<Exclude<Action, 'refresh'>>();
  const error = ref('');
  const busy = computed(
    () =>
      pending.value ??
      (refreshing.value || (allowed && !state.value && !error.value) ? 'refresh' : undefined)
  );
  const active = computed(() => state.value?.active);
  const devices = computed(() => state.value?.devices ?? []);
  const feedback = computed(
    () => error.value || (state.value?.issue ? issues[state.value.issue] : '')
  );
  let dispose: (() => void) | undefined;
  let disposed = false;
  let failedGeneration = 0;

  function apply(next: ReceiverState) {
    if (disposed || next.generation <= failedGeneration) return;
    const previous = state.value;
    if (
      previous &&
      (next.generation < previous.generation ||
        (next.generation === previous.generation && next.revision < previous.revision))
    )
      return;
    state.value = next;
    error.value = '';
  }

  async function run(action: Action, payload?: { deviceId: string } | { sessionId: string }) {
    if (disposed || !allowed || pending.value || (refreshing.value && action !== 'disconnect'))
      return;
    if (action === 'refresh') refreshing.value = true;
    else pending.value = action;
    error.value = '';
    try {
      const result = await core.invoke<ReceiverState | null>('receiver.' + action, payload);
      if (result) apply(result);
    } catch (reason) {
      if (!disposed) error.value = errorText(reason);
    } finally {
      if (action === 'refresh') refreshing.value = false;
      else pending.value = undefined;
    }
  }

  onMounted(() => {
    if (!allowed) return;
    dispose = core.onEvent(({ channel, payload }) => {
      if (channel === 'receiver.changed') apply(payload as ReceiverState);
      else if ((payload as { code?: string } | undefined)?.code === 'NATIVE_CORE_EXITED') {
        failedGeneration = state.value?.generation ?? failedGeneration;
        state.value = undefined;
        error.value = '接收器已退出，音频连接已断开。请刷新后重新连接。';
      }
    });
    if (widget.visible) void run('refresh');
  });
  watch(
    () => widget.visible,
    (visible) => {
      if (visible) void run('refresh');
    }
  );
  onUnmounted(() => {
    disposed = true;
    dispose?.();
  });

  const title = computed(() => {
    if (!allowed) return '需要原生核心权限';
    if (active.value)
      return (active.value.connected ? '已连接 ' : '正在连接 ') + active.value.device.name;
    if (!state.value && busy.value) return '正在查找音频设备';
    if (state.value?.issue === 'radioOff') return '蓝牙已关闭';
    if (state.value?.issue === 'noAdapter') return '没有可用的蓝牙适配器';
    if (state.value?.issue === 'unsupported') return '系统不支持蓝牙音频接收';
    if (feedback.value) return '未连接';
    return devices.value.length ? '选择音频来源' : '还没有可用的音频设备';
  });
  const hint = computed(() => {
    if (!allowed) return permissionTip;
    if (active.value?.connected) return '在设备上播放媒体，声音会从这台电脑的扬声器或耳机传出。';
    if (active.value) return '请保持设备在附近，并留意设备上的蓝牙提示。';
    if (feedback.value) return feedback.value;
    if (!state.value && busy.value) return '正在读取 Windows 已配对的设备。';
    return devices.value.length
      ? '连接手机或平板，在这台电脑上播放它的声音。'
      : '先在蓝牙设置中配对手机或平板，再回到这里刷新设备列表。';
  });
  return { devices, active, busy, title, hint, feedback, run };
}
