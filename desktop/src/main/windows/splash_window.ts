import { BrowserWindow } from 'electron';
import path from 'path';
import type { AppTheme } from '@/contracts/app_config';
import { createSplashWindowOptions } from './window_dimensions';
import { showSplashAfterOwner } from './startup_visibility';
import { waitForDevServer } from './wait_for_dev_server';

export default () => {
  let splashWindow: BrowserWindow | null = null;

  const create = async (theme: AppTheme, parentWindow: BrowserWindow) => {
    splashWindow = new BrowserWindow({
      ...createSplashWindowOptions(theme, parentWindow),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
      },
    });

    splashWindow.webContents.on('did-fail-load', (_, errorCode, errorDescription, validatedURL) => {
      console.error('Splash window failed to load:', { errorCode, errorDescription, validatedURL });
    });

    if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
      const splashUrl = `${MAIN_WINDOW_VITE_DEV_SERVER_URL}/splash.html?theme=${theme}`;
      await waitForDevServer(splashUrl);
      await splashWindow.loadURL(splashUrl);
    } else {
      await splashWindow.loadFile(
        path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/splash.html`),
        { query: { theme } }
      );
    }

    showSplashAfterOwner(parentWindow, splashWindow);
    return splashWindow;
  };

  const startExit = () => {
    if (!splashWindow || splashWindow.isDestroyed()) return;
    splashWindow.webContents.send('splash-start-exit');
  };

  const close = () => {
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
