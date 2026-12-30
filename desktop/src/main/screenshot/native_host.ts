import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import { writeClipboardImage } from '@/main/clipboard/clipboard_api';
import {
  NATIVE_SCREENSHOT_CHANNELS as channels,
  type NativeScreenshotAnnotation,
  type NativeScreenshotAssetRef,
  type NativeScreenshotCaptureInput,
  type NativeScreenshotDisplay,
  type NativeScreenshotFileFormat,
  type NativeScreenshotOutputInput,
  type NativeScreenshotRecordInput,
  type NativeScreenshotSessionBootstrap,
  type NativeScreenshotOcrProvider,
  type NativeScreenshotSessionRequest,
} from '@/contracts/native_screenshot';
import type { ScreenshotRecognitionResult } from '@/contracts/screenshot';
import type { ScreenRecordingSetup } from '@/contracts/screen_recording';
import type { NativeRuntimeHandle } from '@/main/native-runtime/manager';
import { dbManager } from '@/core/database';
import { getCaptureDisplay } from './capture';
import { broadcastScreenshotState } from './events';
import { createRecordingWindow } from './recording_window';

type Runtime = Pick<NativeRuntimeHandle, 'invoke' | 'setVisible' | 'generation'>;
type StartResult = { accepted: boolean; sessionId: string };
interface Session {
  id: string;
  traceId: string;
  startedAt: number;
  opening?: Promise<StartResult>;
  runtime?: Runtime;
  display?: NativeScreenshotDisplay;
  asset?: NativeScreenshotAssetRef;
  pixelRegion?: NativeScreenshotCaptureInput['pixelRegion'];
  openingRecorder?: boolean;
}

interface NativePinHostState {
  pinId: number;
  runtime: Runtime;
  closed: boolean;
}

function trace(session: Session, stage: string, details: Record<string, unknown> = {}) {
  console.info('[screenshot][' + stage + ']', {
    ...details,
    traceId: session.traceId,
    sessionId: session.id,
    elapsedMs: Math.round((performance.now() - session.startedAt) * 10) / 10,
  });
}

export class NativeScreenshotHost {
  private current?: Session;
  private closing?: Promise<void>;
  private readonly pins = new Map<number, NativePinHostState>();
  private readonly recorders = new Set<BrowserWindow>();
  private restoreShortcutRegistered = false;

  constructor(private readonly stopBrokenRuntime: (generation: number) => Promise<void>) {}

  async start(
    request: NativeScreenshotSessionRequest,
    connect: () => Promise<Runtime>,
    reusedRuntime: boolean,
    saveOptions?: NativeScreenshotSessionBootstrap['saveOptions'],
    ocrProvider?: NativeScreenshotOcrProvider
  ): Promise<StartResult> {
    if (request.mode !== 'region') throw new Error('SCREENSHOT_MODE_UNSUPPORTED');
    if (this.closing) await this.closing;
    // Double shortcuts must not capture a visible overlay or invalidate its frame.
    if (this.current) return this.current.opening ?? { accepted: true, sessionId: this.current.id };
    const session: Session = {
      id: randomUUID(),
      traceId: request.traceId ?? randomUUID(),
      startedAt: performance.now(),
    };
    this.current = session;
    session.opening = this.open(session, request, connect, reusedRuntime, saveOptions, ocrProvider);
    try {
      return await session.opening;
    } finally {
      session.opening = undefined;
    }
  }

