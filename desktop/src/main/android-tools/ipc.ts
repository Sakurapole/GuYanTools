import { type BrowserWindow, ipcMain } from 'electron';
import type {
  AndroidDeviceEvent,
  AndroidSessionEvent,
  AndroidToolchainDownloadProgress,
} from '@/contracts/android-tools';
import {
  androidAdbService,
  androidFastbootService,
  androidScrcpyService,
  androidToolchain,
  downloadAndroidToolchain,
  getAndroidToolchainDownloadStatus,
  onAndroidToolchainDownloadProgress,
} from './index';
import {
  assertAndroidSender,
  validateDeviceSerial,
  validateFastbootVarNames,
  validateMirrorInput,
  validateSessionId,
  validateWirelessAddress,
  validateWirelessPair,
} from './ipc_guards';

const cleanups: Array<() => void> = [];

function requireRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('ANDROID_PAYLOAD_INVALID');
  return value as Record<string, unknown>;
}

export function registerAndroidToolsIpcHandlers(getMainWindow: () => BrowserWindow | null) {
  if (cleanups.length) return;
  function send(channel: string, data: unknown) {
    const target = getMainWindow();
    if (target && !target.isDestroyed() && !target.webContents.isDestroyed())
      target.webContents.send(channel, data);
  }
  let owner: Electron.WebContents | undefined;
  let stopDevices: (() => void) | undefined;
  async function requireToolchain(event: Electron.IpcMainInvokeEvent) {
    const status = await androidToolchain.verify(true);
    // The main window may have been destroyed while version checks were in flight.
    assertAndroidSender(event, getMainWindow());
    if (owner !== event.sender) throw new Error('ANDROID_SENDER_INVALID');
    if (!status.available) throw new Error(status.errorCode ?? 'ANDROID_TOOL_UNAVAILABLE');
  }
  const onDestroyed = () => {
    stopDevices?.();
    stopDevices = undefined;
    owner = undefined;
    void androidScrcpyService.stopSessionsForOwner(undefined);
  };
  cleanups.push(() => {
    owner?.removeListener('destroyed', onDestroyed);
    stopDevices?.();
    owner = undefined;
  });
  function handle(channel: string, listener: Parameters<typeof ipcMain.handle>[1]) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      assertAndroidSender(event, getMainWindow());
      if (owner !== event.sender) {
        owner?.removeListener('destroyed', onDestroyed);
        owner = event.sender;
        owner.once('destroyed', onDestroyed);
      }
      return listener(event, ...args);
    });
    cleanups.push(() => ipcMain.removeHandler(channel));
  }

  function ensureDeviceBroadcast() {
    stopDevices ??= androidAdbService.onDevicesChanged((event: AndroidDeviceEvent) =>
      send('android:devices-changed', event)
    );
  }

  handle('android:get-toolchain-status', async () => androidToolchain.verify());
  handle('android:get-toolchain-download-status', async () => getAndroidToolchainDownloadStatus());
  handle('android:download-toolchain', async () => downloadAndroidToolchain());
  handle('android:list-devices', async (event) => {
    await requireToolchain(event);
    ensureDeviceBroadcast();
    return androidAdbService.listDevices();
  });
  handle('android:pair-wireless', async (event, input: unknown) => {
    const pair = validateWirelessPair(input);
    await requireToolchain(event);
    ensureDeviceBroadcast();
    await androidAdbService.pairWireless(pair);
  });
  handle('android:connect-wireless', async (event, input: unknown) => {
    const address = validateWirelessAddress(input);
    await requireToolchain(event);
    ensureDeviceBroadcast();
    return androidAdbService.connectWireless(address);
  });
  handle('android:disconnect-wireless', async (event, input: unknown) => {
    const serial = validateDeviceSerial(input);
    await requireToolchain(event);
    if (androidScrcpyService.isBusy(serial)) throw new Error('ANDROID_DEVICE_BUSY');
    return androidAdbService.disconnectWireless(serial);
  });
  handle('android:list-sessions', async () => androidScrcpyService.listSessions());
  handle('android:start-mirror', async (event, input: unknown) => {
    await requireToolchain(event);
    return androidScrcpyService.startMirror(validateMirrorInput(input));
  });
  handle('android:start-audio', async (event, input: unknown) => {
    await requireToolchain(event);
    const payload = requireRecord(input);
    if (payload.duplicateOnDevice !== undefined && typeof payload.duplicateOnDevice !== 'boolean') {
      throw new Error('ANDROID_PAYLOAD_INVALID');
    }
    return androidScrcpyService.startAudio({
      deviceSerial: validateDeviceSerial(payload.deviceSerial),
      duplicateOnDevice: payload.duplicateOnDevice as boolean | undefined,
    });
  });
  handle('android:start-otg', async (event, input: unknown) => {
    await requireToolchain(event);
    const payload = requireRecord(input);
    if (payload.keyboard !== undefined && typeof payload.keyboard !== 'boolean')
      throw new Error('ANDROID_PAYLOAD_INVALID');
    if (payload.mouse !== undefined && typeof payload.mouse !== 'boolean')
      throw new Error('ANDROID_PAYLOAD_INVALID');
    return androidScrcpyService.startOtg({
      deviceSerial: validateDeviceSerial(payload.deviceSerial),
      keyboard: payload.keyboard as boolean | undefined,
      mouse: payload.mouse as boolean | undefined,
    });
  });
  handle('android:stop-session', async (_event, sessionId: unknown) => {
    await androidScrcpyService.stopSession(validateSessionId(sessionId));
  });
  handle('android:fastboot-list-devices', async (event) => {
    await requireToolchain(event);
    return androidFastbootService.listDevices();
  });
  handle('android:fastboot-get-vars', async (event, serial: unknown, names: unknown) => {
    await requireToolchain(event);
    return androidFastbootService.getVars(
      validateDeviceSerial(serial),
      validateFastbootVarNames(names)
    );
  });
  handle('android:fastboot-reboot', async (event, serial: unknown, target: unknown) => {
    await requireToolchain(event);
    if (target !== undefined && target !== 'system' && target !== 'bootloader') {
      throw new Error('ANDROID_FASTBOOT_OPERATION_DENIED');
    }
    await androidFastbootService.reboot(
      validateDeviceSerial(serial),
      target as 'system' | 'bootloader' | undefined
    );
  });

  cleanups.push(
    androidScrcpyService.onSessionEvent((event: AndroidSessionEvent) =>
      send('android:session-event', event)
    ),
    androidScrcpyService.onMirrorStats((stats) => send('android:mirror-stats', stats)),
    onAndroidToolchainDownloadProgress((progress: AndroidToolchainDownloadProgress) =>
      send('android:toolchain-download-progress', progress)
    )
  );
}

export function disposeAndroidToolsIpcHandlers() {
  for (const cleanup of cleanups.splice(0)) cleanup();
}
