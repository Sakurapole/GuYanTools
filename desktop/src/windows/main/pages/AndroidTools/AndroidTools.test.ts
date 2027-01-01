import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AndroidDevice,
  AndroidMirrorStats,
  AndroidSession,
  AndroidSessionEvent,
  AndroidToolsApi,
  AndroidToolchainStatus,
  AndroidToolchainDownloadProgress,
} from '@/contracts/android-tools';
import AndroidTools from './AndroidTools.vue';
import UiStateCard from '../../components/ui/UiStateCard.vue';
import UiButton from '../../components/ui/UiButton.vue';
import { useConfirmDialog } from '../../composables/useConfirmDialog';

const pixel = (overrides: Partial<AndroidDevice> = {}): AndroidDevice => ({
  serial: 'USB-PIXEL-01',
  state: 'device',
  transport: 'adb-usb',
  model: 'Pixel 8',
  androidVersion: '14',
  sdkLevel: 34,
  usb: true,
  ...overrides,
});

const runningSession = (overrides: Partial<AndroidSession> = {}): AndroidSession => ({
  sessionId: 'session-1',
  deviceSerial: 'USB-PIXEL-01',
  mode: 'mirror-control',
  keyboard: 'uhid',
  mouse: 'uhid',
  status: 'running',
  startedAt: '2026-08-28T00:00:00.000Z',
  ...overrides,
});

function createApi(overrides: Partial<AndroidToolsApi> = {}) {
  let devicesListener:
    ((event: { devices: AndroidDevice[]; timestamp: string }) => void) | undefined;
  let sessionListener: ((event: AndroidSessionEvent) => void) | undefined;
  let statsListener: ((sample: AndroidMirrorStats) => void) | undefined;
  let downloadListener: ((progress: AndroidToolchainDownloadProgress) => void) | undefined;
  const api: AndroidToolsApi = {
    getToolchainStatus: vi.fn(
      async () =>
        ({
          available: true,
          platform: 'win32',
          architecture: 'x64',
          versions: { adb: '35.0.2', fastboot: '35.0.2', scrcpy: '3.3.1' },
        }) satisfies AndroidToolchainStatus
    ),
    listDevices: vi.fn(async () => [pixel()]),
    pairWireless: vi.fn(async () => undefined),
    connectWireless: vi.fn(async () => [
      pixel({ serial: '192.168.1.9:38515', transport: 'adb-tcpip', usb: false }),
    ]),
    disconnectWireless: vi.fn(async () => []),
    onMirrorStats: vi.fn((listener) => {
      statsListener = listener;
      return vi.fn();
    }),
    onDevicesChanged: vi.fn((listener) => {
      devicesListener = listener;
      return vi.fn();
    }),
    listSessions: vi.fn(async () => []),
    startMirror: vi.fn(async () => runningSession()),
    startAudio: vi.fn(async () =>
      runningSession({ mode: 'audio-only', keyboard: 'disabled', mouse: 'disabled' })
    ),
    startOtg: vi.fn(async () => runningSession({ mode: 'otg', keyboard: 'uhid', mouse: 'uhid' })),
    stopSession: vi.fn(async () => undefined),
    getFastbootDevices: vi.fn(async () => []),
    fastbootGetVars: vi.fn(async () => ({})),
    fastbootReboot: vi.fn(async () => undefined),
    onSessionEvent: vi.fn((listener) => {
      sessionListener = listener;
      return vi.fn();
    }),
    getToolchainDownloadStatus: vi.fn(
      async () => ({ phase: 'idle', percent: 0 }) satisfies AndroidToolchainDownloadProgress
    ),
    downloadToolchain: vi.fn(
      async () =>
        ({
          available: true,
          platform: 'win32',
          architecture: 'x64',
          versions: { adb: '37.0.1', fastboot: '37.0.1', scrcpy: '4.1' },
          source: 'managed',
        }) satisfies AndroidToolchainStatus
    ),
    onToolchainDownloadProgress: vi.fn((listener) => {
      downloadListener = listener;
      return vi.fn();
    }),
    ...overrides,
  };

  return {
    api,
    emitDevices: (devices: AndroidDevice[]) =>
      devicesListener?.({ devices, timestamp: new Date().toISOString() }),
    emitSession: (event: AndroidSessionEvent) => sessionListener?.(event),
    emitStats: (sample: AndroidMirrorStats) => statsListener?.(sample),
    emitDownload: (progress: AndroidToolchainDownloadProgress) => downloadListener?.(progress),
  };
}

const mountedPages: VueWrapper[] = [];