  private async open(
    session: Session,
    request: NativeScreenshotSessionRequest,
    connect: () => Promise<Runtime>,
    reusedRuntime: boolean,
    saveOptions?: NativeScreenshotSessionBootstrap['saveOptions'],
    ocrProvider?: NativeScreenshotOcrProvider
  ) {
    trace(session, 'T1', { reusedRuntime });
    try {
      const display = getCaptureDisplay();
      trace(session, 'T2-display-ready', {
        displayId: display.id,
        width: display.physicalBounds.width,
        height: display.physicalBounds.height,
      });
      const runtime = await connect();
      if (this.current !== session) return { accepted: false, sessionId: session.id };
      session.runtime = runtime;
      session.display = display;
      trace(session, 'T4', { reusedRuntime, generation: runtime.generation });
      const bootstrap: NativeScreenshotSessionBootstrap = {
        sessionId: session.id,
        traceId: session.traceId,
        request: { mode: request.mode },
        display,
        saveOptions,
        ocrProvider,
      };
      // The native plugin captures the display before revealing the selection overlay.
      const response = (await runtime.invoke(channels.open, bootstrap, 3000)) as {
        accepted?: boolean;
      };
      if (this.current !== session) return { accepted: false, sessionId: session.id };
      if (!response?.accepted) throw new Error('SCREENSHOT_WINDOW_FAILED');
      runtime.setVisible(true);
      broadcastScreenshotState({ sessionId: session.id, state: 'selecting' });
      return { accepted: true, sessionId: session.id };
    } catch (error) {
      if (this.current !== session) return { accepted: false, sessionId: session.id };
      this.disposeSession();
      if (session.runtime) await this.stopBrokenRuntime(session.runtime.generation);
      broadcastScreenshotState({
        sessionId: session.id,
        state: 'failed',
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  onState(input: {
    sessionId: string;
    stage?: string;
    elapsedMs?: number;
    state?: string;
    details?: Record<string, unknown>;
  }) {
    const session = this.current;
    if (!session || input?.sessionId !== session.id) return;
    if (input.stage)
      trace(session, input.stage, { ...input.details, nativeElapsedMs: input.elapsedMs });
    if (input.state === 'editing' || input.state === 'outputting')
      broadcastScreenshotState({ sessionId: session.id, state: input.state });
  }

  capture(input: NativeScreenshotCaptureInput): NativeScreenshotAssetRef {
    const session = this.getSession(input.sessionId);
    const display = session.display;
    if (!display || input.displayId !== display.id || !input.pixelRegion) {
      throw new Error('SCREENSHOT_BOUNDS_INVALID');
    }
    const { x, y, width, height } = input.pixelRegion;
    if (
      ![x, y, width, height].every(Number.isSafeInteger) ||
      x < 0 ||
      y < 0 ||
      width <= 0 ||
      height <= 0 ||
      x + width > display.physicalBounds.width ||
      y + height > display.physicalBounds.height
    ) {
      throw new Error('SCREENSHOT_BOUNDS_INVALID');
    }
    // The asset is a bounded view, not another copy. Both processes use identical pixel edges.
    const logical = display.logicalBounds;
    const sx = logical.width / display.physicalBounds.width,
      sy = logical.height / display.physicalBounds.height;
    const asset: NativeScreenshotAssetRef = {
      assetId: randomUUID(),
      displayId: display.id,
      width,
      height,
      logicalRegion: {
        x: logical.x + x * sx,
        y: logical.y + y * sy,
        width: width * sx,
        height: height * sy,
      },
      capturedAt: new Date().toISOString(),
      cropRevision: input.cropRevision,
    };
    session.asset = asset;
    session.pixelRegion = { x, y, width, height };
    return asset;
  }

  async record(
    input: NativeScreenshotRecordInput,
    options: Pick<ScreenRecordingSetup, 'theme' | 'surfaceMode' | 'canSave'>
  ) {
    const session = this.getSession(input.sessionId);
    const asset = this.getAsset(session, input.assetId);
    const { display, pixelRegion } = session;
    if (!display || !pixelRegion || session.openingRecorder || this.closing)
      throw new Error('SCREENSHOT_SESSION_INVALID');

    // Never trust a second rectangle or a display supplied by a recording request.
    const recorder = createRecordingWindow(display, asset.logicalRegion, {
      ...options,
      region: pixelRegion,
      displayWidth: display.physicalBounds.width,
      displayHeight: display.physicalBounds.height,
    });
    session.openingRecorder = true;
    const win = recorder.window;
    this.recorders.add(win);
    win.once('closed', () => this.recorders.delete(win));
    try {
      // Keep the editor available for retry until the isolated toolbar is ready.
      await recorder.ready;
      if (this.current !== session || session.asset !== asset || this.closing || win.isDestroyed())
        throw new Error('SCREENSHOT_SESSION_INVALID');
      await this.dismiss(session.id);
      if (win.isDestroyed()) return { accepted: false };
      recorder.show();
      return { accepted: true };
    } catch (error) {
      if (!win.isDestroyed()) win.destroy();
      throw error;
    } finally {
      session.openingRecorder = false;
    }
  }

  async output(input: NativeScreenshotOutputInput) {
    const session = this.getSession(input.sessionId);
    const asset = this.getAsset(session, input.assetId);
    const startedAt = performance.now();
    const file = input.kind === 'file' ? validateFileExport(input) : undefined;
    const outputSize = input.kind === 'file' ? normalizeOutputSize(input, asset) : undefined;
    const annotations = input.annotations ?? [];
    if (!Array.isArray(annotations) || annotations.length > 500)
      throw new Error('SCREENSHOT_BOUNDS_INVALID');
    for (const annotation of annotations) validateAnnotation(annotation, asset);
    if (input.kind === 'pin') {
      if (!session.runtime || !Number.isSafeInteger(input.pinId) || (input.pinId ?? 0) <= 0)
        throw new Error('SCREENSHOT_PIN_FAILED');
      const pinId = input.pinId!;
      this.pins.set(pinId, {
        pinId,
        runtime: session.runtime,
        closed: false,
      });
      this.ensurePinRestoreShortcut();
      trace(session, 'output', {
        kind: input.kind,
        pinId,
        renderMs: Math.round(performance.now() - startedAt),
      });
      await this.dismiss(session.id);
      return { kind: input.kind, pinId, accepted: true };
    }
    const bytes = await this.materializeBytes(
      session,
      asset,
      annotations,
      outputSize,
      file?.format ?? 'png'
    );
    trace(session, 'output', {
      kind: input.kind,
      byteSize: bytes.length,
      renderMs: Math.round(performance.now() - startedAt),
    });

    // A successful output is terminal for the editor. Close the native layer before
    // returning to the runtime so the next hotkey always starts a fresh session.
    let result: {
      kind: NativeScreenshotOutputInput['kind'];
      accepted?: boolean;
      [key: string]: unknown;
    };
    switch (input.kind) {
      case 'clipboard':
        await writeClipboardImage(bytes);
        result = { kind: input.kind, accepted: true };
        break;
      case 'file': {
        if (!file) throw new Error('SCREENSHOT_OUTPUT_DENIED');
        const { filePath } = file;
        if (this.current !== session) return { kind: input.kind, accepted: false };
        // The custom window has no system overwrite confirmation.
        try {
          await fs.writeFile(filePath, bytes, { flag: 'wx' });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST')
            throw new Error('NATIVE_SCREENSHOT_FILE_EXISTS');
          throw error;
        }
        result = { kind: input.kind, accepted: true, filePath };
        break;
      }
      case 'knowledge':
        result = {
          kind: input.kind,
          ...(await saveAssetToKnowledge(asset, bytes, annotations)),
        };
        break;
      default:
        throw new Error('SCREENSHOT_OUTPUT_DENIED');
    }

    if (result.accepted !== false) await this.dismiss(session.id);
    return result;
  }

  async materializeResult(
    sessionId: string,
    assetId: string,
    annotations: NativeScreenshotAnnotation[]
  ) {
    const session = this.getSession(sessionId);
    const asset = this.getAsset(session, assetId);
    const rendered = await this.materializeBytes(session, asset, annotations);
    const result = buildNativeScreenshotResult(asset, [], annotations);
    result.image.pngBase64 = rendered.toString('base64');
    result.image.byteSize = rendered.length;
    result.annotations = annotations.map((a) => ({ ...a }));
    return result;
  }

  private async materializeBytes(
    session: Session,
    asset: NonNullable<Session['asset']>,
    annotations: NativeScreenshotAnnotation[],
    outputSize?: { width: number; height: number },
    format: NativeScreenshotFileFormat = 'png'
  ) {
    if (!session.runtime) throw new Error('SCREENSHOT_RUNTIME_UNAVAILABLE');
    const response = (await session.runtime.invoke(
      channels.materialize,
      {
        sessionId: session.id,
        assetId: asset.assetId,
        annotations,
        fileFormat: format,
        ...(outputSize ? { outputWidth: outputSize.width, outputHeight: outputSize.height } : {}),
      },
      15_000
    )) as { imageBase64?: unknown };
    if (typeof response?.imageBase64 !== 'string' || response.imageBase64.length === 0)
      throw new Error('SCREENSHOT_OUTPUT_IMAGE_INVALID');
    const bytes = Buffer.from(response.imageBase64, 'base64');
    if (bytes.length === 0 || bytes.length > 256 * 1024 * 1024)
      throw new Error('SCREENSHOT_OUTPUT_IMAGE_INVALID');
    if (this.current !== session) throw new Error('SCREENSHOT_SESSION_INVALID');
    return bytes;
  }

  // Esc / system close report after hiding. Host-initiated cancel and completion wait for hide ACK.
  finish(sessionId: string, state: 'completed' | 'cancelled' | 'failed', message?: string) {
    const session = this.current;
    if (!session || session.id !== sessionId) return;
    this.disposeSession();
    session.runtime?.setVisible(false);
    broadcastScreenshotState({ sessionId, state, message });
  }

  async dismiss(completedId?: string) {
    if (this.closing) return this.closing;
    const session = this.current;
    if (!session || (completedId !== undefined && session.id !== completedId)) return;
    this.closing = this.hide(session, completedId !== undefined);
    try {
      await this.closing;
    } finally {
      this.closing = undefined;
    }
  }

  private async hide(session: Session, completed: boolean) {
    const runtime = session.runtime;
    if (runtime) {
      try {
        const response = (await runtime.invoke(
          channels.dismiss,
          { sessionId: session.id },
          1500
        )) as { accepted?: boolean };
        if (!response?.accepted) throw new Error('SCREENSHOT_DISMISS_FAILED');
      } catch {
        if (this.current !== session) return;
        await this.stopBrokenRuntime(runtime.generation);
      }
    }
    if (completed) this.finish(session.id, 'completed', '截图完成');
    else this.finish(session.id, 'cancelled', '截图已取消');
  }

  dispose() {
    this.disposeSession();
    this.pins.clear();
    for (const win of this.recorders) {
      if (!win.isDestroyed()) win.destroy();
    }
    this.recorders.clear();
  }

  private disposeSession() {
    this.current = undefined;
  }

  async handlePinEvent(input: { pinId: number; action: string; annotations?: NativeScreenshotAnnotation[] }) {
    const pin = this.pins.get(input.pinId);
    if (!pin) throw new Error('PIN_IMAGE_NOT_FOUND');
    if (input.action === 'close') {
      pin.closed = true;
      return { accepted: true };
    }
    if (input.action === 'destroy') {
      this.pins.delete(pin.pinId);
      return { accepted: true };
    }
    if (input.action === 'copy') {
      await writeClipboardImage(await this.materializePin(pin, 'png'));
      return { accepted: true };
    }
    if (input.action === 'save') {
      const result = await dialog.showSaveDialog({
        defaultPath: path.join(app.getPath('desktop'), `screenshot-${Date.now()}.png`),
        filters: [
          { name: 'PNG 图片', extensions: ['png'] },
          { name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] },
          { name: 'WebP 图片', extensions: ['webp'] },
          { name: 'BMP 图片', extensions: ['bmp'] },
        ],
      });
      if (result.canceled || !result.filePath) return { accepted: false };
      const extension = path.extname(result.filePath).toLowerCase();
      const format: NativeScreenshotFileFormat = extension === '.jpg' || extension === '.jpeg'
        ? 'jpeg'
        : extension === '.webp'
          ? 'webp'
          : extension === '.bmp'
            ? 'bmp'
            : 'png';
      const bytes = await this.materializePin(pin, format);
      await fs.writeFile(result.filePath, bytes, { flag: 'wx' });
      return { accepted: true, filePath: result.filePath };
    }
    return { accepted: true };
  }

  private async materializePin(pin: NativePinHostState, format: NativeScreenshotFileFormat) {
    const response = (await pin.runtime.invoke(
      channels.pin,
      { action: 'materialize', pinId: pin.pinId, format },
      15_000
    )) as { imageBase64?: unknown };
    if (typeof response?.imageBase64 !== 'string' || response.imageBase64.length === 0)
      throw new Error('SCREENSHOT_PIN_RENDER_FAILED');
    const bytes = Buffer.from(response.imageBase64, 'base64');
    if (bytes.length === 0 || bytes.length > 256 * 1024 * 1024)
      throw new Error('SCREENSHOT_PIN_RENDER_FAILED');
    return bytes;
  }

  async restoreLastClosedPin() {
    const pin = [...this.pins.values()].reverse().find((candidate) => candidate.closed);
    if (!pin) return { accepted: true, pinId: null };
    const response = (await pin.runtime.invoke(channels.pin, { action: 'restore', pinId: pin.pinId }, 1500)) as {
      accepted?: boolean;
    };
    if (!response?.accepted) throw new Error('SCREENSHOT_PIN_RESTORE_FAILED');
    pin.closed = false;
    return { accepted: true, pinId: pin.pinId };
  }

  private ensurePinRestoreShortcut() {
    if (this.restoreShortcutRegistered) return;
    this.restoreShortcutRegistered = true;
    void import('../shortcuts/service')
      .then(({ shortcutService }) => shortcutService.syncFeatureShortcuts('screenshot-pin', [{
        id: 'restore-last-closed-pin',
        accelerator: 'CommandOrControl+Shift+Alt+V',
        action: () => {
          void this.restoreLastClosedPin().catch((error) => {
            console.warn('[screenshot] Pin image restore failed:', error);
          });
        },
      }]))
      .then(([result]) => {
        if (result?.status !== 'registered') {
          this.restoreShortcutRegistered = false;
          console.warn(`[screenshot] Pin restore shortcut unavailable: ${result?.message ?? 'unknown'}`);
        }
      })
      .catch((error) => {
        this.restoreShortcutRegistered = false;
        console.warn('[screenshot] Failed to register pin restore shortcut:', error);
      });
  }

  private getSession(sessionId: string) {
    if (!this.current || this.current.id !== sessionId)
      throw new Error('SCREENSHOT_SESSION_INVALID');
    return this.current;
  }
  private getAsset(session: Session, assetId: string) {
    if (!session.asset || session.asset.assetId !== assetId)
      throw new Error('SCREENSHOT_ASSET_INVALID');
    return session.asset;
  }
}

function validateAnnotation(
  annotation: NativeScreenshotAnnotation,
  asset: NativeScreenshotAssetRef
) {
  if (
    !annotation ||
    typeof annotation.id !== 'string' ||
    annotation.id.length === 0 ||
    annotation.id.length > 128 ||
    !Array.isArray(annotation.points) ||
    annotation.points.length === 0 ||
    annotation.points.length > 10_000 ||
    !Number.isFinite(annotation.strokeWidth) ||
    annotation.strokeWidth <= 0 ||
    annotation.strokeWidth > 256 ||
    (annotation.text?.length ?? 0) > 1_000
  ) {
    throw new Error('SCREENSHOT_BOUNDS_INVALID: invalid annotation');
  }
  if (
    annotation.points.some(
      (point) =>
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y) ||
        point.x < 0 ||
        point.y < 0 ||
        point.x > asset.width ||
        point.y > asset.height
    )
  ) {
    throw new Error('SCREENSHOT_BOUNDS_INVALID: annotation outside image');
  }
}

async function saveAssetToKnowledge(
  asset: NativeScreenshotAssetRef,
  bytes: Buffer,
  annotations: NativeScreenshotAnnotation[]
) {
  const database = dbManager.getDatabase() as unknown as {
    createKnowledgeAsset: (input: Record<string, unknown>) => Promise<{ id: string }>;
  };
  const hash = createHash('sha256').update(bytes).digest('hex');
  const assetDir = path.join(
    app.getPath('userData'),
    'knowledge-assets',
    'screenshots',
    hash.slice(0, 2)
  );
  await fs.mkdir(assetDir, { recursive: true });
  const storagePath = path.join(assetDir, hash + '.png');
  await fs.writeFile(storagePath, bytes, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
  const created = await database.createKnowledgeAsset({
    hash,
    originalName: 'screenshot-' + asset.capturedAt.replace(/[:.]/g, '-') + '.png',
    mimeType: 'image/png',
    extension: '.png',
    sizeBytes: bytes.length,
    storagePath,
    extractedText: '',
    metadataJson: JSON.stringify({ screenshotAssetId: asset.assetId, annotations }),
    importStatus: 'ready',
  });
  return { assetId: created.id, accepted: true };
}

export function buildNativeScreenshotResult(
  asset: NativeScreenshotAssetRef,
  blocks: ScreenshotRecognitionResult['blocks'] = [],
  annotations: NativeScreenshotAnnotation[] = []
): ScreenshotRecognitionResult {
  return {
    image: {
      pngBase64: '',
      mimeType: 'image/png',
      byteSize: 0,
      displayId: asset.displayId,
      region: asset.logicalRegion,
      capturedAt: asset.capturedAt,
    },
    blocks: blocks.map((block) => ({
      ...block,
      metadata: { ...block.metadata, assetId: asset.assetId },
    })),
    elapsedMs: 0,
    warnings: annotations.length > 0 ? [annotations.length + ' native annotations applied'] : [],
  };
}

function validateFileExport(input: NativeScreenshotOutputInput): {
  filePath: string;
  format: NativeScreenshotFileFormat;
} {
  const { filePath } = input;
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath))
    throw new Error('SCREENSHOT_OUTPUT_DENIED: custom save path is required');
  const format = input.fileFormat ?? 'png';
  const extension = path.extname(filePath).toLowerCase();
  switch (format) {
    case 'jpeg':
      if (extension === '.jpg' || extension === '.jpeg') return { filePath, format };
      break;
    case 'png':
    case 'webp':
    case 'bmp':
      if (extension === '.' + format) return { filePath, format };
  }
  throw new Error('SCREENSHOT_FORMAT_INVALID');
}

function normalizeOutputSize(
  input: NativeScreenshotOutputInput,
  asset: NativeScreenshotAssetRef
): { width: number; height: number } | undefined {
  const width = input.outputWidth;
  const height = input.outputHeight;
  if (width === undefined && height === undefined) return undefined;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 16_384 ||
    height > 16_384 ||
    width * height > 67_108_864
  ) {
    throw new Error('SCREENSHOT_BOUNDS_INVALID: invalid output size');
  }
  if (width === asset.width && height === asset.height) return undefined;
  return { width, height };
}
