import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import type { AppTheme } from '@/contracts/app_config';
import { dbManager } from '../../core/database';
import { waitForDevServer } from './wait_for_dev_server';
import { resolveWindowIconPath } from './window_icon';
import { MAIN_WINDOW_BOUNDS } from './window_dimensions';

export default () => {
  let mainWindow: BrowserWindow;
  let isQuitting = false;
  let windowControlIpcRegistered = false;

  app.on('before-quit', () => {
    isQuitting = true;
  });

  const bindWindowControlIpc = () => {
    if (windowControlIpcRegistered) return;
    windowControlIpcRegistered = true;

    ipcMain.on('main-renderer-minimize', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.minimize();
    });

    ipcMain.on('main-renderer-maximize', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
    });

    ipcMain.on('main-renderer-close', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.close();
    });
  };

  const createShell = async (theme: AppTheme = 'light') => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      return mainWindow;
    }

    if (!dbManager.isInitialized()) {
      try {
        await dbManager.initialize();
      } catch (error) {
        console.error('Failed to initialize database before creating the main window:', error);
        throw error;
      }
    }

    // Create the hidden browser window shell before loading content so splash can attach immediately.
    mainWindow = new BrowserWindow({
      ...MAIN_WINDOW_BOUNDS,
      backgroundColor: theme === 'dark' ? '#101923' : '#f7fbff',
      icon: resolveWindowIconPath(),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        webviewTag: true,
      },
      frame: false,
      show: false,
    });

    mainWindow.on('close', (event) => {
      if (isQuitting) return;
      event.preventDefault();
      mainWindow.hide();
    });

    mainWindow.on('closed', () => {
      mainWindow = null as unknown as BrowserWindow;
    });

    bindWindowControlIpc();
    return mainWindow;
  };

  const loadContent = async (theme: AppTheme = 'light') => {
    const targetWindow = await createShell(theme);

    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      const mainWindowUrl = `${MAIN_WINDOW_VITE_DEV_SERVER_URL}/index.html`;
      await waitForDevServer(mainWindowUrl);
      await targetWindow.loadURL(mainWindowUrl);
    } else {
      await targetWindow.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`)
      );
    }
  };

  const init = async (theme: AppTheme = 'light') => {
    await createShell(theme);
    await loadContent(theme);
  };

  const getWindow = () => mainWindow;

  const showWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
    mainWindow.focus();
  };

  const navigateToHash = async (hashPath: string) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const normalizedHash = hashPath.startsWith('#') ? hashPath : `#${hashPath}`;
    await mainWindow.webContents.executeJavaScript(
      `window.location.hash = ${JSON.stringify(normalizedHash)};`,
      true
    );
  };

  const prepareForQuit = () => {
    isQuitting = true;
  };

  return {
    createShell,
    loadContent,
    init,
    getWindow,
    showWindow,
    navigateToHash,
    prepareForQuit,
  };
};
