import { app, BrowserWindow, ipcMain } from 'electron';
import inspector from 'node:inspector';
import type { DevInspectorStatus } from '@/contracts/dev_inspector';
import { resolveWindowIconPath } from '../windows/window_icon';
import {
  buildDevToolsFrontendUrl,
  ensureMainInspectorUrl,
  hasNetworkInspectionFlag,
} from './dev_inspector';

let inspectorWindow: BrowserWindow | null = null;
let mainWindowGetter: (() => BrowserWindow | null) | null = null;
let registered = false;

export function getDevInspectorStatus(): DevInspectorStatus {
  if (app.isPackaged) {
    return {
      available: false,
      windowOpen: false,
      wsUrl: null,
      networkInspectionSupported: false,
    };
  }
  return {
    available: true,
    windowOpen: Boolean(inspectorWindow && !inspectorWindow.isDestroyed()),
    wsUrl: inspector.url() ?? null,
    networkInspectionSupported: hasNetworkInspectionFlag(),
  };
}

function notifyStatusChanged() {
  const mainWindow = mainWindowGetter?.();
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send('dev-inspector:status-changed', getDevInspectorStatus());
}

export async function openMainInspectorWindow(): Promise<DevInspectorStatus> {
  if (app.isPackaged) {
    throw new Error('DEV_INSPECTOR_DISABLED');
  }
  const wsUrl = ensureMainInspectorUrl(app.isPackaged);
  if (inspectorWindow && !inspectorWindow.isDestroyed()) {
    if (inspectorWindow.isMinimized()) {
      inspectorWindow.restore();
    }
    inspectorWindow.show();
    inspectorWindow.focus();
    const status = getDevInspectorStatus();
    notifyStatusChanged();
    return status;
  }

  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 720,
    minHeight: 460,
    title: 'GuYanTools 主进程 Inspector',
    icon: resolveWindowIconPath(),
    autoHideMenuBar: true,
  });
  win.setMenuBarVisibility(false);
  inspectorWindow = win;

  win.on('closed', () => {
    if (inspectorWindow === win) {
      inspectorWindow = null;
    }
    notifyStatusChanged();
  });

  await win.loadURL(buildDevToolsFrontendUrl(wsUrl));
  const status = getDevInspectorStatus();
  notifyStatusChanged();
  return status;
}

export function disposeMainInspectorWindow() {
  if (!inspectorWindow) {
    return;
  }
  const win = inspectorWindow;
  inspectorWindow = null;
  if (!win.isDestroyed()) {
    win.destroy();
  }
}

export function registerDevInspectorIpcHandlers(getMainWindow: () => BrowserWindow | null) {
  mainWindowGetter = getMainWindow;
  if (registered) {
    return;
  }
  registered = true;

  ipcMain.handle('dev-inspector:get-status', () => getDevInspectorStatus());
  ipcMain.handle('dev-inspector:open-main', () => openMainInspectorWindow());
}
