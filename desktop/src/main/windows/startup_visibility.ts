import type { Rectangle } from 'electron';

export type SplashOwnerWindow = {
  showInactive: () => void;
};

export type SplashWindowToShow = {
  show: () => void;
};

export type MainWindowToFocus = {
  showWindow: () => void;
};

const OWNER_BOUNDS_EVENTS = ['resize', 'move', 'maximize', 'unmaximize', 'restore'] as const;
export type OwnerBoundsEvent = (typeof OWNER_BOUNDS_EVENTS)[number];

export type BoundsTrackedOwnerWindow = {
  getBounds: () => Rectangle;
  isDestroyed?: () => boolean;
  on: (event: OwnerBoundsEvent, listener: () => void) => unknown;
  off?: (event: OwnerBoundsEvent, listener: () => void) => unknown;
  removeListener?: (event: OwnerBoundsEvent, listener: () => void) => unknown;
};

export type BoundsSyncedSplashWindow = {
  setBounds: (bounds: Rectangle) => void;
  isResizable?: () => boolean;
  setResizable?: (resizable: boolean) => void;
  isDestroyed?: () => boolean;
  once?: (event: 'closed', listener: () => void) => unknown;
};

export function bindSplashBoundsToOwner(
  ownerWindow: BoundsTrackedOwnerWindow,
  splashWindow: BoundsSyncedSplashWindow
): () => void {
  const syncBounds = () => {
    if (ownerWindow.isDestroyed?.() || splashWindow.isDestroyed?.()) return;
    const nextBounds = ownerWindow.getBounds();
    const wasResizable = splashWindow.isResizable?.();
    if (wasResizable === false) {
      splashWindow.setResizable?.(true);
    }
    try {
      splashWindow.setBounds({
        x: nextBounds.x,
        y: nextBounds.y,
        width: nextBounds.width,
        height: nextBounds.height,
      });
    } finally {
      if (wasResizable === false && !splashWindow.isDestroyed?.()) {
        splashWindow.setResizable?.(false);
      }
    }
  };

  syncBounds();

  for (const eventName of OWNER_BOUNDS_EVENTS) {
    ownerWindow.on(eventName, syncBounds);
  }

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const eventName of OWNER_BOUNDS_EVENTS) {
      if (ownerWindow.off) {
        ownerWindow.off(eventName, syncBounds);
      } else {
        ownerWindow.removeListener?.(eventName, syncBounds);
      }
    }
  };

  splashWindow.once?.('closed', dispose);
  return dispose;
}

export function showSplashAfterOwner(
  mainWindow: SplashOwnerWindow,
  splashWindow: SplashWindowToShow
) {
  mainWindow.showInactive();
  splashWindow.show();
}

export function focusMainWindowAfterSplash(mainWindow: MainWindowToFocus) {
  mainWindow.showWindow();
}

export async function finishSplashHandoff(
  splashWindow: { close: () => Promise<void> },
  mainWindow: MainWindowToFocus
) {
  await splashWindow.close();
  focusMainWindowAfterSplash(mainWindow);
}
