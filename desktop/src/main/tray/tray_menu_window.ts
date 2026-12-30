import { bindExtensionWindow } from '../plugin-host/extension_windows';
import { BrowserWindow, ipcMain, screen } from 'electron';
import path from 'path';
import { waitForDevServer } from '../windows/wait_for_dev_server';

let menu: { window: BrowserWindow; anchor: Electron.Rectangle } | null = null;

export function trayMenuBounds(
  anchor: Electron.Rectangle,
  work: Electron.Rectangle,
  requestedWidth = 190,
  requestedHeight = 122
) {
  const gap = 4;
  const width = Math.max(
    1,
    Math.min(work.width - gap * 2, 320, Math.max(190, Math.ceil(requestedWidth)))
  );
  const height = Math.max(
    1,
    Math.min(work.height - gap * 2, 620, Math.max(1, Math.ceil(requestedHeight)))
  );
  const cx = anchor.x + anchor.width / 2;
  const cy = anchor.y + anchor.height / 2;
  const left = cx - work.x;
  const right = work.x + work.width - cx;
  const top = cy - work.y;
  const bottom = work.y + work.height - cy;
  const edge = Math.min(left, right, top, bottom);
  let x = cx - width / 2;
  let y = cy - height / 2;
  if (edge === bottom) y = anchor.y - height - gap;
  else if (edge === top) y = anchor.y + anchor.height + gap;
  else if (edge === right) x = anchor.x - width - gap;
  else x = anchor.x + anchor.width + gap;

  return {
    width,
    height,
    x: Math.round(Math.max(work.x + gap, Math.min(x, work.x + work.width - width - gap))),
    y: Math.round(Math.max(work.y + gap, Math.min(y, work.y + work.height - height - gap))),
  };
}

export async function showTrayMenu(anchor: Electron.Rectangle): Promise<void> {
  if (menu && !menu.window.isDestroyed()) {
    closeTrayMenu();
    return;
  }
  const window = new BrowserWindow({
    ...trayMenuBounds(anchor, screen.getDisplayNearestPoint(anchor).workArea),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
    },
  });
  menu = { window, anchor };
  bindExtensionWindow(window, 'tray');
  window.once('closed', () => {
    if (menu?.window === window) menu = null;
  });
  window.on('blur', () => {
    if (menu?.window === window) closeTrayMenu();
  });

  try {
    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      const url = MAIN_WINDOW_VITE_DEV_SERVER_URL + '/tray_menu.html';
      await waitForDevServer(url);
      if (menu?.window !== window || window.isDestroyed()) return;
      await window.loadURL(url);
    } else {
      await window.loadFile(
        path.join(__dirname, '../renderer', MAIN_WINDOW_VITE_NAME, 'tray_menu.html')
      );
    }
    if (menu?.window === window && !window.isDestroyed()) window.show();
  } catch (error) {
    if (menu?.window !== window) return;
    closeTrayMenu();
    throw error;
  }
}

export function closeTrayMenu() {
  const window = menu?.window;
  menu = null;
  if (window && !window.isDestroyed()) window.close();
}

export function registerTrayMenuWindowHandlers() {
  ipcMain.on('tray-menu:resize', (event, width, height) => {
    if (
      !menu ||
      menu.window.isDestroyed() ||
      event.sender !== menu.window.webContents ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    )
      return;
    const { window, anchor } = menu;
    const bounds = trayMenuBounds(
      anchor,
      screen.getDisplayNearestPoint(anchor).workArea,
      width,
      height
    );
    const current = window.getBounds();
    if (
      current.width !== bounds.width ||
      current.height !== bounds.height ||
      current.x !== bounds.x ||
      current.y !== bounds.y
    )
      window.setBounds(bounds, false);
  });
}
