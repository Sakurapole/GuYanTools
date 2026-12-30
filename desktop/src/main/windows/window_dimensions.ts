import type { AppTheme } from '@/contracts/app_config';
import type { BrowserWindow, Rectangle } from 'electron';

export const MAIN_WINDOW_BOUNDS = {
  width: 1366,
  height: 768,
} as const;

/** Fit a normal window into a display's usable area in device-independent pixels. */
export function fitWindowToWorkArea(bounds: Rectangle, work: Rectangle): Rectangle {
  const width = Math.min(bounds.width, work.width);
  const height = Math.min(bounds.height, work.height);
  return {
    width,
    height,
    x: Math.max(work.x, Math.min(bounds.x, work.x + work.width - width)),
    y: Math.max(work.y, Math.min(bounds.y, work.y + work.height - height)),
  };
}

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
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
  } as const;
}
