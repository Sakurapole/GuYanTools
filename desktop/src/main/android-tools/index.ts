import { AndroidToolchainManager } from './toolchain';
import { AdbDeviceService } from './adb_service';
import { ScrcpySessionService } from './scrcpy_service';
import { FastbootService } from './fastboot_service';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { ANDROID_TOOLCHAIN_DOWNLOAD_DIR } from '../constants/paths';
import { downloadAndInstallAndroidToolchain } from './downloader';
import type {
  AndroidToolchainDownloadProgress,
  AndroidToolchainStatus,
} from '@/contracts/android-tools';

const downloadEmitter = new EventEmitter();
let downloadProgress: AndroidToolchainDownloadProgress = { phase: 'idle', percent: 0 };
let downloadPromise: Promise<AndroidToolchainStatus> | null = null;
let downloadAbort: AbortController | undefined;
let configuredToolchainPath = '';
let persistConfiguredToolchainPath: ((nextPath: string) => Promise<void>) | undefined;

function getConfiguredToolchainPath() {
  return configuredToolchainPath || undefined;
}

function getManagedToolchainPath() {
  return path.join(ANDROID_TOOLCHAIN_DOWNLOAD_DIR, `${process.platform}-${process.arch}`);
}

export const androidToolchain = new AndroidToolchainManager({
  getConfiguredRootPath: getConfiguredToolchainPath,
  getManagedRootPath: getManagedToolchainPath,
});
export const androidAdbService = new AdbDeviceService(androidToolchain);
export const androidScrcpyService = new ScrcpySessionService(androidToolchain, androidAdbService);
export const androidFastbootService = new FastbootService(androidToolchain);

export function setAndroidToolchainConfiguredPath(nextPath: string | undefined) {
  configuredToolchainPath = nextPath?.trim() ?? '';
}

export function setAndroidToolchainPathPersistence(handler: (nextPath: string) => Promise<void>) {
  persistConfiguredToolchainPath = handler;
}

let initialized = false;

export async function initializeAndroidTools() {
  if (initialized) return androidToolchain.verify();
  const status = await androidToolchain.verify();
  if (!status.available) return status;
  await androidAdbService.initialize();
  await androidAdbService.listDevices();
  initialized = true;
  return status;
}

export async function disposeAndroidTools() {
  downloadAbort?.abort();
  await androidScrcpyService.dispose();
  androidAdbService.dispose();
  await downloadPromise?.catch((): undefined => undefined);
  initialized = false;
}

export function getAndroidToolchainDownloadStatus() {
  return { ...downloadProgress };
}

export function onAndroidToolchainDownloadProgress(
  listener: (progress: AndroidToolchainDownloadProgress) => void
) {
  downloadEmitter.on('progress', listener);
  return () => downloadEmitter.off('progress', listener);
}

function checkIdle() {
  if (
    androidScrcpyService
      .listSessions()
      .some((session) => ['starting', 'running', 'stopping'].includes(session.status))
  ) {
    throw new Error('ANDROID_TOOLCHAIN_BUSY');
  }
}

function reportProgress(progress: AndroidToolchainDownloadProgress) {
  downloadProgress = { ...progress };
  downloadEmitter.emit('progress', downloadProgress);
}

async function installManagedToolchain(signal: AbortSignal) {
  reportProgress({ phase: 'downloading', percent: 0 });
  await downloadAndInstallAndroidToolchain(
    getManagedToolchainPath(),
    reportProgress,
    signal,
    checkIdle
  );
  signal.throwIfAborted();
  await persistConfiguredToolchainPath?.('');
  setAndroidToolchainConfiguredPath('');
  const status = await androidToolchain.verify();
  if (!status.available) throw new Error(status.errorMessage ?? 'ANDROID_TOOL_UNAVAILABLE');
  reportProgress({ phase: 'completed', percent: 100, current: 'Android 工具链已安装' });
  return status;
}

export async function downloadAndroidToolchain() {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new Error('ANDROID_PLATFORM_UNSUPPORTED');
  if (downloadPromise) return downloadPromise;
  checkIdle();
  downloadAbort = new AbortController();
  downloadPromise = installManagedToolchain(downloadAbort.signal)
    .catch((error) => {
      reportProgress({
        phase: 'failed',
        percent: 0,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      throw error;
    })
    .finally(() => {
      downloadAbort = undefined;
      downloadPromise = null;
    });
  return downloadPromise;
}
