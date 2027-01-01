import { EventEmitter } from 'node:events';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { SCREEN_RECORDING_CHANNELS as channels } from '@/contracts/screen_recording';
import type { RecordingFile } from './recording_files';
import { createRecordingWindow, recordingPreviewBounds } from './recording_window';

const mocks = vi.hoisted(() => ({
  getAllDisplays: vi.fn(),
  saveDialog: vi.fn(),
  options: vi.fn(),
  handle: vi.fn(),
  protocol: vi.fn(),
  unhandle: vi.fn(),
  check: vi.fn(),
  request: vi.fn(),
  load: vi.fn(),
}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    screen: { getAllDisplays: mocks.getAllDisplays },
    dialog: { showSaveDialog: mocks.saveDialog },
    BrowserWindow: class extends EventEmitter {
      constructor(options: Electron.BrowserWindowConstructorOptions) {
        super();
        mocks.options(options);
      }
      webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        setWindowOpenHandler: vi.fn(),
        ipc: { handle: mocks.handle },
        session: Object.assign(new EventEmitter(), {
          protocol: { handle: mocks.protocol, unhandle: mocks.unhandle },
          setPermissionCheckHandler: mocks.check,
          setPermissionRequestHandler: mocks.request,
        }),
      });
      closed = false;
      isDestroyed = () => this.closed;
      destroy() {
        this.closed = true;
        this.emit('closed');
      }
      show = vi.fn();
      focus = vi.fn();
      loadFile = mocks.load;
    },
  };
});

const workArea = { x: -1280, y: -720, width: 1280, height: 680 };
const region = { x: -960, y: -500, width: 400, height: 220 };
beforeEach(() => {
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', undefined);
  vi.stubGlobal('MAIN_WINDOW_VITE_NAME', 'main_window');
  mocks.getAllDisplays.mockReturnValue([{ id: 25, workArea, scaleFactor: 1 }]);
  mocks.load.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('recording preview sizing', () => {
  it('uses original video pixels and the playback monitor DPI, with space for controls', () => {
    const pixels = { x: 60, y: 120, width: 1000, height: 600 };
    const monitor = { workArea, scaleFactor: 1.25 };
    expect(recordingPreviewBounds(pixels, monitor)).toEqual({
      x: -1040,
      y: -648,
      width: 800,
      height: 536,
    });
    expect(recordingPreviewBounds(pixels, { workArea, scaleFactor: 2 })).toMatchObject({
      width: 500,
      height: 356,
    });
  });

  it('fits an oversized clip into the work area and leaves room for small clip controls', () => {
    const monitor = { workArea, scaleFactor: 1 };
    expect(recordingPreviewBounds({ ...region, width: 3840, height: 2160 }, monitor)).toEqual({
      x: -1195,
      y: -720,
      width: 1110,
      height: 680,
    });
    expect(recordingPreviewBounds({ ...region, width: 250, height: 150 }, monitor)).toMatchObject({
      width: 420,
      height: 280,
    });
  });
});

function preview() {
  const file = {
    response: vi.fn(() => new Response('bytes')),
    close: vi.fn(async () => {}),
    save: vi.fn(async () => {}),
  };
  const canSave = vi.fn(() => true);
  const { window, ready } = createRecordingWindow(file as unknown as RecordingFile, {
    displayId: 25,
    theme: 'light',
    width: 640,
    height: 480,
    durationMs: 1300,
    canSave,
  });
  const wc = window.webContents;
  const invoke = (channel: string, frame: unknown = wc.mainFrame) =>
    mocks.handle.mock.calls.find(([name]) => name === channel)![1]({ senderFrame: frame });
  return { file, canSave, window, ready, wc, invoke };
}
describe('MP4 playback permissions', () => {
  it('allows only the assigned URL and main frame, never screen or microphone', async () => {
    const { ready, wc, invoke, file, window } = preview();
    await ready;
    expect(mocks.options.mock.calls[0][0].webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    });
    const check = mocks.check.mock.calls[0][0];
    expect(check(wc, 'media')).toBe(false);
    expect(check(wc, 'display-capture')).toBe(false);
    expect(check(wc, 'fullscreen')).toBe(true);
    expect(check({}, 'fullscreen')).toBe(false);
    expect(() => invoke(channels.setup, {})).toThrow();
    const metadata = invoke(channels.setup);
    expect(metadata.mediaUrl).toMatch(/^https:\/\/recording\.invalid\/.+\.mp4$/);
    expect(metadata).not.toHaveProperty('outputPath');
    const route = mocks.protocol.mock.calls[0][1];
    expect(route(new Request(metadata.mediaUrl + '?url=other')).status).toBe(403);
    expect(route(new Request(metadata.mediaUrl)).status).toBe(200);
    expect(file.response).toHaveBeenCalledOnce();
    const event = { preventDefault: vi.fn() };
    (wc.session as EventEmitter).emit('will-download', event);
    expect(event.preventDefault).toHaveBeenCalled();
    window.destroy();
    expect(file.close).toHaveBeenCalledWith(true);
    expect(mocks.unhandle).toHaveBeenCalledWith('https');
    expect(route(new Request(metadata.mediaUrl)).status).toBe(403);
  });
  it('checks both before and after save dialog and ignores renderer paths', async () => {
    const { canSave, file, ready, window, invoke } = preview();
    await ready;
    await expect(invoke(channels.save, {})).rejects.toThrow();
    canSave.mockReturnValue(false);
    expect(invoke(channels.setup).canSave).toBe(false);
    await expect(invoke(channels.save)).rejects.toThrow();
    expect(mocks.saveDialog).not.toHaveBeenCalled();
    canSave.mockReturnValue(true);
    mocks.saveDialog.mockResolvedValueOnce({ canceled: true });
    expect(await invoke(channels.save)).toBe('cancelled');
    mocks.saveDialog.mockImplementationOnce(async () => {
      canSave.mockReturnValue(false);
      return { filePath: 'X:/denied.mp4' };
    });
    await expect(invoke(channels.save)).rejects.toThrow();
    expect(file.save).not.toHaveBeenCalled();
    canSave.mockReturnValue(true);
    mocks.saveDialog.mockResolvedValueOnce({ filePath: 'X:/user-selected.mp4' });
    expect(await invoke(channels.save)).toBe('saved');
    expect(file.save).toHaveBeenCalledWith('X:/user-selected.mp4');
    window.destroy();
  });
  it('preserves finalized video on load failure or renderer crash', async () => {
    mocks.load.mockRejectedValueOnce(new Error('page missing'));
    const a = preview();
    await expect(a.ready).rejects.toThrow('page missing');
    expect(a.file.close).toHaveBeenCalledWith(false);
    const b = preview();
    await b.ready;
    (b.wc as EventEmitter).emit('render-process-gone');
    expect(b.file.close).toHaveBeenCalledWith(false);
  });
});
