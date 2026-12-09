import { describe, expect, it } from 'vitest';
import type { BrowserWindow, Rectangle } from 'electron';
import {
  createSplashWindowBounds,
  createSplashWindowOptions,
  MAIN_WINDOW_BOUNDS,
} from './window_dimensions';
import {
  formatSplashVersionTag,
  getSplashAnimationPhase,
  getSplashExitProgress,
  getSplashLoadingProgress,
  getSplashLoadingStatus,
  getSplashWindowExitOpacity,
  shouldRevealSplashVersion,
  SPLASH_EXIT_DURATION_MS,
  SPLASH_EXIT_FADE_DELAY_MS,
  SPLASH_FORMATION_READY_MS,
  SPLASH_VERSION_FADE_IN_MS,
} from '../../windows/splash/animation';
import {
  bindSplashBoundsToOwner,
  finishSplashHandoff,
  type OwnerBoundsEvent,
  showSplashAfterOwner,
} from './startup_visibility';

describe('splash window bounds and lifecycle', () => {
  it('uses the same fallback dimensions as the main window when owner bounds are absent', () => {
    expect(createSplashWindowBounds()).toEqual(MAIN_WINDOW_BOUNDS);
  });

  it('matches the owner window position and size when owner bounds are available', () => {
    const ownerBounds: Rectangle = { x: 120, y: 80, width: 1600, height: 920 };
    expect(createSplashWindowBounds({ getBounds: () => ownerBounds })).toEqual(ownerBounds);
  });

  it('tracks owner resize, move, and maximize state changes and cleans up listeners', () => {
    let currentBounds: Rectangle = { x: 40, y: 50, width: 1366, height: 768 };
    const listeners = new Map<OwnerBoundsEvent, Set<() => void>>();
    const appliedBounds: Rectangle[] = [];
    const resizableTransitions: boolean[] = [];

    const owner = {
      getBounds: () => currentBounds,
      on: (event: OwnerBoundsEvent, listener: () => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(listener);
      },
      off: (event: OwnerBoundsEvent, listener: () => void) => {
        listeners.get(event)?.delete(listener);
      },
    };

    let closedHandler: (() => void) | undefined;
    const splash = {
      isResizable: () => false,
      setResizable: (value: boolean) => resizableTransitions.push(value),
      setBounds: (bounds: Rectangle) => appliedBounds.push(bounds),
      once: (_event: 'closed', listener: () => void) => {
        closedHandler = listener;
      },
    };

    bindSplashBoundsToOwner(owner, splash);
    expect(appliedBounds).toEqual([{ x: 40, y: 50, width: 1366, height: 768 }]);
    expect(resizableTransitions).toEqual([true, false]);

    currentBounds = { x: 0, y: 0, width: 1920, height: 1040 };
    for (const listener of listeners.get('resize') ?? []) {
      listener();
    }
    expect(appliedBounds.at(-1)).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });

    closedHandler?.();
    currentBounds = { x: 10, y: 20, width: 1280, height: 720 };
    for (const listener of listeners.get('move') ?? []) {
      listener();
    }
    expect(appliedBounds).toHaveLength(2);
  });

  it('does not opt into global always-on-top behavior', () => {
    expect(createSplashWindowOptions('dark', {} as BrowserWindow).alwaysOnTop).toBe(false);
  });

  it('is owned by the main window and matches theme background colors', () => {
    const mainWindow = {} as BrowserWindow;
    const lightOptions = createSplashWindowOptions('light', mainWindow);
    const darkOptions = createSplashWindowOptions('dark', mainWindow);
    expect(lightOptions.parent).toBe(mainWindow);
    expect(lightOptions.backgroundColor).toBe('#f7fbff');
    expect(darkOptions.backgroundColor).toBe('#101923');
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

  it('advances eased loading progress and status labels across startup milestones', () => {
    expect(getSplashLoadingProgress(0)).toBe(0);
    expect(getSplashLoadingProgress(SPLASH_FORMATION_READY_MS / 2)).toBeGreaterThan(50);
    expect(getSplashLoadingProgress(SPLASH_FORMATION_READY_MS)).toBe(100);

    expect(getSplashLoadingStatus(10)).toBe('Initializing kernel...');
    expect(getSplashLoadingStatus(50)).toBe('Building 3D shaders...');
    expect(getSplashLoadingStatus(85)).toBe('Starting GY Tools...');
    expect(getSplashLoadingStatus(100)).toBe('Ready');
    expect(getSplashLoadingStatus(100, { isEntering: true })).toBe('Launching GY Tools...');
    expect(getSplashLoadingStatus(100, { isExiting: true })).toBe('Launching GY Tools...');
  });

  it('reveals and normalizes the bottom version tag during playback', () => {
    expect(shouldRevealSplashVersion(SPLASH_VERSION_FADE_IN_MS - 1)).toBe(false);
    expect(shouldRevealSplashVersion(SPLASH_VERSION_FADE_IN_MS)).toBe(true);

    expect(formatSplashVersionTag('0.1.0')).toBe('v0.1.0');
    expect(formatSplashVersionTag('v1.2.3')).toBe('v1.2.3');
    expect(formatSplashVersionTag('V2.0.0')).toBe('v2.0.0');
    expect(formatSplashVersionTag('')).toBe('v0.1.0');
  });

  it('holds the splash exit for the hyperspace warp and delayed window fade', () => {
    expect(getSplashExitProgress(0)).toBe(0);
    expect(getSplashExitProgress(SPLASH_EXIT_DURATION_MS / 2)).toBe(0.5);
    expect(getSplashExitProgress(SPLASH_EXIT_DURATION_MS)).toBe(1);

    expect(getSplashWindowExitOpacity(0)).toBe(1);
    expect(getSplashWindowExitOpacity(SPLASH_EXIT_FADE_DELAY_MS)).toBe(1);
    expect(
      getSplashWindowExitOpacity((SPLASH_EXIT_FADE_DELAY_MS + SPLASH_EXIT_DURATION_MS) / 2)
    ).toBeCloseTo(0.5, 2);
    expect(getSplashWindowExitOpacity(SPLASH_EXIT_DURATION_MS)).toBe(0);
  });
});
