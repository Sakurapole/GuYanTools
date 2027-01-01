import { EventEmitter } from 'node:events';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AndroidMirrorStats } from '@/contracts/android-tools';
import { registerAndroidToolsIpcHandlers, disposeAndroidToolsIpcHandlers } from './ipc';

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  verify: vi.fn(async () => ({ available: true })),
  startMirror: vi.fn(),
  stopOwner: vi.fn(),
  pair: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  watchDevices: vi.fn(() => vi.fn()),
  stats: vi.fn((_listener: (stats: AndroidMirrorStats) => void) => vi.fn()),
  busy: vi.fn(() => false),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (key: string, fn: Handler) => mocks.handlers.set(key, fn),
    removeHandler: (key: string) => mocks.handlers.delete(key),
  },
}));
vi.mock('./index', () => ({
  androidToolchain: { verify: mocks.verify },
  androidAdbService: {
    pairWireless: mocks.pair,
    connectWireless: mocks.connect,
    disconnectWireless: mocks.disconnect,
    onDevicesChanged: mocks.watchDevices,
  },
  androidScrcpyService: {
    isBusy: mocks.busy,
    startMirror: mocks.startMirror,
    stopSessionsForOwner: mocks.stopOwner,
    onSessionEvent: () => vi.fn(),
    onMirrorStats: mocks.stats,
  },
  onAndroidToolchainDownloadProgress: () => vi.fn(),
}));

function windowFixture() {
  const webContents = Object.assign(new EventEmitter(), {
    mainFrame: {},
    send: vi.fn(),
    isDestroyed: () => false,
  });
  const window = { webContents, isDestroyed: () => false } as unknown as BrowserWindow;
  const event = {
    sender: webContents,
    senderFrame: webContents.mainFrame,
  } as unknown as IpcMainInvokeEvent;
  return { window, webContents, event };
}

describe('Android tools main window bridge', () => {
  let main: ReturnType<typeof windowFixture>;
  beforeEach(() => {
    vi.clearAllMocks();
    main = windowFixture();
    registerAndroidToolsIpcHandlers(() => main.window);
  });
  afterEach(() => {
    disposeAndroidToolsIpcHandlers();
  });

  it('rejects non-owner windows, subframes and unlisted mirror options', async () => {
    const start = mocks.handlers.get('android:start-mirror')!;
    const input = { deviceSerial: 'R58', profile: 'turbo', maxFps: 120 };
    expect(() => start(windowFixture().event, input)).toThrow('ANDROID_SENDER_INVALID');
    expect(() => start({ ...main.event, senderFrame: null }, input)).toThrow(
      'ANDROID_SENDER_INVALID'
    );
    await expect(start(main.event, { ...input, args: ['--no-video'] })).rejects.toThrow(
      'ANDROID_PAYLOAD_INVALID'
    );
    expect(mocks.startMirror).not.toHaveBeenCalled();
    await start(main.event, input);
    expect(mocks.startMirror).toHaveBeenCalledWith(input);
  });

  it('does not spawn if the owner closes while the toolchain is being verified', async () => {
    const pending = mocks.handlers.get('android:start-mirror')!(main.event, {
      deviceSerial: 'R58',
    });
    main.webContents.emit('destroyed');
    await expect(pending).rejects.toThrow('ANDROID_SENDER_INVALID');
    expect(mocks.startMirror).not.toHaveBeenCalled();
    expect(mocks.stopOwner).toHaveBeenCalledWith(undefined);
  });

  it('validates the two endpoints and restricts disconnection while mirroring', async () => {
    const pair = mocks.handlers.get('android:pair-wireless')!;
    const connect = mocks.handlers.get('android:connect-wireless')!;
    const disconnect = mocks.handlers.get('android:disconnect-wireless')!;
    const address = '192.168.1.22:43691';
    const input = { address: '192.168.1.22:33812', code: '002244' };
    await pair(main.event, input);
    await connect(main.event, address);
    expect(mocks.pair).toHaveBeenCalledWith(input);
    expect(mocks.connect).toHaveBeenCalledWith(address);
    await expect(connect(main.event, 'example.org:443')).rejects.toThrow(
      'ANDROID_WIRELESS_ADDRESS_INVALID'
    );
    mocks.busy.mockReturnValueOnce(true);
    await expect(disconnect(main.event, address)).rejects.toThrow('ANDROID_DEVICE_BUSY');
    expect(mocks.disconnect).not.toHaveBeenCalled();
    await disconnect(main.event, address);
    expect(mocks.disconnect).toHaveBeenCalledWith(address);
    expect(mocks.watchDevices).toHaveBeenCalledOnce();
    main.webContents.emit('destroyed');
    expect(mocks.watchDevices.mock.results[0].value).toHaveBeenCalledOnce();
  });

  it('routes stats to the main window and removes registered handlers and listeners on disposal', () => {
    const sample: AndroidMirrorStats = { sessionId: 'test', codec: 'h264', fps: 59, skipped: 0 };
    mocks.stats.mock.calls[0][0](sample);
    expect(main.webContents.send).toHaveBeenCalledWith('android:mirror-stats', sample);
    disposeAndroidToolsIpcHandlers();
    expect(mocks.stats.mock.results[0].value).toHaveBeenCalledOnce();
    expect(mocks.handlers.size).toBe(0);
  });
});
