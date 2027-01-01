import { isIPv4 } from 'node:net';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { isAllowedFastbootGetvar } from './fastboot_args';
import {
  ANDROID_MIRROR_BUFFERS,
  ANDROID_MIRROR_FRAME_RATES,
  ANDROID_MIRROR_PROFILES,
  type AndroidInputConfig,
  type AndroidMirrorInput,
  type AndroidWirelessPairInput,
} from '@/contracts/android-tools';

export function assertAndroidSender(event: IpcMainInvokeEvent, owner: BrowserWindow | null) {
  if (
    !owner ||
    owner.isDestroyed() ||
    event.sender !== owner.webContents ||
    event.sender.isDestroyed() ||
    !event.senderFrame ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error('ANDROID_SENDER_INVALID');
  }
}

export function validateWirelessAddress(value: unknown) {
  if (typeof value !== 'string') throw new Error('ANDROID_WIRELESS_ADDRESS_INVALID');
  const match = value.trim().match(/^([\d.]+):([1-9]\d{0,4})$/);
  if (!match || !isIPv4(match[1]) || Number(match[2]) > 65535) {
    throw new Error('ANDROID_WIRELESS_ADDRESS_INVALID');
  }
  const [a, b] = match[1].split('.').map(Number);
  if (!(a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))) {
    throw new Error('ANDROID_WIRELESS_ADDRESS_INVALID');
  }
  return match[0];
}

export function validateWirelessPair(value: unknown): AndroidWirelessPairInput {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('ANDROID_PAYLOAD_INVALID');
  const { address, code } = value as Record<string, unknown>;
  if (typeof code !== 'string' || !/^\d{6}$/.test(code))
    throw new Error('ANDROID_WIRELESS_CODE_INVALID');
  return { address: validateWirelessAddress(address), code };
}

export function validateMirrorInput(value: unknown): AndroidMirrorInput {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('ANDROID_PAYLOAD_INVALID');
  const { deviceSerial, ...options } = value as Record<string, unknown>;
  for (const [key, option] of Object.entries(options)) {
    if (option === undefined) continue;
    if ((key === 'keyboard' || key === 'mouse') && (option === 'sdk' || option === 'uhid'))
      continue;
    if (
      key === 'profile' &&
      typeof option === 'string' &&
      Object.hasOwn(ANDROID_MIRROR_PROFILES, option)
    )
      continue;
    if (key === 'codec' && (option === 'auto' || option === 'h264' || option === 'vp8')) continue;
    if (key === 'maxFps' && ANDROID_MIRROR_FRAME_RATES.some((fps) => fps === option)) continue;
    if (key === 'bufferMs' && ANDROID_MIRROR_BUFFERS.some((ms) => ms === option)) continue;
    if (['audio', 'control', 'fullscreen'].includes(key) && typeof option === 'boolean') continue;
    throw new Error('ANDROID_PAYLOAD_INVALID');
  }
  return { deviceSerial: validateDeviceSerial(deviceSerial), ...options };
}

export function validateDeviceSerial(value: unknown) {
  if (typeof value !== 'string') throw new Error('ANDROID_DEVICE_NOT_FOUND');
  const serial = value.trim();
  if (!serial || serial.length > 256 || !/^[A-Za-z0-9._:-]+$/.test(serial)) {
    throw new Error('ANDROID_DEVICE_NOT_FOUND');
  }
  return serial;
}

export function validateInputConfigPatch(value: unknown): Partial<AndroidInputConfig> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('ANDROID_PAYLOAD_INVALID');
  const patch = { ...(value as Record<string, unknown>) };
  const allowed = new Set([
    'deviceSerial',
    'placement',
    'androidWidth',
    'androidHeight',
    'edgeDelayMs',
    'edgeThresholdPx',
    'toggleShortcut',
    'preserveWinKey',
    'preserveAltTab',
    'preserveVolumeKeys',
  ]);
  if (Object.keys(patch).some((key) => !allowed.has(key)))
    throw new Error('ANDROID_PAYLOAD_INVALID');
  if (patch.deviceSerial !== undefined)
    patch.deviceSerial = validateDeviceSerial(patch.deviceSerial);
  if (
    patch.placement !== undefined &&
    !['left', 'right', 'top', 'bottom'].includes(String(patch.placement))
  )
    throw new Error('ANDROID_PAYLOAD_INVALID');
  for (const key of ['androidWidth', 'androidHeight', 'edgeDelayMs', 'edgeThresholdPx']) {
    if (
      patch[key] !== undefined &&
      (!Number.isInteger(patch[key]) || Number(patch[key]) < 0 || Number(patch[key]) > 16384)
    )
      throw new Error('ANDROID_PAYLOAD_INVALID');
  }
  if (
    patch.toggleShortcut !== undefined &&
    (typeof patch.toggleShortcut !== 'string' ||
      patch.toggleShortcut.length > 64 ||
      !/^[A-Za-z0-9+ ]+$/.test(patch.toggleShortcut))
  )
    throw new Error('ANDROID_PAYLOAD_INVALID');
  for (const key of ['preserveWinKey', 'preserveAltTab', 'preserveVolumeKeys']) {
    if (patch[key] !== undefined && typeof patch[key] !== 'boolean')
      throw new Error('ANDROID_PAYLOAD_INVALID');
  }
  return patch as Partial<AndroidInputConfig>;
}

export function validateSessionId(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new Error('ANDROID_SESSION_NOT_FOUND');
  }
  return value;
}

export function validateFastbootVarNames(value: unknown) {
  if (!Array.isArray(value) || value.length > 32) {
    throw new Error('ANDROID_FASTBOOT_OPERATION_DENIED');
  }
  const names = Array.from(
    new Set(
      value.map((name) => {
        if (typeof name !== 'string' || !isAllowedFastbootGetvar(name)) {
          throw new Error('ANDROID_FASTBOOT_OPERATION_DENIED');
        }
        return name.trim();
      })
    )
  );
  return names;
}
