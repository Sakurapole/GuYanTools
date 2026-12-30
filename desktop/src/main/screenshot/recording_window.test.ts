import { EventEmitter } from 'node:events';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { SCREEN_RECORDING_CHANNELS as channels } from '@/contracts/screen_recording';
import {
  createRecordingWindow,
  recordingPreviewBounds,
  recordingToolbarBounds,
} from './recording_window';

const electron = vi.hoisted(() => ({
  getSources: vi.fn(),
  getAllDisplays: vi.fn(),
  getDisplayMatching: vi.fn(),
  permissionCheck: vi.fn(),
  permissionRequest: vi.fn(),
  requestDisplay: vi.fn(),
  handle: vi.fn(),
  on: vi.fn(),
  send: vi.fn(),
  toolbarOptions: vi.fn(),
  frameOptions: vi.fn(),
  frameColor: vi.fn(),
  addLine: vi.fn(),
  protectFrame: vi.fn(),
  ignoreFrameInput: vi.fn(),
  showFrame: vi.fn(),
  destroyFrame: vi.fn(),
}));

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    screen: Object.assign(new EventEmitter(), {
      getAllDisplays: electron.getAllDisplays,
      getDisplayMatching: electron.getDisplayMatching,
    }),
    desktopCapturer: { getSources: electron.getSources },
    BaseWindow: class {
      constructor(options: Electron.BaseWindowConstructorOptions) {
        electron.frameOptions(options);
      }
      contentView = { setBackgroundColor: electron.frameColor, addChildView: electron.addLine };
      setContentProtection = electron.protectFrame;
      setIgnoreMouseEvents = electron.ignoreFrameInput;
      showInactive = electron.showFrame;
      setAlwaysOnTop = vi.fn();
      isDestroyed = () => false;
      destroy = electron.destroyFrame;
    },
    View: class {
      setBackgroundColor = vi.fn();
      setBounds = vi.fn();
    },
    BrowserWindow: class extends EventEmitter {
      constructor(options: Electron.BrowserWindowConstructorOptions) {
        super();
        electron.toolbarOptions(options);
      }
      webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        send: electron.send,
        setWindowOpenHandler: vi.fn(),
        ipc: { handle: electron.handle, on: electron.on },
        session: Object.assign(new EventEmitter(), {
          setPermissionCheckHandler: electron.permissionCheck,
          setPermissionRequestHandler: electron.permissionRequest,
          setDisplayMediaRequestHandler: electron.requestDisplay,
        }),
      });
      setContentProtection = vi.fn();
      setAlwaysOnTop = vi.fn();
      setSkipTaskbar = vi.fn();
      setMinimizable = vi.fn();
      setResizable = vi.fn();
      setMaximizable = vi.fn();
      setMinimumSize = vi.fn();
      setTitle = vi.fn();
      setBounds = vi.fn();
      getBounds = vi.fn();
      show = vi.fn(() => {
        this.visible = true;
      });
      focus = vi.fn();
      moveTop = vi.fn();
      loadFile = vi.fn().mockResolvedValue(undefined);
      visible = false;
      isVisible = () => this.visible;
      isDestroyed = () => false;
      destroy() {
        this.emit('closed');
      }
    },
  };
});

const workArea = { x: -1280, y: -720, width: 1280, height: 680 };
const bounds = { ...workArea, height: 720 };
const display = {
  id: 25,
  bounds,
  workArea,
  scaleFactor: 1,
  logicalBounds: bounds,
  physicalBounds: bounds,
};
const region = { x: -960, y: -500, width: 400, height: 220 };

