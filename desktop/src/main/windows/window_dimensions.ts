import type { AppTheme } from '@/contracts/app_config';
import type { BrowserWindow } from 'electron';

export const MAIN_WINDOW_BOUNDS = {
  width: 1366,
  height: 768,
} as const;

export function createSplashWindowBounds() {
  return { ...MAIN_WINDOW_BOUNDS };
}

export function createSplashWindowOptions(theme: AppTheme, parent: BrowserWindow) {
  return {
    ...createSplashWindowBounds(),
    parent,
    backgroundColor: theme === 'dark' ? '#101923' : '#f7fbff',
    frame: false,
    alwaysOnTop: false,
    skipTaskbar: true,
    show: false,
  } as const;
}
