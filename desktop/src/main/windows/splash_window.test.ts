import { describe, expect, it } from 'vitest';
import {
  createSplashWindowBounds,
  createSplashWindowOptions,
  MAIN_WINDOW_BOUNDS,
} from './window_dimensions';
import type { BrowserWindow } from 'electron';
import {
  getSplashAnimationPhase,
  getSplashExitProgress,
  SPLASH_EXIT_DURATION_MS,
  SPLASH_FORMATION_READY_MS,
} from '../../windows/splash/animation';
import {
  finishSplashHandoff,
  showSplashAfterOwner,
} from './startup_visibility';

describe('splash window bounds', () => {
  it('uses the same initial dimensions as the main window', () => {
    expect(createSplashWindowBounds()).toEqual(MAIN_WINDOW_BOUNDS);
  });

  it('does not opt into global always-on-top behavior', () => {
    expect(createSplashWindowOptions('dark', {} as BrowserWindow).alwaysOnTop).toBe(false);
  });

  it('is owned by the main window', () => {
    const mainWindow = {} as BrowserWindow;
    expect(createSplashWindowOptions('light', mainWindow).parent).toBe(mainWindow);
  });

  it('reveals the owner without activating it before showing the child splash', () => {
    const calls: string[] = [];
    showSplashAfterOwner(
      { showInactive: () => calls.push('owner') },
      { show: () => calls.push('splash') }
    );
    expect(calls).toEqual(['owner', 'splash']);
  });

  it('waits for the splash to close before returning focus to the main window', async () => {
    const calls: string[] = [];
    let finishClose: (() => void) | undefined;
    const handoff = finishSplashHandoff(
      {
        close: () => {
          calls.push('close-splash');
          return new Promise<void>((resolve) => {
            finishClose = () => {
              calls.push('splash-closed');
              resolve();
            };
          });
        },
      },
      { showWindow: () => calls.push('show-and-focus-main') }
    );
    expect(calls).toEqual(['close-splash']);
    finishClose?.();
    await handoff;
    expect(calls).toEqual(['close-splash', 'splash-closed', 'show-and-focus-main']);
  });

  it('keeps the entrance animation visibly scattered before forming the wordmark', () => {
    expect(getSplashAnimationPhase(300)).toBe('scatter');
    expect(getSplashAnimationPhase(1800)).toBe('forming');
    expect(getSplashAnimationPhase(SPLASH_FORMATION_READY_MS)).toBe('ready');
  });

  it('holds the splash exit for the full particle breakup duration', () => {
    expect(getSplashExitProgress(0)).toBe(0);
    expect(getSplashExitProgress(SPLASH_EXIT_DURATION_MS / 2)).toBe(0.5);
    expect(getSplashExitProgress(SPLASH_EXIT_DURATION_MS)).toBe(1);
  });
});