beforeEach(() => {
  vi.stubGlobal('MAIN_WINDOW_VITE_DEV_SERVER_URL', undefined);
  vi.stubGlobal('MAIN_WINDOW_VITE_NAME', 'main_window');
  electron.getAllDisplays.mockReturnValue([display]);
  electron.getDisplayMatching.mockReturnValue(display);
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

function toolbarReady(senderFrame: Electron.WebFrameMain) {
  const notify = electron.on.mock.calls.find(([name]) => name === channels.toolbarReady)[1];
  notify({ senderFrame });
}

describe('recording toolbar placement', () => {
  it('paints only four edges outside the crop on a transparent click-through window', async () => {
    const selection = { x: -959.2, y: -499.6, width: 399.6, height: 220.4 };
    const {
      window: toolbar,
      ready,
      show,
    } = createRecordingWindow(display, selection, {
      region: { x: 401, y: 276, width: 500, height: 276 },
      displayWidth: 1600,
      displayHeight: 900,
      theme: 'light',
      canSave: true,
    });
    const setup = electron.handle.mock.calls.find(([name]) => name === channels.setup)[1];
    const senderFrame = toolbar.webContents.mainFrame;
    const mounted = vi.fn();
    void ready.then(mounted);
    toolbarReady(senderFrame);
    setup({ senderFrame });
    toolbarReady({} as Electron.WebFrameMain);
    await Promise.resolve();
    expect(mounted).not.toHaveBeenCalled();
    toolbarReady(senderFrame);
    await ready;
    expect(mounted).toHaveBeenCalledOnce();
    expect(electron.toolbarOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        show: false,
        skipTaskbar: true,
        minimizable: false,
        alwaysOnTop: true,
      })
    );
    expect(electron.showFrame).not.toHaveBeenCalled();
    show();
    expect(electron.showFrame).toHaveBeenCalledBefore(vi.mocked(toolbar.show));
    expect(toolbar.setBounds).toHaveBeenCalledWith(recordingToolbarBounds(selection, workArea));
    expect(toolbar.show).toHaveBeenCalledBefore(vi.mocked(toolbar.moveTop));
    expect(toolbar.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver');
    expect(toolbar.setContentProtection).not.toHaveBeenCalledWith(true);
    const [options] = electron.frameOptions.mock.calls[0];
    expect(options).toMatchObject({
      transparent: true,
      backgroundColor: '#00000000',
      frame: false,
      thickFrame: false,
      focusable: false,
      hasShadow: false,
    });
    expect(electron.frameColor).toHaveBeenCalledWith('#00000000');
    expect(electron.ignoreFrameInput).toHaveBeenCalledWith(true);
    expect(electron.protectFrame).not.toHaveBeenCalledWith(true);
    const lines = electron.addLine.mock.calls.map(([line]) => line.setBounds.mock.calls[0][0]);
    expect(lines).toHaveLength(4);
    expect(lines.filter((line) => line.width === options.width)).toHaveLength(2);
    expect(lines.filter((line) => line.height === options.height)).toHaveLength(2);
    for (const line of lines) {
      const x = options.x + line.x;
      const y = options.y + line.y;
      expect(
        x + line.width <= selection.x ||
          x >= selection.x + selection.width ||
          y + line.height <= selection.y ||
          y >= selection.y + selection.height
      ).toBe(true);
    }
    toolbar.destroy();
    expect(electron.destroyFrame).toHaveBeenCalledOnce();
  });

  it('keeps the full display outline on the original monitor and restores a normal player', async () => {
    const pixels = { x: 0, y: 0, width: bounds.width, height: bounds.height };
    const recorder = createRecordingWindow(display, bounds, {
      region: pixels,
      displayWidth: bounds.width,
      displayHeight: bounds.height,
      theme: 'dark',
      canSave: true,
    });
    const toolbar = recorder.window;
    const senderFrame = toolbar.webContents.mainFrame;
    const setup = electron.handle.mock.calls.find(([name]) => name === channels.setup)[1];
    expect(setup({ senderFrame }).region).toEqual(pixels);
    toolbarReady(senderFrame);
    await recorder.ready;
    recorder.show();
    expect(electron.frameOptions).toHaveBeenCalledWith(expect.objectContaining(bounds));
    const preview = electron.handle.mock.calls.find(([name]) => name === channels.preview)[1];
    preview({ senderFrame });
    expect(electron.destroyFrame).toHaveBeenCalledOnce();
    expect(toolbar.setSkipTaskbar).toHaveBeenCalledWith(false);
    expect(toolbar.setMinimizable).toHaveBeenCalledWith(true);
    expect(toolbar.setAlwaysOnTop).toHaveBeenLastCalledWith(false);
    expect(toolbar.setContentProtection).toHaveBeenLastCalledWith(false);
    expect(toolbar.setTitle).toHaveBeenCalledWith('录屏回放');
    toolbar.destroy();
    expect(electron.destroyFrame).toHaveBeenCalledOnce();
  });

  it('stays on the selected monitor and flips above low selections', () => {
    const below = recordingToolbarBounds(region, workArea);
    expect(below.y).toBeGreaterThan(region.y + region.height);
    const above = recordingToolbarBounds({ ...region, y: -265 }, workArea);
    expect(above.y + above.height).toBeLessThan(-265);
    const edge = recordingToolbarBounds(bounds, workArea);
    expect(edge.y + edge.height).toBeLessThanOrEqual(-40);
    expect(edge.x + edge.width).toBeLessThanOrEqual(0);
    const narrow = recordingToolbarBounds(region, { ...workArea, width: 440 });
    expect(narrow.width).toBe(440);
    expect(narrow.height).toBeGreaterThan(below.height);
  });
});

describe('screen recording permissions', () => {
  it('rejects a display that changed scale between selection and handoff', () => {
    electron.getAllDisplays.mockReturnValueOnce([{ ...display, scaleFactor: 1.5 }]);
    expect(() =>
      createRecordingWindow(display, region, {
        region: { x: 320, y: 220, width: 400, height: 220 },
        displayWidth: 1280,
        displayHeight: 720,
        theme: 'light',
        canSave: true,
      })
    ).toThrow('SCREENSHOT_DISPLAY_UNAVAILABLE');
    expect(electron.getSources).not.toHaveBeenCalled();
  });

  it('grants the matching screen on a toolbar gesture and only includes loopback on request', async () => {
    const { screen } = await import('electron');
    const other = { display_id: '1' };
    const target = { display_id: '25' };
    electron.getSources.mockResolvedValue([other, target]);
    const {
      window: win,
      ready,
      show,
    } = createRecordingWindow(display, region, {
      region: { x: 320, y: 220, width: 400, height: 220 },
      displayWidth: 1280,
      displayHeight: 720,
      theme: 'light',
      canSave: true,
    });
    const wc = win.webContents;
    const frame = wc.mainFrame;
    const setup = electron.handle.mock.calls.find(([name]) => name === channels.setup)[1];
    expect(() => setup({ senderFrame: {} })).toThrow();
    setup({ senderFrame: frame });
    toolbarReady(frame);
    await ready;
    const getMedia = electron.requestDisplay.mock.calls[0][0];
    const request = (overrides = {}) =>
      new Promise((resolve) =>
        getMedia(
          { frame, userGesture: true, videoRequested: true, audioRequested: false, ...overrides },
          resolve
        )
      );
    expect(await request()).toBeNull();
    show();
    expect(await request({ userGesture: false })).toBeNull();
    expect(await request({ frame: {} })).toBeNull();
    expect(electron.getSources).not.toHaveBeenCalled();
    expect(win.setContentProtection).not.toHaveBeenCalledWith(true);
    expect(await request()).toEqual({ video: target });
    expect(electron.protectFrame).toHaveBeenCalledWith(true);
    expect(win.setContentProtection).toHaveBeenCalledWith(true);
    expect(win.setContentProtection).toHaveBeenCalledBefore(electron.getSources);
    toolbarReady({} as Electron.WebFrameMain);
    expect(win.setContentProtection).toHaveBeenLastCalledWith(true);
    toolbarReady(frame);
    expect(win.setContentProtection).toHaveBeenLastCalledWith(false);
    expect(electron.protectFrame).toHaveBeenLastCalledWith(false);
    expect(await request({ audioRequested: true })).toEqual({ video: target, audio: 'loopback' });
    expect(win.setContentProtection).toHaveBeenLastCalledWith(true);
    electron.getSources.mockResolvedValueOnce([other]);
    expect(await request()).toBeNull();

    const allow = electron.permissionRequest.mock.calls[0][0];
    const check = (sender: unknown, mediaTypes: string[], isMainFrame = true) =>
      new Promise((resolve) => allow(sender, 'media', resolve, { mediaTypes, isMainFrame }));
    expect(await check(wc, ['audio'])).toBe(true);
    expect(await check(wc, ['video', 'audio'])).toBe(false);
    expect(await check(wc, ['audio'], false)).toBe(false);
    expect(await check({}, ['audio'])).toBe(false);
    (screen as EventEmitter).emit('display-removed', {}, display);
    expect(electron.send).toHaveBeenCalledWith(channels.displayChanged);
    expect(await request()).toBeNull();
    win.destroy();
    expect(electron.requestDisplay).toHaveBeenLastCalledWith(null);
    expect(electron.permissionCheck).toHaveBeenLastCalledWith(null);
    expect(electron.permissionRequest).toHaveBeenLastCalledWith(null);
    expect(screen.listenerCount('display-removed')).toBe(0);
  });
});
