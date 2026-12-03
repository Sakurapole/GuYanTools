import { BrowserWindow, ipcMain, screen } from 'electron';
import path from 'node:path';
import type {
  ScreenshotCaptureRequest,
  ScreenshotDisplayInfo,
  ScreenshotRect,
  ScreenshotOverlayPayload,
} from '@/contracts/screenshot';
import { waitForDevServer } from '@/main/windows/wait_for_dev_server';
import { captureScreenshotFrameNative, clearScreenshotFrameNative } from './capture';

let screenshotWindow: BrowserWindow | null = null;
let screenshotWindowReady: Promise<BrowserWindow> | null = null;
let screenshotWindowLoaded = false;
let currentCaptureOptions: ScreenshotOverlayPayload | null = null;
let nativeFramePreparation: Promise<void> | null = null;
let nativeFrameKey = '';

export function prepareScreenshotWindow(): Promise<void> {
  return ensureScreenshotWindow().then((): void => undefined);
}

function prepareNativeFrame(bounds: ScreenshotRect, scaleFactor: number): Promise<void> {
  const key = [bounds.x, bounds.y, bounds.width, bounds.height, scaleFactor].join(':');
  if (nativeFramePreparation && nativeFrameKey === key) return nativeFramePreparation;
  nativeFrameKey = key;
  nativeFramePreparation = captureScreenshotFrameNative(bounds, scaleFactor)
    .then((): void => undefined)
    .catch((error) => {
      clearNativeFrameCache();
      nativeFrameKey = '';
      console.warn(
        '[screenshot] native frame snapshot unavailable; selected-region capture will use fallback',
        error
      );
    });
  return nativeFramePreparation;
}

function clearNativeFrameCache() {
  nativeFramePreparation = null;
  nativeFrameKey = '';
  clearScreenshotFrameNative();
}

export async function showScreenshotWindow(
  input: ScreenshotCaptureRequest = { mode: 'region', recognize: true }
) {
  const requestedAt = Date.now();
  const usedPrewarmedWindow = screenshotWindowLoaded;
  if (screenshotWindow && !screenshotWindow.isDestroyed() && screenshotWindow.isVisible()) {
    screenshotWindow.focus();
    return { accepted: true };
  }

  const win = await ensureScreenshotWindow();
  if (win.isDestroyed()) {
    throw new Error('截图窗口已关闭');
  }

  const cursorPos = screen.getCursorScreenPoint();
  const targetDisplay = screen.getDisplayMatching({
    x: cursorPos.x,
    y: cursorPos.y,
    width: 1,
    height: 1,
  });
  const bounds: ScreenshotRect = {
    x: targetDisplay.bounds.x,
    y: targetDisplay.bounds.y,
    width: targetDisplay.bounds.width,
    height: targetDisplay.bounds.height,
  };

  await prepareNativeFrame(bounds, targetDisplay.scaleFactor || 1);

  currentCaptureOptions = { request: input, displays: getDisplays(targetDisplay.id), bounds };
  win.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });

  win.webContents.send('screenshot:capture-options', currentCaptureOptions);
  win.show();
  win.focus();
  win.moveTop();

  const [actualX, actualY] = win.getPosition();
  const [actualWidth, actualHeight] = win.getSize();
  if (
    actualX !== bounds.x ||
    actualY !== bounds.y ||
    actualWidth !== bounds.width ||
    actualHeight !== bounds.height
  ) {
    win.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  }
  console.info('[screenshot] capture overlay shown', {
    elapsedMs: Date.now() - requestedAt,
    prewarmed: usedPrewarmedWindow,
  });

  return { accepted: true };
}

async function ensureScreenshotWindow(): Promise<BrowserWindow> {
  if (screenshotWindow && !screenshotWindow.isDestroyed() && screenshotWindowReady) {
    return screenshotWindowReady;
  }
  if (screenshotWindowReady) {
    return screenshotWindowReady;
  }

  const cursorPos = screen.getCursorScreenPoint();
  const display = screen.getDisplayMatching({
    x: cursorPos.x,
    y: cursorPos.y,
    width: 1,
    height: 1,
  });
  const bounds = display.bounds;
  const win = new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  screenshotWindow = win;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  win.on('closed', () => {
    if (screenshotWindow === win) {
      screenshotWindow = null;
      screenshotWindowReady = null;
      screenshotWindowLoaded = false;
      currentCaptureOptions = null;
      clearScreenshotFrameNative();
    }
  });

  const loadPage = async () => {
    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      const url = `${MAIN_WINDOW_VITE_DEV_SERVER_URL}/screenshot.html`;
      await waitForDevServer(url);
      await win.loadURL(url);
    } else {
      await win.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/screenshot.html`)
      );
    }
  };

  screenshotWindowReady = loadPage()
    .then(() => {
      screenshotWindowLoaded = true;
      return win;
    })
    .catch((error) => {
      if (!win.isDestroyed()) win.destroy();
      if (screenshotWindow === win) screenshotWindow = null;
      screenshotWindowReady = null;
      screenshotWindowLoaded = false;
      currentCaptureOptions = null;
      throw error;
    });
  return screenshotWindowReady;
}

export function closeScreenshotWindow() {
  if (screenshotWindow && !screenshotWindow.isDestroyed()) {
    screenshotWindow.webContents.send('screenshot:capture-closed');
    screenshotWindow.hide();
  }
  currentCaptureOptions = null;
  clearNativeFrameCache();
}

export function isScreenshotWindow(window: BrowserWindow | null) {
  return Boolean(window && screenshotWindow === window && !window.isDestroyed());
}

export function registerScreenshotWindowEvents() {
  ipcMain.handle('screenshot-overlay:get-options', async () => currentCaptureOptions);
  ipcMain.handle('screenshot-overlay:close', async () => {
    closeScreenshotWindow();
  });
}

function getDisplays(displayId?: number): ScreenshotDisplayInfo[] {
  return screen
    .getAllDisplays()
    .filter((d) => displayId == null || d.id === displayId)
    .map((display) => ({
      id: display.id,
      scaleFactor: display.scaleFactor,
      bounds: display.bounds,
      workArea: display.workArea,
    }));
}
