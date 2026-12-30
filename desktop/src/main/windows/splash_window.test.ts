import { describe, expect, it } from 'vitest';
import type { BrowserWindow, Rectangle } from 'electron';
import {
  createSplashWindowBounds,
  createSplashWindowOptions,
  MAIN_WINDOW_BOUNDS,
} from './window_dimensions';
import {
  advanceSplashStartupProgress,
  createSplashStartupProgress,
  formatSplashVersionTag,
  getFallbackSplashStartupProgress,
  getSplashAnimationPhase,
  getSplashExitProgress,
  getSplashLoadingStatus,
  getSplashWindowExitOpacity,
  shouldRevealSplashVersion,
  SPLASH_EXIT_DURATION_MS,
  SPLASH_EXIT_FADE_DELAY_MS,
  SPLASH_FORMATION_READY_MS,
  SPLASH_STARTUP_STAGES,
  SPLASH_VERSION_FADE_IN_MS,
  stepDisplayedSplashProgress,
  createSplashAnimationCatalog,
  getBuiltinSplashAnimationCatalog,
  resolveSplashAnimation,
} from '../../windows/splash/animation';
import {
  bindSplashBoundsToOwner,
  finishSplashHandoff,
  type OwnerBoundsEvent,
  showSplashAfterOwner,
} from './startup_visibility';

describe('splash window bounds and lifecycle', () => {
  it('provides multiple built-in startup animations and resolves random or specific selection', () => {
    const builtin = getBuiltinSplashAnimationCatalog();
    expect(builtin.length).toBeGreaterThanOrEqual(3);
    expect(resolveSplashAnimation(builtin, 'specific', 'builtin.orbit').id).toBe('builtin.orbit');
    expect(resolveSplashAnimation(builtin, 'specific', 'missing.animation', () => 0).id).toBe(
      builtin[0].id
    );
    expect(resolveSplashAnimation(builtin, 'random', undefined, () => 0.99).id).toBe(
      builtin[builtin.length - 1].id
    );
    expect(
      createSplashAnimationCatalog([{ ...builtin[0], id: 'plugin.demo', source: 'plugin' }]).animations
    ).toHaveLength(builtin.length + 1);
  });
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

  it('keeps the startup splash above other windows', () => {
    expect(createSplashWindowOptions('dark', {} as BrowserWindow).alwaysOnTop).toBe(true);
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

  it('defines strictly monotonic real startup stages and prevents stage regression', () => {
    for (let i = 1; i < SPLASH_STARTUP_STAGES.length; i += 1) {
      expect(SPLASH_STARTUP_STAGES[i].percent).toBeGreaterThan(
        SPLASH_STARTUP_STAGES[i - 1].percent
      );
    }
    expect(SPLASH_STARTUP_STAGES.at(-1)?.id).toBe('ready');
    expect(SPLASH_STARTUP_STAGES.at(-1)?.ready).toBe(true);
    expect(SPLASH_STARTUP_STAGES.at(-1)?.percent).toBe(100);

    let progress = createSplashStartupProgress('database-config');
    expect(progress).toEqual({ stage: 'database-config', percent: 10, ready: false });

    progress = advanceSplashStartupProgress(progress, 'plugin-host');
    expect(progress).toEqual({ stage: 'plugin-host', percent: 52, ready: false });

    // Out-of-order earlier stages must not move real progress backward
    progress = advanceSplashStartupProgress(progress, 'android-toolchain');
    expect(progress).toEqual({ stage: 'plugin-host', percent: 52, ready: false });

    progress = advanceSplashStartupProgress(progress, 'ready');
    expect(progress).toEqual({ stage: 'ready', percent: 100, ready: true });
  });

  it('maps real startup stages to localized status labels and caps displayed progress', () => {
    const pluginStage = createSplashStartupProgress('plugin-host');
    expect(getSplashLoadingStatus(pluginStage, { language: 'zh' })).toBe(
      '正在加载插件宿主与扩展...'
    );
    expect(getSplashLoadingStatus(pluginStage, { language: 'en' })).toBe(
      'Loading plugin host & extensions...'
    );

    // Visual catch-up never exceeds the real reported target percentage
    let displayed = 10;
    for (let frame = 0; frame < 60; frame += 1) {
      displayed = stepDisplayedSplashProgress(displayed, pluginStage.percent, 1);
      expect(displayed).toBeLessThanOrEqual(pluginStage.percent);
    }
    expect(displayed).toBe(pluginStage.percent);

    // While visual counter is still catching up to 100%, hold non-ready stage copy
    const readyStage = createSplashStartupProgress('ready');
    expect(getSplashLoadingStatus(readyStage, { language: 'zh', displayedPercent: 88 })).toBe(
      '正在加载主窗口界面资源...'
    );
    expect(getSplashLoadingStatus(readyStage, { language: 'zh', displayedPercent: 100 })).toBe(
      '应用启动完成，准备就绪'
    );
    expect(getSplashLoadingStatus(readyStage, { language: 'zh', isEntering: true })).toBe(
      '正在进入 GY Tools...'
    );
    expect(getSplashLoadingStatus(readyStage, { language: 'en', isExiting: true })).toBe(
      'Launching GY Tools...'
    );

    expect(getFallbackSplashStartupProgress(SPLASH_FORMATION_READY_MS).ready).toBe(true);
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
