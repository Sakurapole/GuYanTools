import { EventEmitter } from 'node:events';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadDevServerPage } from './wait_for_dev_server';

const url = 'http://localhost:22001/quick_launcher.html';

function windowWithAbortedLoad() {
  const error = Object.assign(new Error('navigation cancelled'), { code: 'ERR_ABORTED' });
  const contents = Object.assign(new EventEmitter(), {
    getURL: vi.fn(() => url),
    isLoadingMainFrame: vi.fn(() => true),
    isDestroyed: vi.fn(() => false),
  });
  const loadURL = vi.fn().mockRejectedValue(error);
  const win = { webContents: contents, loadURL } as unknown as BrowserWindow;
  return { contents, loadURL, error, win };
}

describe('development window navigation', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits for a same-page reload without starting another navigation', async () => {
    const { contents, loadURL, win } = windowWithAbortedLoad();
    const pending = loadDevServerPage(win, url);
    await nextTurn();
    contents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', url, true);
    contents.emit('did-fail-load', {}, -2, 'ERR_FAILED', url, false);
    expect(contents.listenerCount('did-finish-load')).toBe(1);
    contents.getURL.mockReturnValue(url + '#/home');
    contents.emit('did-finish-load');
    await expect(pending).resolves.toBeUndefined();
    expect(loadURL).toHaveBeenCalledExactlyOnceWith(url);
    expect(contents.eventNames()).toEqual([]);
  });

  it('leaves the navigation callback before reporting a cancellation without a reload', async () => {
    const { contents, error, win } = windowWithAbortedLoad();
    contents.isLoadingMainFrame.mockReturnValue(false);
    const cleanup = vi.fn();
    const pending = loadDevServerPage(win, url).catch(cleanup);
    await nextTurn();
    expect(cleanup).not.toHaveBeenCalled();
    await pending;
    expect(cleanup).toHaveBeenCalledWith(error);
    expect(contents.eventNames()).toEqual([]);
  });

  it.each(['did-stop-loading', 'destroyed', 'did-fail-load', 'other-page', 'timeout'])(
    'rejects and releases listeners on %s',
    async (event) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { contents, error, win } = windowWithAbortedLoad();
      const pending = expect(loadDevServerPage(win, url)).rejects.toBe(error);
      await nextTurn();
      if (event === 'other-page') {
        contents.getURL.mockReturnValue('http://localhost:22001/other.html');
        contents.emit('did-finish-load');
      } else if (event === 'timeout') {
        vi.advanceTimersByTime(20_000);
      } else {
        contents.emit(event, {}, -2, 'ERR_FAILED', url, true);
      }
      await pending;
      expect(contents.eventNames()).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it('propagates an ordinary load failure without waiting for a reload', async () => {
    const { contents, loadURL, win } = windowWithAbortedLoad();
    const failure = new Error('ERR_CONNECTION_REFUSED');
    loadURL.mockRejectedValue(failure);
    await expect(loadDevServerPage(win, url)).rejects.toBe(failure);
    expect(contents.eventNames()).toEqual([]);
  });
});
