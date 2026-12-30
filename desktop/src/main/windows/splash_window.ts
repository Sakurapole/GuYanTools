import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import { pathToFileURL } from 'node:url';
import type { AppLanguage, AppSurfaceMode, AppTheme } from '@/contracts/app_config';
import type {
  SplashAnimationCatalogPayload,
  SplashAnimationDescriptor,
  SplashCreateOptions,
  SplashStartupProgressPayload,
  SplashStartupStageId,
} from '@/contracts/splash';
import type { PluginSplashAnimationSourceDescriptor } from '@/contracts/plugin_host';
import {
  advanceSplashStartupProgress,
  createSplashStartupProgress,
  getSplashWindowExitOpacity,
  resolveSplashAnimation,
  SPLASH_EXIT_DURATION_MS,
  createSplashAnimationCatalog,
} from '../../windows/splash/animation';
import { bindSplashPage, splashPagePreferences } from '../plugin-host/splash_projects';
import { createSplashWindowOptions } from './window_dimensions';
import { bindSplashBoundsToOwner, showSplashAfterOwner } from './startup_visibility';
import { loadDevServerPage } from './wait_for_dev_server';

export default () => {
  let splashWindow: BrowserWindow | null = null;
  let unbindOwnerBounds: (() => void) | null = null;
  let exitFadeTimer: ReturnType<typeof setInterval> | null = null;
  let currentProgress: SplashStartupProgressPayload =
    createSplashStartupProgress('database-config');
  let animationCatalog: SplashAnimationCatalogPayload = createSplashAnimationCatalog();

  ipcMain.removeHandler('splash:get-progress');
  ipcMain.handle('splash:get-progress', () => currentProgress);
  ipcMain.removeHandler('splash:get-animation-catalog');
  ipcMain.handle('splash:get-animation-catalog', () => animationCatalog);

  const clearExitFadeTimer = () => {
    if (exitFadeTimer !== null) {
      clearInterval(exitFadeTimer);
      exitFadeTimer = null;
    }
  };

  const pushProgressToWindow = () => {
    if (!splashWindow || splashWindow.isDestroyed()) return;
    splashWindow.webContents.send('splash:progress', currentProgress);
  };

  const pushAnimationCatalogToWindow = () => {
    if (!splashWindow || splashWindow.isDestroyed()) return;
    splashWindow.webContents.send('splash:animation-catalog', animationCatalog);
  };

  const loadPlugin = async (
    parent: BrowserWindow,
    theme: AppTheme,
    source: PluginSplashAnimationSourceDescriptor
  ): Promise<BrowserWindow | null> => {
    let win: BrowserWindow | undefined;
    try {
      win = new BrowserWindow({
        ...createSplashWindowOptions(theme, parent),
        webPreferences: splashPagePreferences(source),
      });
      bindSplashPage(win.webContents, source);
      const url = pathToFileURL(source.entryPath);
      url.searchParams.set('guyantoolsSplash', '1');
      await win.loadURL(url.href);
      return win.isDestroyed() ? null : win;
    } catch (error) {
      if (win && !win.isDestroyed()) win.destroy();
      console.warn('[splash] Plugin entry failed to load', source.id, error);
      return null;
    }
  };

  const loadBuiltin = async (
    parent: BrowserWindow,
    theme: AppTheme,
    language: AppLanguage,
    animationId: string,
    surfaceMode: AppSurfaceMode
  ) => {
    const win = new BrowserWindow({
      ...createSplashWindowOptions(theme, parent),
      webPreferences: { preload: path.join(__dirname, 'preload-splash.js') },
    });
    const query = {
      theme,
      surfaceMode,
      version: app.getVersion(),
      lang: language,
      animationMode: 'specific',
      animationId,
    };
    try {
      if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
        const url = `${MAIN_WINDOW_VITE_DEV_SERVER_URL}/splash.html?${new URLSearchParams(query)}`;
        await loadDevServerPage(win, url);
      } else {
        await win.loadFile(
          path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/splash.html`),
          {
            query,
          }
        );
      }
      return win;
    } catch (error) {
      if (!win.isDestroyed()) win.destroy();
      throw error;
    }
  };

  const create = async (
    themeOrOptions: AppTheme | SplashCreateOptions,
    parentWindow: BrowserWindow,
    pluginAnimations: readonly PluginSplashAnimationSourceDescriptor[] = []
  ) => {
    clearExitFadeTimer();
    unbindOwnerBounds?.();
    unbindOwnerBounds = null;
    const {
      theme,
      surfaceMode = 'normal',
      language = 'zh',
      animationMode = 'random',
      animationId,
    }: SplashCreateOptions = typeof themeOrOptions === 'string'
      ? { theme: themeOrOptions }
      : themeOrOptions;
    currentProgress = createSplashStartupProgress('database-config');

    // Decide once, before the first navigation. Both the URL and IPC must identify the
    // same choice so a built-in renderer cannot reroll a random selection on mount.
    const publicAnimations: SplashAnimationDescriptor[] = pluginAnimations.map(
      ({ entryPath: _entryPath, rootPath: _rootPath, ...item }) => ({ ...item, source: 'plugin' })
    );
    const { animations } = createSplashAnimationCatalog(publicAnimations);
    const selected = resolveSplashAnimation(animations, animationMode, animationId);
    animationCatalog = { mode: 'specific', animationId: selected.id, animations };
    const source =
      selected.source === 'plugin'
        ? pluginAnimations.find((item) => item.id === selected.id)
        : undefined;
    let win = source ? await loadPlugin(parentWindow, theme, source) : null;
    if (parentWindow.isDestroyed()) {
      win?.destroy();
      throw new Error('Splash owner was closed during startup');
    }
    if (!win) {
      const builtinId = selected.source === 'builtin' ? selected.id : 'builtin.voxel';
      animationCatalog.animationId = builtinId;
      win = await loadBuiltin(parentWindow, theme, language, builtinId, surfaceMode);
    }
    splashWindow = win;
    win.once('closed', clearExitFadeTimer);
    unbindOwnerBounds = bindSplashBoundsToOwner(parentWindow, win);
    pushProgressToWindow();
    pushAnimationCatalogToWindow();
    showSplashAfterOwner(parentWindow, win);
    return win;
  };

  const updateProgress = (stage: SplashStartupStageId, percent?: number) => {
    currentProgress = advanceSplashStartupProgress(currentProgress, stage, percent);
    pushProgressToWindow();
  };

  const getProgress = () => currentProgress;

  const startExit = () => {
    if (!splashWindow || splashWindow.isDestroyed()) return;
    clearExitFadeTimer();
    const targetWindow = splashWindow;
    const exitStartedAt = Date.now();
    targetWindow.webContents.send('splash:start-exit');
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
    updateProgress,
    getProgress,
    startExit,
    close,
  };
};
