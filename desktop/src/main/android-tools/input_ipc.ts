import { app, type BrowserWindow, ipcMain, screen } from 'electron';
import * as nativeCore from '@guyantools/core';
import { appConfigManager } from '../app-config/manager';
import { androidAdbService, androidToolchain } from './index';
import {
  AndroidInputRouter,
  parseNativeInputEvent,
  type InputRouterDependencies,
  type WindowsInputBridge,
} from './input_router';
import { AndroidUhidSession } from './android_uhid_service';
import { assertAndroidSender, validateInputConfigPatch } from './ipc_guards';
import fs from 'node:fs';
import path from 'node:path';

const inputDebugLog = (message: string) => {
  try {
    const file = path.join(app.getPath('userData'), 'android-input-debug.log');
    fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`);
  } catch {
    /* diagnostics must never affect input handling */
  }
};

type NativeInputCore = {
  windowsInputStart?: (
    options: string,
    callback: (error: unknown, event?: unknown) => void
  ) => void;
  windowsInputStop?: () => void;
  windowsInputGetCursor?: () => number[];
  windowsInputSetCursor?: (x: number, y: number) => void;
  windowsInputSetBlocked?: (blocked: boolean) => void;
};
const nativeInput = nativeCore as unknown as NativeInputCore;
const nativeBridge: WindowsInputBridge = {
  start: (listener, policy) => {
    if (process.platform !== 'win32' || !nativeInput.windowsInputStart)
      throw new Error('ANDROID_INPUT_BRIDGE_UNAVAILABLE');
    nativeInput.windowsInputStart(JSON.stringify(policy), (first, payload) => {
      const event = parseNativeInputEvent(first, payload);
      if (event) listener(event);
    });
  },
  stop: () => nativeInput.windowsInputStop?.(),
  getCursor: () => {
    const [x = 0, y = 0] = nativeInput.windowsInputGetCursor?.() ?? [];
    return { x, y };
  },
  setCursor: (x, y) => nativeInput.windowsInputSetCursor?.(x, y),
  setBlocked: (blocked) => nativeInput.windowsInputSetBlocked?.(blocked),
};
const routerDependencies: InputRouterDependencies = {
  bridge: nativeBridge,
  uhid: new AndroidUhidSession(androidToolchain),
};
const router = new AndroidInputRouter(routerDependencies);
const cleanups: Array<() => void> = [];
let active = false;

export function registerAndroidInputIpcHandlers(getMainWindow: () => BrowserWindow | null) {
  if (cleanups.length) return;
  let owner: Electron.WebContents | undefined;
  const release = () => {
    owner = undefined;
    if (router.status().running) void router.stop('window-closed');
  };
  cleanups.push(() => owner?.removeListener('destroyed', release));
  function handle(channel: string, handler: Parameters<typeof ipcMain.handle>[1]) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      assertAndroidSender(event, getMainWindow());
      if (owner !== event.sender) {
        owner?.removeListener('destroyed', release);
        owner = event.sender;
        owner.once('destroyed', release);
      }
      return handler(event, ...args);
    });
    cleanups.push(() => ipcMain.removeHandler(channel));
  }
  const updateScreenSize = () => {
    const { size, scaleFactor } = screen.getPrimaryDisplay();
    routerDependencies.screen = {
      width: Math.round(size.width * scaleFactor),
      height: Math.round(size.height * scaleFactor),
    };
  };
  cleanups.push(
    router.onStatus((status) => {
      active = status.running;
      if (status.errorCode) console.warn('[android-input] status:', status.errorCode);
      if (owner && !owner.isDestroyed()) owner.send('android:input-status', status);
    })
  );
  handle('android:get-input-config', () => appConfigManager.getCachedConfig().androidInput);
  handle('android:update-input-config', async (_event, value: unknown) => {
    const patch = validateInputConfigPatch(value);
    if (patch.deviceSerial !== undefined) {
      const device = androidAdbService.getDevice(patch.deviceSerial);
      if (!device || device.state !== 'device') throw new Error('ANDROID_DEVICE_NOT_FOUND');
    }
    const config = await appConfigManager.updateConfig({ androidInput: patch });
    return config.androidInput;
  });
  handle('android:get-input-status', () => router.status());
  handle('android:start-input-sharing', async () => {
    inputDebugLog('ipc start begin');
    if (active) throw new Error('ANDROID_INPUT_ALREADY_RUNNING');
    const config = appConfigManager.getCachedConfig().androidInput;
    const device = androidAdbService.getDevice(config.deviceSerial);
    if (!device || device.state !== 'device') throw new Error('ANDROID_DEVICE_NOT_FOUND');
    updateScreenSize();
    const status = await router.start(config);
    inputDebugLog(`ipc start complete state=${status.state} running=${status.running}`);
    active = status.running;
    return status;
  });
  handle('android:stop-input-sharing', async (_event, reason?: unknown) => {
    inputDebugLog(`ipc stop reason=${String(reason)}`);
    await router.stop(typeof reason === 'string' ? reason : 'user');
    active = false;
  });
  handle('android:toggle-input-sharing', async () => {
    inputDebugLog(
      `ipc toggle begin state=${router.status().state} running=${router.status().running}`
    );
    const status = await router.toggle();
    inputDebugLog(
      `ipc toggle complete state=${status.state} running=${status.running} error=${status.errorCode ?? ''}`
    );
    active = status.running;
    return status;
  });
}

export async function disposeAndroidInput() {
  for (const cleanup of cleanups.splice(0)) cleanup();
  await router.stop('shutdown');
  active = false;
}
