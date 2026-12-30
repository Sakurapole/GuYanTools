import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NATIVE_SCREENSHOT_CHANNELS as channels } from '../../contracts/native_screenshot';
import { NativeScreenshotHost } from './native_host';

const mocks = vi.hoisted(() => ({
  emit: vi.fn(),
  clipboard: vi.fn(),
  saveDialog: vi.fn(),
  writeFile: vi.fn(),
  createAsset: vi.fn(),
  recorder: vi.fn(),
}));
const displayBounds = { x: -400, y: 0, width: 400, height: 300 };
const physicalBounds = { x: -700, y: 0, width: 500, height: 375 };

vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: () => ({ x: -31, y: 10 }),
    getDisplayNearestPoint: () => ({
      id: 5,
      scaleFactor: 1.25,
      bounds: displayBounds,
      workArea: displayBounds,
    }),
    dipToScreenRect: () => physicalBounds,
  },
  app: { getPath: () => 'C:/Users/test/AppData/Roaming/GuYanTools' },
  dialog: { showSaveDialog: mocks.saveDialog },
}));
vi.mock('node:fs/promises', () => ({
  default: { writeFile: mocks.writeFile, mkdir: vi.fn() },
}));
vi.mock('../../core/database', () => ({
  dbManager: { getDatabase: () => ({ createKnowledgeAsset: mocks.createAsset }) },
}));
vi.mock('./events', () => ({ broadcastScreenshotState: mocks.emit }));
vi.mock('./recording_window', () => ({ createRecordingWindow: mocks.recorder }));
vi.mock('../clipboard/clipboard_api', () => ({ writeClipboardImage: mocks.clipboard }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture() {
  const runtime = {
    generation: 1,
    setVisible: vi.fn(),
    invoke: vi.fn(async (channel: string, payload?: unknown) => {
      if (channel === channels.materialize) {
        const format = (payload as { fileFormat?: string } | undefined)?.fileFormat ?? 'png';
        return { imageBase64: Buffer.from(`encoded-${format}`).toString('base64') };
      }
      if (channel === channels.pin && (payload as { action?: string } | undefined)?.action === 'materialize') {
        const format = (payload as { format?: string } | undefined)?.format ?? 'png';
        return { imageBase64: Buffer.from(`pin-${format}`).toString('base64') };
      }
      return { accepted: true };
    }),
  };
  const stop = vi.fn(async (_generation: number): Promise<void> => {});
  const host = new NativeScreenshotHost(stop);
  const start = () => host.start({ mode: 'region' }, async () => runtime, true);
  return { host, runtime, stop, start };
}

const pixelRegion = { x: 3, y: 4, width: 2, height: 1 };

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  mocks.saveDialog.mockResolvedValue({ canceled: true, filePath: '' });
  mocks.writeFile.mockResolvedValue(undefined);
  mocks.createAsset.mockResolvedValue({ id: 'knowledge-1' });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
describe('native screenshot session lifecycle', () => {
  it('passes display metadata to the plugin and coalesces repeated hotkeys', async () => {
    const { host, runtime } = fixture();
    const connection = deferred<typeof runtime>();
    const first = host.start({ mode: 'region' }, () => connection.promise, true);
    const second = host.start({ mode: 'region' }, () => connection.promise, true);
    expect(runtime.invoke).not.toHaveBeenCalled();
    connection.resolve(runtime);
    const result = await first;
    expect(await second).toEqual(result);
    expect(runtime.invoke).toHaveBeenCalledWith(
      channels.open,
      expect.objectContaining({
        sessionId: result.sessionId,
        display: {
          id: 5,
          scaleFactor: 1.25,
          logicalBounds: displayBounds,
          physicalBounds,
          workArea: physicalBounds,
        },
      }),
      3000,
    );
    expect(runtime.setVisible).toHaveBeenCalledWith(true);
    host.dispose();
  });

  it('passes the screenshot plugin OCR setting into the native session bootstrap', async () => {
    const { host, runtime } = fixture();
    const result = await host.start(
      { mode: 'region' },
      async () => runtime,
      true,
      undefined,
      'paddleocr-onnx'
    );
    expect(runtime.invoke).toHaveBeenCalledWith(
      channels.open,
      expect.objectContaining({ ocrProvider: 'paddleocr-onnx' }),
      3000
    );
    expect(result.accepted).toBe(true);
    host.dispose();
  });

  it('registers bounded crop metadata and asks the plugin to materialize clipboard output', async () => {
    const { host, runtime, start } = fixture();
    const { sessionId } = await start();
    const asset = host.capture({ sessionId, displayId: 5, pixelRegion });
    expect(asset.logicalRegion).toEqual({ x: -397.6, y: 3.2, width: 1.6, height: 0.8 });
    await host.output({ sessionId, assetId: asset.assetId, kind: 'clipboard' });
    expect(runtime.invoke).toHaveBeenCalledWith(
      channels.materialize,
      expect.objectContaining({
        sessionId,
        assetId: asset.assetId,
        fileFormat: 'png',
      }),
      15_000,
    );
    expect(mocks.clipboard).toHaveBeenCalledWith(Buffer.from('encoded-png'));
    expect(runtime.invoke).toHaveBeenLastCalledWith(
      channels.dismiss,
      { sessionId },
      1500,
    );
    expect(mocks.emit).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId, state: 'completed' }));
  });

  it('hands the latest physical crop to the recorder only after hiding the editor', async () => {
    const { host, runtime, start } = fixture();
    const { sessionId } = await start();
    const options = { theme: 'dark', surfaceMode: 'liquid-glass', canSave: true } as const;
    const old = host.capture({ sessionId, displayId: 5, pixelRegion });
    const region = { x: 10, y: 50, width: 315, height: 205 };
    const asset = host.capture({ sessionId, displayId: 5, pixelRegion: region, cropRevision: 2 });
    await expect(host.record({ sessionId, assetId: old.assetId }, options)).rejects.toThrow(
      'SCREENSHOT_ASSET_INVALID'
    );
    expect(mocks.recorder).not.toHaveBeenCalled();
    const win = { once: vi.fn(), isDestroyed: () => false, destroy: vi.fn() };
    const show = vi.fn();
    const loading = deferred<void>();
    mocks.recorder.mockReturnValue({ window: win, ready: loading.promise, show });
    const input = { sessionId, assetId: asset.assetId, pixelRegion, displayId: 999 };
    const opening = host.record(input, options);
    expect(mocks.recorder).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      { x: -392, y: 40, width: 252, height: 164 },
      { ...options, region, displayWidth: 500, displayHeight: 375 }
    );
    expect(runtime.invoke).toHaveBeenCalledTimes(1);
    await expect(host.record(input, options)).rejects.toThrow('SCREENSHOT_SESSION_INVALID');
    expect(show).not.toHaveBeenCalled();
    loading.resolve();
    await expect(opening).resolves.toEqual({ accepted: true });
    expect(runtime.invoke).toHaveBeenLastCalledWith(channels.dismiss, { sessionId }, 1500);
    expect(runtime.setVisible).toHaveBeenLastCalledWith(false);
    expect(show.mock.invocationCallOrder[0]).toBeGreaterThan(
      runtime.setVisible.mock.invocationCallOrder.at(-1)!
    );
    await expect(host.record(input, options)).rejects.toThrow('SCREENSHOT_SESSION_INVALID');
    host.dispose();
    expect(win.destroy).toHaveBeenCalledOnce();
  });

  it('can retry a failed recorder load and ignores it after cancellation', async () => {
    const { host, runtime, start } = fixture();
    const { sessionId } = await start();
    const { assetId } = host.capture({ sessionId, displayId: 5, pixelRegion });
    const record = () => host.record({ sessionId, assetId }, { theme: 'light', canSave: false });
    const win = { once: vi.fn(), isDestroyed: () => false, destroy: vi.fn() };
    const show = vi.fn();
    mocks.recorder.mockReturnValueOnce({
      window: win,
      ready: Promise.reject(new Error('load')),
      show,
    });
    await expect(record()).rejects.toThrow('load');
    expect(win.destroy).toHaveBeenCalledOnce();
    expect(runtime.invoke).toHaveBeenCalledTimes(1);
    const loading = deferred<void>();
    mocks.recorder.mockReturnValueOnce({ window: win, ready: loading.promise, show });
    const pending = record();
    await host.dismiss();
    loading.resolve();
    await expect(pending).rejects.toThrow('SCREENSHOT_SESSION_INVALID');
    expect(show).not.toHaveBeenCalled();
    expect(win.destroy).toHaveBeenCalledTimes(2);
  });

  it('tracks a plugin-created native pin without creating a host frame', async () => {
    const { host, runtime, start } = fixture();
    const { sessionId } = await start();
    const asset = host.capture({ sessionId, displayId: 5, pixelRegion });
    await expect(host.output({ sessionId, assetId: asset.assetId, kind: 'pin', pinId: 7 }))
      .resolves.toMatchObject({ kind: 'pin', pinId: 7, accepted: true });
    expect(runtime.invoke).not.toHaveBeenCalledWith(channels.pin, expect.objectContaining({ action: 'create' }), expect.anything());
    await host.handlePinEvent({ pinId: 7, action: 'copy' });
    expect(runtime.invoke).toHaveBeenCalledWith(
      channels.pin,
      { action: 'materialize', pinId: 7, format: 'png' },
      15_000,
    );
    expect(mocks.clipboard).toHaveBeenCalledWith(Buffer.from('pin-png'));
    await host.handlePinEvent({ pinId: 7, action: 'close' });
    await expect(host.restoreLastClosedPin()).resolves.toMatchObject({ accepted: true, pinId: 7 });
    await host.handlePinEvent({ pinId: 7, action: 'destroy' });
    await expect(host.handlePinEvent({ pinId: 7, action: 'copy' })).rejects.toThrow('PIN_IMAGE_NOT_FOUND');
  });

  it('routes file format and dimensions to the native plugin before writing the result', async () => {
    const { host, runtime, start } = fixture();
    const { sessionId } = await start();
    const asset = host.capture({ sessionId, displayId: 5, pixelRegion });
    await host.output({
      sessionId,
      assetId: asset.assetId,
      kind: 'file',
      filePath: 'C:/shots/result.webp',
      fileFormat: 'webp',
      outputWidth: 4,
      outputHeight: 2,
    });
    expect(runtime.invoke).toHaveBeenCalledWith(
      channels.materialize,
      expect.objectContaining({
        fileFormat: 'webp',
        outputWidth: 4,
        outputHeight: 2,
      }),
      15_000,
    );
    expect(mocks.writeFile).toHaveBeenCalledWith(
      'C:/shots/result.webp',
      Buffer.from('encoded-webp'),
      { flag: 'wx' },
    );
  });

  it('materializes AI and knowledge output from plugin-owned pixels', async () => {
    const { host, start } = fixture();
    const { sessionId } = await start();
    const asset = host.capture({ sessionId, displayId: 5, pixelRegion });
    await expect(host.materializeResult(sessionId, asset.assetId, [])).resolves.toMatchObject({
      image: { pngBase64: Buffer.from('encoded-png').toString('base64'), displayId: 5 },
    });
    await expect(host.output({ sessionId, assetId: asset.assetId, kind: 'knowledge' }))
      .resolves.toMatchObject({ kind: 'knowledge', assetId: 'knowledge-1', accepted: true });
  });

  it('rejects stale assets and invalid output paths before materialization', async () => {
    const { host, runtime, start } = fixture();
    const { sessionId } = await start();
    const first = host.capture({ sessionId, displayId: 5, pixelRegion, cropRevision: 1 });
    host.capture({ sessionId, displayId: 5, pixelRegion: { ...pixelRegion, x: 4 }, cropRevision: 2 });
    await expect(host.materializeResult(sessionId, first.assetId, [])).rejects.toThrow(
      'SCREENSHOT_ASSET_INVALID'
    );
    await expect(host.output({
      sessionId,
      assetId: 'unknown',
      kind: 'file',
      filePath: 'relative.png',
    })).rejects.toThrow('SCREENSHOT_ASSET_INVALID');
    expect(runtime.invoke).toHaveBeenCalledTimes(1);
  });
});
