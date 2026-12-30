import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { registerHomeWallpaper } from './ipc';

const fixture = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  service: {
    list: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    dispose: vi.fn(),
    thumbnail: vi.fn(),
  },
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      fixture.handlers.set(channel, handler),
    removeHandler: (channel: string) => fixture.handlers.delete(channel),
  },
  screen: { getAllDisplays: () => [{}] },
}));
vi.mock('./service', () => ({
  HomeWallpaperService: class {
    constructor() {
      return fixture.service;
    }
  },
}));

describe('main window wallpaper API', () => {
  it('requires the top frame and releases resources on navigation, crash and close', async () => {
    const contents = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      mainFrame: {},
      send: vi.fn(),
    });
    const win = Object.assign(new EventEmitter(), { webContents: contents });
    const parent = { sender: contents, senderFrame: contents.mainFrame };
    const child = { sender: contents, senderFrame: {} };
    const other = { sender: {}, senderFrame: contents.mainFrame };
    registerHomeWallpaper(win as unknown as BrowserWindow);
    const start = fixture.handlers.get('home-wallpaper:start')!;
    expect(() => start(child, 'bad', {})).toThrow('主窗口');
    expect(() => start(other, 'bad', {})).toThrow('主窗口');
    expect(fixture.service.start).not.toHaveBeenCalled();
    start(parent, 'a', { mode: 'sync', monitor: 'Monitor0' });
    expect(fixture.service.start).toHaveBeenCalledExactlyOnceWith('a', {
      mode: 'sync',
      monitor: 'Monitor0',
    });
    fixture.service.list.mockResolvedValue({
      projects: [],
      monitors: [{ id: 'Monitor0' }, { id: 'Monitor1' }],
    });
    expect(await fixture.handlers.get('home-wallpaper:list')!(parent)).toEqual({
      projects: [],
      monitors: [{ id: 'Monitor0' }],
    });
    contents.emit('did-start-navigation', {}, '', true, true);
    contents.emit('did-start-navigation', {}, '', false, false);
    expect(fixture.service.stop).not.toHaveBeenCalled();
    contents.emit('did-start-navigation', {}, '', false, true);
    contents.emit('render-process-gone');
    expect(fixture.service.stop).toHaveBeenCalledTimes(2);
    win.emit('closed');
    expect(fixture.service.dispose).toHaveBeenCalledOnce();
    expect(fixture.handlers.size).toBe(0);
  });
});
