// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabPreviewApi } from '@/contracts/tab_preview';

const image = 'data:image/jpeg;base64,preview';
let snapshots: typeof import('./useTabSnapshot');
let captureWindow = vi.fn<TabPreviewApi['captureWindow']>();

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  captureWindow = vi.fn<TabPreviewApi['captureWindow']>().mockResolvedValue(image);
  vi.stubGlobal('tabPreviewApi', { captureWindow });
  vi.stubGlobal('requestIdleCallback', (callback: IdleRequestCallback) => {
    return window.setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), 0);
  });
  snapshots = await import('./useTabSnapshot');
});

afterEach(() => {
  document.documentElement.classList.remove(
    'app-rendering-busy',
    'dark',
    'surface-acrylic',
    'surface-liquid-glass'
  );
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('tab preview capture', () => {
  it('retries when scheduled while the page is busy, even when the idle callback times out', async () => {
    document.documentElement.classList.add('app-rendering-busy');
    snapshots.schedulePageSnapshot('/settings', 0, () => true);
    await vi.advanceTimersByTimeAsync(20);
    expect(captureWindow).not.toHaveBeenCalled();

    document.documentElement.classList.remove('app-rendering-busy');
    await vi.advanceTimersByTimeAsync(1500);
    expect(snapshots.getSnapshot('/settings')).toBe(image);
  });

  it('shares an uncached foreground capture and ignores a result after navigation', async () => {
    let finish!: (value: string) => void;
    captureWindow.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    let isCurrent = true;
    const first = snapshots.captureMissingPageSnapshot('/terminal', () => isCurrent);
    const second = snapshots.captureMissingPageSnapshot('/terminal', () => isCurrent);
    expect(captureWindow).toHaveBeenCalledTimes(1);
    isCurrent = false;
    finish(image);
    await Promise.all([first, second]);
    expect(snapshots.getSnapshot('/terminal')).toBeNull();
  });

  it('defers while the switcher is mounted and captures the page once it closes', async () => {
    const overlay = document.createElement('div');
    overlay.setAttribute('data-tab-snapshot-overlay', '');
    document.body.append(overlay);
    snapshots.schedulePageSnapshot('/home', 0, () => true);
    await vi.advanceTimersByTimeAsync(20);
    expect(captureWindow).not.toHaveBeenCalled();
    overlay.remove();
    await vi.advanceTimersByTimeAsync(1500);
    expect(snapshots.getSnapshot('/home')).toBe(image);
  });

  it('retries an empty native capture and keeps different webview URLs separate', async () => {
    const tabUrl = '/webview?url=https%3A%2F%2Fexample.com';
    captureWindow.mockResolvedValueOnce(null);
    snapshots.schedulePageSnapshot(tabUrl, 0, () => true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(snapshots.getSnapshot(tabUrl)).toBe(image);
    expect(snapshots.getSnapshot('/webview?url=https%3A%2F%2Fexample.org')).toBeNull();
  });

  it('invalidates only the changed page and rejects its stale in-flight capture', async () => {
    await snapshots.captureMissingPageSnapshot('/home', () => true);
    await snapshots.captureMissingPageSnapshot('/music?tab=library', () => true);
    snapshots.invalidatePageSnapshots('/music');
    expect(snapshots.getSnapshotsForOverlay()).toEqual({ '/home': image });

    let finish!: (value: string) => void;
    captureWindow.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const pending = snapshots.captureMissingPageSnapshot('/terminal?tab=1', () => true);
    snapshots.invalidatePageSnapshots('/terminal');
    finish(image);
    await pending;
    expect(snapshots.getSnapshotsForOverlay()).toEqual({ '/home': image });
  });

  it.each(['surface-acrylic', 'surface-liquid-glass'])(
    'rejects stale captures after a %s appearance change',
    async (surface) => {
      document.documentElement.classList.add(surface, 'dark');
      await snapshots.captureMissingPageSnapshot('/home', () => true);
      expect(captureWindow).toHaveBeenLastCalledWith('dark');
      expect(snapshots.getSnapshotsForOverlay()).toEqual({ '/home': image });

      let finish!: (value: string) => void;
      captureWindow.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      const pending = snapshots.captureMissingPageSnapshot('/terminal', () => true);
      document.documentElement.classList.remove('dark');
      snapshots.invalidatePageSnapshots();
      finish(image);
      await pending;
      expect(snapshots.getSnapshotsForOverlay()).toEqual({});

      await snapshots.captureMissingPageSnapshot('/terminal', () => true);
      expect(captureWindow).toHaveBeenLastCalledWith('light');
      expect(snapshots.getSnapshotsForOverlay()).toEqual({ '/terminal': image });
    }
  );
});
