import type { AppTheme } from '@/contracts/app_config';
import type { BrowserWindow, Rectangle } from 'electron';

export const MAIN_WINDOW_BOUNDS = {
  width: 1366,
  height: 768,
} as const;

export type WindowBoundsOwner = {
  getBounds?: () => Rectangle;
};

export function createSplashWindowBounds(owner?: WindowBoundsOwner) {
  const bounds = owner?.getBounds?.();
  if (bounds) {
    return {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    };
  }
  return { ...MAIN_WINDOW_BOUNDS };
}

export function createSplashWindowOptions(theme: AppTheme, parent: BrowserWindow) {
  return {
    ...createSplashWindowBounds(parent),
    parent,
    backgroundColor: theme === 'dark' ? '#101923' : '#f7fbff',
    frame: false,
    resizable: false,
    movable: false,
    alwaysOnTop: false,
    skipTaskbar: true,
    show: false,
  } as const;
}