function mountPage(api: AndroidToolsApi) {
  window.androidApi = api;
  const wrapper = mount(AndroidTools, {
    global: {
      stubs: {
        UiDialog: { template: '<div><slot name="header"/><slot/><slot name="footer"/></div>' },
      },
    },
  });
  mountedPages.push(wrapper);
  return wrapper;
}

async function openMirrorWorkbench(wrapper: ReturnType<typeof mountPage>) {
  await wrapper.get('[data-testid="android-sidebar-pinned-mirror"]').trigger('click');
  expect(wrapper.find('[data-testid="android-function-content-mirror"]').exists()).toBe(true);
}

function actionButton(wrapper: ReturnType<typeof mountPage>, testId: string) {
  return wrapper
    .findAllComponents(UiButton)
    .find((button) => button.attributes('data-testid') === testId)!;
}

describe('AndroidTools', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem('android-tools-pinned-functions');
  });

  afterEach(() => {
    mountedPages.splice(0).forEach((wrapper) => wrapper.unmount());
  });

  it('shows a toolchain diagnostic when the bundled tools are unavailable', async () => {
    const { api } = createApi({
      getToolchainStatus: vi.fn(async () => ({
        available: false,
        platform: 'win32',
        architecture: 'x64',
        versions: {},
        errorCode: 'ANDROID_TOOL_UNAVAILABLE',
        errorMessage: '缺少 adb.exe',
      })),
    });

    const wrapper = mountPage(api);
    await flushPromises();

    expect(wrapper.text()).toContain('工具链不可用');
    expect(wrapper.text()).toContain('缺少 adb.exe');
    expect(wrapper.get('[data-testid="android-toolchain-error"]').attributes('role')).toBe('alert');
    expect(api.listDevices).not.toHaveBeenCalled();
    expect(api.listSessions).not.toHaveBeenCalled();
  });

  it('pins a function from the collection into the sidebar and opens its tab', async () => {
    localStorage.setItem('android-tools-pinned-functions', '[]');
    const { api } = createApi();
    const wrapper = mountPage(api);
    await flushPromises();

    expect(wrapper.find('[data-testid="android-sidebar-collection"]').exists()).toBe(true);
    await wrapper.get('[data-testid="android-sidebar-collection"]').trigger('click');
    expect(wrapper.get('[data-testid="android-function-collection"]').classes()).toContain(
      'android-tools-function-grid'
    );
    expect(wrapper.findAll('.android-tools-function-card')).toHaveLength(5);
    await wrapper.get('[data-testid="pin-function-mirror"]').trigger('click');
    expect(wrapper.find('[data-testid="android-sidebar-pinned-mirror"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="android-function-tab-mirror"]').exists()).toBe(true);
  });

  it('switches between device information and pinned function content', async () => {
    const { api } = createApi();
    const wrapper = mountPage(api);
    await flushPromises();
    await openMirrorWorkbench(wrapper);

    await wrapper.get('[data-testid="android-sidebar-devices"]').trigger('click');
    expect(wrapper.find('[data-testid="android-device-information"]').exists()).toBe(true);
    await wrapper.get('[data-testid="android-sidebar-pinned-mirror"]').trigger('click');
    expect(wrapper.find('[data-testid="android-function-content-mirror"]').exists()).toBe(true);
  });

  it('offers an in-app toolchain download and reloads state after completion', async () => {
    const { api } = createApi({
      getToolchainStatus: vi
        .fn()
        .mockResolvedValueOnce({
          available: false,
          platform: 'win32',
          architecture: 'x64',
          versions: {},
          errorCode: 'ANDROID_TOOL_UNAVAILABLE',
          errorMessage: '缺少 adb.exe',
        })
        .mockResolvedValueOnce({
          available: true,
          platform: 'win32',
          architecture: 'x64',
          versions: { adb: '37.0.1', fastboot: '37.0.1', scrcpy: '4.1' },
          source: 'managed',
        }),
    });
    const wrapper = mountPage(api);
    await flushPromises();
    await wrapper.get('[data-testid="download-android-toolchain"]').trigger('click');
    await flushPromises();

    expect(api.downloadToolchain).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain('ADB / scrcpy 就绪');
    expect(wrapper.find('[data-testid="start-mirror"]').exists()).toBe(true);
  });

  it('explains authorization and disables controls for unauthorized devices', async () => {
    const { api } = createApi({
      listDevices: vi.fn(async () => [pixel({ state: 'unauthorized' })]),
    });
    const wrapper = mountPage(api);
    await flushPromises();
    await openMirrorWorkbench(wrapper);

    expect(wrapper.text()).toContain('请在设备上允许 USB 调试授权');
    expect(actionButton(wrapper, 'start-mirror').props('disabled')).toBe(true);
    await wrapper.get('[data-testid="start-mirror"]').trigger('click');
    await wrapper.get('[data-testid="android-function-tab-audio"]').trigger('click');
    expect(actionButton(wrapper, 'start-audio').props('disabled')).toBe(true);
    await wrapper.get('[data-testid="start-audio"]').trigger('click');
    expect(api.startMirror).not.toHaveBeenCalled();
    expect(api.startAudio).not.toHaveBeenCalled();
  });

  it('disables audio on Android 10 and allows it on Android 11+', async () => {
    const { api } = createApi({
      listDevices: vi.fn(async () => [pixel({ androidVersion: '10', sdkLevel: 29 })]),
    });
    const wrapper = mountPage(api);
    await flushPromises();
    await openMirrorWorkbench(wrapper);

    expect(actionButton(wrapper, 'start-mirror').props('disabled')).toBe(false);
    await wrapper.get('[data-testid="android-function-tab-audio"]').trigger('click');
    expect(actionButton(wrapper, 'start-audio').props('disabled')).toBe(true);
    expect(wrapper.text()).toContain('Android 11 及以上才支持音频回传');
    await wrapper.get('[data-testid="start-audio"]').trigger('click');
    expect(api.startAudio).not.toHaveBeenCalled();
  });

  it('shows the unlock requirement for Android 11 audio capture', async () => {
    const { api } = createApi({
      listDevices: vi.fn(async () => [pixel({ androidVersion: '11', sdkLevel: 30 })]),
    });
    const wrapper = mountPage(api);
    await flushPromises();
    await openMirrorWorkbench(wrapper);

    expect(wrapper.text()).toContain('Android 11 设备需要在启动音频回传时保持解锁');
    await wrapper.get('[data-testid="android-function-tab-audio"]').trigger('click');
    expect(actionButton(wrapper, 'start-audio').props('disabled')).toBe(false);
  });

  it('teaches the user how to recover from an empty device list', async () => {
    const { api } = createApi({ listDevices: vi.fn(async () => []) });
    const wrapper = mountPage(api);
    await flushPromises();
    await openMirrorWorkbench(wrapper);

    const emptyState = wrapper.getComponent(UiStateCard);
    expect(emptyState.props('title')).toBe('未发现 Android 设备');
    expect(emptyState.props('description')).toContain('连接 USB 并开启 USB 调试后');
  });

  it('selects a device, starts mirror control, and stops the running session', async () => {
    const second = pixel({
      serial: 'USB-SAMSUNG-02',
      model: 'Galaxy S24',
      sdkLevel: 35,
      androidVersion: '15',
    });
    const session = runningSession({ deviceSerial: second.serial });
    const { api } = createApi({
      listDevices: vi.fn(async () => [pixel(), second]),
      startMirror: vi.fn(async (input) => {
        expect(input.deviceSerial).toBe(second.serial);
        return session;
      }),
      listSessions: vi.fn(async () => []),
    });
    const wrapper = mountPage(api);
    await flushPromises();
    await openMirrorWorkbench(wrapper);

    await wrapper.get(`[data-testid="device-${second.serial}"]`).trigger('click');
    await wrapper.get('[data-testid="start-mirror"]').trigger('click');
    await flushPromises();
    expect(api.startMirror).toHaveBeenCalledWith({
      deviceSerial: second.serial,
      keyboard: 'uhid',
      mouse: 'uhid',
      profile: 'balanced',
      codec: 'auto',
      bufferMs: 0,
      maxFps: 60,
      control: true,
      audio: true,
      fullscreen: false,
    });
    expect(wrapper.text()).toContain('屏幕投射 · 运行中');

    await wrapper.get(`[data-testid="stop-${session.sessionId}"]`).trigger('click');
    expect(api.stopSession).toHaveBeenCalledWith(session.sessionId);
  });

  it('shows the session failure reason returned by scrcpy', async () => {
    const failed = runningSession({
      status: 'failed',
      errorCode: 'ANDROID_SESSION_EXITED',
      errorMessage: '音频采集不可用',
    });
    const { api } = createApi({ listSessions: vi.fn(async () => [failed]) });
    const wrapper = mountPage(api);
    await flushPromises();
    await openMirrorWorkbench(wrapper);
    expect(wrapper.text()).toContain('音频采集不可用');
  });

  it('passes the selected high-refresh profile, display-only and audio switches to the native host', async () => {
    const { api, emitStats } = createApi();
    const wrapper = mountPage(api);
    await flushPromises();
    expect(wrapper.find('[data-testid="start-audio"]').exists()).toBe(false);
    await wrapper.get('[data-testid="profile-turbo"]').trigger('click');
    expect(wrapper.text()).toContain('960 px');
    expect(wrapper.text()).toContain('120 fps');
    await wrapper
      .get('[data-testid="mirror-audio"]')
      .trigger('gt-change', { detail: { checked: false } });
    await wrapper
      .get('[data-testid="mirror-control"]')
      .trigger('gt-change', { detail: { checked: false } });
    await wrapper
      .get('[data-testid="video-buffer"]')
      .trigger('gt-change', { detail: { value: 16 } });
    await wrapper.get('[data-testid="start-mirror"]').trigger('click');
    await flushPromises();
    expect(api.startMirror).toHaveBeenCalledWith(
      expect.objectContaining({
        profile: 'turbo',
        maxFps: 120,
        bufferMs: 16,
        audio: false,
        control: false,
      })
    );
    expect(wrapper.find('[data-testid="start-mirror"]').exists()).toBe(false);
    emitStats({
      sessionId: 'session-1',
      codec: 'vp8',
      fps: 57,
      skipped: 2,
      width: 432,
      height: 960,
    });
    await flushPromises();
    expect(wrapper.get('.live-counter').text()).toContain('57 fps');
    expect(wrapper.text()).toContain('VP8');
    expect(wrapper.get('.stream-data').text()).toContain('432 × 960');
    expect(wrapper.get('.stream-data').text()).toContain('2 帧');
    await wrapper.get('[data-testid="stop-mirror"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('.live-counter').exists()).toBe(false);
  });

  it('keeps a fast process failure from being overwritten by the delayed launch response', async () => {
    const { api, emitSession } = createApi();
    vi.mocked(api.startMirror).mockImplementation(async () => {
      emitSession({
        type: 'failed',
        session: runningSession({ status: 'failed', errorMessage: '无法初始化编码器' }),
        timestamp: 'now',
      });
      return runningSession({ status: 'starting' });
    });
    const wrapper = mountPage(api);
    await flushPromises();
    await wrapper.get('[data-testid="start-mirror"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('无法初始化编码器');
    expect(wrapper.find('[data-testid="stop-mirror"]').exists()).toBe(false);
    expect(actionButton(wrapper, 'start-mirror').props('disabled')).toBe(false);
  });

  it('prevents OTG on Wi-Fi and resets audio duplication after changing devices', async () => {
    const wifi = pixel({
      serial: '192.168.1.3:47131',
      transport: 'adb-tcpip',
      usb: false,
      sdkLevel: 31,
    });
    const { api } = createApi({ listDevices: vi.fn(async () => [pixel(), wifi]) });
    const wrapper = mountPage(api);
    await flushPromises();
    await wrapper.get('[data-testid="android-function-tab-audio"]').trigger('click');
    await wrapper
      .get('[data-testid="duplicate-audio"]')
      .trigger('gt-change', { detail: { checked: true } });
    await wrapper.get('[data-testid="device-192.168.1.3:47131"]').trigger('click');
    expect(wrapper.find('[data-testid="duplicate-audio"]').exists()).toBe(false);
    await wrapper.get('[data-testid="android-function-tab-otg"]').trigger('click');
    expect(actionButton(wrapper, 'start-otg').props('disabled')).toBe(true);
    await wrapper.get('[data-testid="android-function-tab-audio"]').trigger('click');
    await wrapper.get('[data-testid="start-audio"]').trigger('click');
    expect(api.startAudio).toHaveBeenCalledWith({
      deviceSerial: wifi.serial,
      duplicateOnDevice: false,
    });
  });

  it('selects and reads a separate Fastboot device and only reboots after confirmation', async () => {
    const fastboot = pixel({ serial: 'FAST-1', transport: 'fastboot-usb', state: 'bootloader' });
    const { api } = createApi({
      getFastbootDevices: vi.fn(async () => [fastboot, { ...fastboot, serial: 'FAST-2' }]),
      fastbootGetVars: vi.fn(async () => ({ product: 'panther' })),
    });
    const wrapper = mountPage(api);
    await flushPromises();
    await wrapper.get('[data-testid="android-function-tab-fastboot"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="start-mirror"]').exists()).toBe(false);
    await wrapper
      .get('[data-testid="fastboot-device"]')
      .trigger('gt-change', { detail: { value: 'FAST-2' } });
    await wrapper.get('[data-testid="read-fastboot"]').trigger('click');
    await flushPromises();
    expect(api.fastbootGetVars).toHaveBeenCalledWith('FAST-2', ['product']);
    expect(wrapper.text()).toContain('panther');
    const confirm = useConfirmDialog();
    await wrapper.get('[data-testid="reboot-system"]').trigger('click');
    expect(confirm.options.message).toContain('FAST-2');
    confirm.cancel();
    await flushPromises();
    expect(api.fastbootReboot).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="reboot-bootloader"]').trigger('click');
    confirm.confirm();
    await flushPromises();
    expect(api.fastbootReboot).toHaveBeenCalledWith('FAST-2', 'bootloader');
  });

  it('pairs with a short-lived code, requires a separate connection port, and selects the new transport', async () => {
    const { api } = createApi({ listDevices: vi.fn(async () => []) });
    const wrapper = mountPage(api);
    await flushPromises();
    await wrapper.get('[data-testid="wireless-open"]').trigger('click');
    await wrapper.get('[data-testid="wireless-pair-mode"]').trigger('click');
    await wrapper
      .get('[data-testid="pair-address"]')
      .trigger('gt-input', { detail: { value: '192.168.1.9:35439' } });
    await wrapper.get('[data-testid="pair-code"]').setValue('001234');
    await wrapper.get('[data-testid="wireless-submit"]').trigger('click');
    await flushPromises();
    expect(api.pairWireless).toHaveBeenCalledWith({ address: '192.168.1.9:35439', code: '001234' });
    expect(wrapper.find('[data-testid="pair-code"]').exists()).toBe(false);
    expect(actionButton(wrapper, 'wireless-submit').props('disabled')).toBe(true);
    expect(api.connectWireless).not.toHaveBeenCalled();
    await wrapper
      .get('[data-testid="connect-address"]')
      .trigger('gt-input', { detail: { value: '192.168.1.9:38515' } });
    await wrapper.get('[data-testid="wireless-submit"]').trigger('click');
    await flushPromises();
    expect(api.connectWireless).toHaveBeenCalledWith('192.168.1.9:38515');
    expect(wrapper.find('[data-testid="wireless-dialog"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="profile-smooth"]').attributes('aria-pressed')).toBe('true');
    await wrapper.get('[data-testid="disconnect-wireless"]').trigger('click');
    await flushPromises();
    expect(api.disconnectWireless).toHaveBeenCalledWith('192.168.1.9:38515');
    expect(wrapper.find('[data-testid="start-mirror"]').exists()).toBe(false);
  });

  it('clears rejected codes and turns an Electron-wrapped pairing error into retry guidance', async () => {
    const { api } = createApi({
      pairWireless: vi
        .fn()
        .mockRejectedValue(
          new Error(
            "Error invoking remote method 'android:pair-wireless': Error: ANDROID_WIRELESS_PAIR_FAILED"
          )
        ),
    });
    const wrapper = mountPage(api);
    await flushPromises();
    await wrapper.get('[data-testid="wireless-open"]').trigger('click');
    await wrapper.get('[data-testid="wireless-pair-mode"]').trigger('click');
    await wrapper
      .get('[data-testid="pair-address"]')
      .trigger('gt-input', { detail: { value: '192.168.1.9:35439' } });
    await wrapper.get('[data-testid="pair-code"]').setValue('123456');
    await wrapper.get('[data-testid="wireless-submit"]').trigger('click');
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-testid="pair-code"]').element.value).toBe('');
    expect(wrapper.get('[role="alert"]').text()).toContain('配对未成功');
    expect(api.connectWireless).not.toHaveBeenCalled();
  });

  it('removes all listeners when the page is unmounted', async () => {
    const deviceUnsubscribe = vi.fn();
    const sessionUnsubscribe = vi.fn();
    const statsUnsubscribe = vi.fn();
    const progressUnsubscribe = vi.fn();
    const { api } = createApi({
      onDevicesChanged: vi.fn(() => deviceUnsubscribe),
      onSessionEvent: vi.fn(() => sessionUnsubscribe),
      onMirrorStats: vi.fn(() => statsUnsubscribe),
      onToolchainDownloadProgress: vi.fn(() => progressUnsubscribe),
    });
    const wrapper = mountPage(api);
    await flushPromises();

    wrapper.unmount();
    expect(deviceUnsubscribe).toHaveBeenCalledOnce();
    expect(sessionUnsubscribe).toHaveBeenCalledOnce();
    expect(statsUnsubscribe).toHaveBeenCalledOnce();
    expect(progressUnsubscribe).toHaveBeenCalledOnce();
  });
});
