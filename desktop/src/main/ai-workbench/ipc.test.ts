import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { afterEach, expect, it, vi } from 'vitest';
import { AI_WORKBENCH_CHANNELS as ch } from '@/contracts/ai_workbench';
const mock = vi.hoisted(() => ({
  handlers: new Map<string, (evt: unknown, ...args: unknown[]) => Promise<unknown>>(),
  invoke: vi.fn(async () => true),
  on: vi.fn(),
  remove: vi.fn(),
  getPath: vi.fn(() => '.'),
  apply: vi.fn(),
}));
vi.mock('electron', () => ({
  app: { getPath: mock.getPath },
  ipcMain: {
    handle: (k: string, fn: (evt: unknown, ...args: unknown[]) => Promise<unknown>) =>
      mock.handlers.set(k, fn),
  },
  ipcRenderer: { invoke: mock.invoke, on: mock.on, removeListener: mock.remove },
  safeStorage: {},
  dialog: {},
}));
vi.mock('node:fs/promises', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs/promises')>()),
  mkdir: vi.fn(),
}));
vi.mock('@guyantools/core', () => ({
  JsCreativeStore: class {
    snapshot() {
      return '[]';
    }
    apply = mock.apply;
  },
  inspectCreativeImage: vi.fn(),
}));
import { registerAiWorkbench } from './ipc';
import { aiWorkbenchApi } from '../../ai_workbench_preload';
afterEach(() => {
  mock.handlers.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it('registers just the contracted channels and rejects other windows, subframes and wrong documents before opening storage', async () => {
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', 'http://localhost:22001');
  const frame = { url: 'http://localhost:22001/index.html#/ai-workbench' };
  const sender = Object.assign(new EventEmitter(), { mainFrame: frame });
  const window = { isDestroyed: () => false, webContents: sender } as unknown as BrowserWindow;
  const dispose = registerAiWorkbench(() => window);
  expect([...mock.handlers.keys()].sort()).toEqual(
    Object.values(ch)
      .filter((c) => c !== ch.onEvent)
      .sort()
  );
  const invoke = mock.handlers.get(ch.open)!;
  const event = { senderFrame: frame, sender };
  await expect(invoke({ ...event, sender: new EventEmitter() })).rejects.toThrow('主窗口');
  await expect(invoke({ ...event, senderFrame: { ...frame } })).rejects.toThrow('主窗口');
  for (const url of [
    'http://localhost:22001/plugin_window.html',
    'http://localhost:22002/index.html',
    'file:///index.html',
  ]) {
    frame.url = url;
    await expect(invoke(event)).rejects.toThrow('主窗口');
  }
  expect(mock.getPath).not.toHaveBeenCalled();
  frame.url = 'http://localhost:22001/index.html#/ai-workbench';
  await expect(invoke(event)).resolves.toMatchObject({ topics: [], messages: [] });
  expect(mock.getPath).toHaveBeenCalledOnce();
  await expect(
    mock.handlers.get(ch.saveTopic)!(event, { id: 'bad', unknown: true })
  ).rejects.toThrow('提交的数据无效');
  expect(sender.listenerCount('destroyed')).toBe(1);
  await dispose();
  expect(sender.listenerCount('destroyed')).toBe(0);
  await expect(invoke(event)).rejects.toThrow('主窗口');
});
it('exposes typed preload methods only and releases the exact event wrapper', async () => {
  expect(Object.keys(aiWorkbenchApi).sort()).toEqual(Object.keys(ch).sort());
  await aiWorkbenchApi.stop('job');
  expect(mock.invoke).toHaveBeenCalledWith(ch.stop, 'job');
  const callback = vi.fn(),
    off = aiWorkbenchApi.onEvent(callback);
  const listener = mock.on.mock.calls[0][1];
  listener({ sender: 'not-exposed' }, { id: 'job' });
  expect(callback).toHaveBeenCalledWith({ id: 'job' });
  off();
  expect(mock.remove).toHaveBeenCalledWith(ch.onEvent, listener);
});
