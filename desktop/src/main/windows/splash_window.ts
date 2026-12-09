import { app, BrowserWindow } from 'electron';
import path from 'path';
import type { AppTheme } from '@/contracts/app_config';
import {
  getSplashWindowExitOpacity,
  SPLASH_EXIT_DURATION_MS,
} from '../../windows/splash/animation';
import { createSplashWindowOptions } from './window_dimensions';
import { bindSplashBoundsToOwner, showSplashAfterOwner } from './startup_visibility';
import { waitForDevServer } from './wait_for_dev_server';

export default () => {
  let splashWindow: BrowserWindow | null = null;
  let unbindOwnerBounds: (() => void) | null = null;
  let exitFadeTimer: ReturnType<typeof setInterval> | null = null;

  const clearExitFadeTimer = () => {
    if (exitFadeTimer !== null) {
      clearInterval(exitFadeTimer);
      exitFadeTimer = null;
    }
  };

  const create = async (theme: AppTheme, parentWindow: BrowserWindow) => {
    clearExitFadeTimer();
    unbindOwnerBounds?.();
    unbindOwnerBounds = null;

    const version = app.getVersion();
    splashWindow = new BrowserWindow({
      ...createSplashWindowOptions(theme, parentWindow),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
      },
    });

    splashWindow.once('closed', clearExitFadeTimer);
    unbindOwnerBounds = bindSplashBoundsToOwner(parentWindow, splashWindow);

    splashWindow.webContents.on('did-fail-load', (_, errorCode, errorDescription, validatedURL) => {
      console.error('Splash window failed to load:', { errorCode, errorDescription, validatedURL });
    });

    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      const query = new URLSearchParams({ theme, version }).toString();
      const splashUrl = `${MAIN_WINDOW_VITE_DEV_SERVER_URL}/splash.html?${query}`;
      await waitForDevServer(splashUrl);
      await splashWindow.loadURL(splashUrl);
    } else {
      await splashWindow.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/splash.html`),
        { query: { theme, version } }
      );
    }

    if (!parentWindow.isDestroyed() && !splashWindow.isDestroyed()) {
      const ownerBounds = parentWindow.getBounds();
      splashWindow.setResizable(true);
      splashWindow.setBounds(ownerBounds);
      splashWindow.setResizable(false);
    }
    showSplashAfterOwner(parentWindow, splashWindow);
    return splashWindow;
  };

  const startExit = () => {
    if (!splashWindow || splashWindow.isDestroyed()) return;
    clearExitFadeTimer();
    const targetWindow = splashWindow;
    const exitStartedAt = Date.now();
    targetWindow.webContents.send('splash-start-exit');

    if (typeof targetWindow.setOpacity === 'function') {
      exitFadeTimer = setInterval(() => {
        if (targetWindow.isDestroyed()) {
          clearExitFadeTimer();
          return;
        }
        const elapsedMs = Date.now() - exitStartedAt;
        targetWindow.setOpacity(getSplashWindowExitOpacity(elapsedMs));
        if (elapsedMs >= SPLASH_EXIT_DURATION_MS) {
          clearExitFadeTimer();
        }
      }, 16);
    }
  };

  const close = () => {
    clearExitFadeTimer();
    unbindOwnerBounds?.();
    unbindOwnerBounds = null;
    const closingWindow = splashWindow;
    if (!closingWindow || closingWindow.isDestroyed()) {
      splashWindow = null;
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      closingWindow.once('closed', () => {
        if (splashWindow === closingWindow) splashWindow = null;
        resolve();
      });
      closingWindow.close();
    });
  };

  return {
    create,
    startExit,
    close,
  };
};
