import { app, BrowserWindow, ipcMain, screen } from 'electron';
import path from 'path';
import type { AppSurfaceMode, AppTheme } from '@/contracts/app_config';
import { dbManager } from '../../core/database';
import { loadDevServerPage } from './wait_for_dev_server';
import { resolveWindowIconPath } from './window_icon';
import { fitWindowToWorkArea, MAIN_WINDOW_BOUNDS } from './window_dimensions';
import { applyWindowAppearance, windowBackground } from './window_appearance';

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

  const createShell = async (
    theme: AppTheme = 'light',
    windowOpacity = 1,
    surfaceMode: AppSurfaceMode = 'normal'
  ) => {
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
      backgroundColor: windowBackground(theme, surfaceMode),
      icon: resolveWindowIconPath(),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        webviewTag: true,
      },
      frame: false,
      show: false,
    });
    applyWindowAppearance(mainWindow, theme, windowOpacity, surfaceMode);

    if (process.platform === 'win32') {
      const win = mainWindow;
      let settle: NodeJS.Timeout | undefined;
      let pending = false;
      const fit = () => {
        if (win.isDestroyed()) return;
        if (win.isMinimized() || win.isMaximized() || win.isFullScreen()) {
          pending = true;
          return;
        }
        pending = false;
        const bounds = win.getBounds();
        const work = screen.getDisplayMatching(bounds).workArea;
        if (work.width <= 0 || work.height <= 0) return;
        const target = fitWindowToWorkArea(bounds,work);
        if (target.x !== bounds.x || target.y !== bounds.y || target.width !== bounds.width || target.height !== bounds.height) {
          win.setBounds(target, false);
        }
      };
      const changed = () => {
        clearTimeout(settle);
        settle = setTimeout(fit, 100);
      };
      const restored = () => {
        if (pending) changed();
      };
      fit();
      screen.on('display-removed',changed);
      screen.on('display-metrics-changed',changed);
      win.on('restore',restored);
      win.on('unmaximize',restored);
      win.on('leave-full-screen',restored);
      win.once('closed', () => {
        clearTimeout(settle);
        screen.removeListener('display-removed',changed);
        screen.removeListener('display-metrics-changed',changed);
      });
    }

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

  const loadContent = async (
    theme: AppTheme = 'light',
    windowOpacity = 1,
    surfaceMode: AppSurfaceMode = 'normal'
  ) => {
    const targetWindow = await createShell(theme, windowOpacity, surfaceMode);

    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      const mainWindowUrl = `${MAIN_WINDOW_VITE_DEV_SERVER_URL}/index.html`;
      await loadDevServerPage(targetWindow, mainWindowUrl);
    } else {
      await targetWindow.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`)
      );
    }
  };

  const init = async (
    theme: AppTheme = 'light',
    windowOpacity = 1,
    surfaceMode: AppSurfaceMode = 'normal'
  ) => {
    await createShell(theme, windowOpacity, surfaceMode);
    await loadContent(theme, windowOpacity, surfaceMode);
  };

  const getWindow = () => mainWindow;

  const applyAppearance = (
    theme: AppTheme,
    windowOpacity: number,
    surfaceMode: AppSurfaceMode
  ) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    applyWindowAppearance(mainWindow, theme, windowOpacity, surfaceMode);
  };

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
    applyAppearance,
    navigateToHash,
    prepareForQuit,
  };
};
