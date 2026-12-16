import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { app, dialog, nativeImage, screen } from 'electron';
import { writeClipboardImage } from '@/main/clipboard/clipboard_api';
import type {
  NativeScreenshotAnnotation,
  NativeScreenshotAssetRef,
  NativeScreenshotCaptureInput,
  NativeScreenshotDisplay,
  NativeScreenshotOutputInput,
  NativeScreenshotPreviewInput,
  NativeScreenshotSessionBootstrap,
  NativeScreenshotSessionRequest,
  NativeScreenshotRecognitionInput,
} from '@/contracts/native_screenshot';
import type { ScreenshotRecognitionResult, ScreenshotRect } from '@/contracts/screenshot';
import { dbManager } from '@/core/database';
import { captureScreenshotFrameNative, captureScreenshotRegionNative } from './capture';
import { recognizeScreenshotUiBlocksNative } from './native_recognition';
import { createPinWindow } from './pin_window';
import { detectVisibleWindows } from './window_detection';
import { renderAnnotationsOnBgra } from './native_annotation_renderer';

interface NativeScreenshotSession {
  id: string;
  request: NativeScreenshotSessionRequest;
  directory: string;
  assetRoot: string;
  displays: NativeScreenshotDisplay[];
  assets: Map<string, NativeScreenshotAssetRef>;
  bootstrap: NativeScreenshotSessionBootstrap;
  claimed: boolean;
}

export class NativeScreenshotHost {
  private readonly sessions = new Map<string, NativeScreenshotSession>();

  async start(request: NativeScreenshotSessionRequest): Promise<NativeScreenshotSessionBootstrap> {
    const displays = getNativeDisplays();
    if (displays.length === 0) throw new Error('SCREENSHOT_CAPTURE_FAILED: no displays');
    const cursor = screen.getCursorScreenPoint();
    const selected = screen.getDisplayNearestPoint(cursor);
    let windows: NativeScreenshotSessionBootstrap['windows'] = [];
    try {
      windows = await detectVisibleWindows();
    } catch (error) {
      console.warn('[screenshot] window discovery failed for native session', error);
    }
    if (request.mode === 'window' && !windows.some((item) => item.boundsExact)) {
      throw new Error('SCREENSHOT_WINDOW_BOUNDS_UNAVAILABLE');
    }
    const selectedWindow =
      windows.find((item) => item.boundsExact && item.displayId === selected.id) ??
      windows.find((item) => item.boundsExact);
    const selectedDisplayId = request.mode === 'window' ? (selectedWindow?.displayId ?? selected.id) : selected.id;
    const orderedWindows = selectedWindow
      ? [selectedWindow, ...windows.filter((item) => item.id !== selectedWindow.id)]
      : windows;
    const sessionId = randomUUID();
    const directory = path.join(app.getPath('temp'), 'guyantools-screenshot-native', sessionId);
    const assetRoot = path.join(directory, 'assets');
    await fs.mkdir(assetRoot, { recursive: true });
    const session: NativeScreenshotSession = {
      id: sessionId,
      request,
      directory,
      assetRoot,
      displays,
      assets: new Map(),
      bootstrap: undefined as unknown as NativeScreenshotSessionBootstrap,
      claimed: false,
    };
    this.sessions.set(sessionId, session);
    const captureDisplay =
      displays.find((display) => display.id === selectedDisplayId) ??
      displays.find((display) => display.id === selected.id);
    if (!captureDisplay) throw new Error('SCREENSHOT_CAPTURE_FAILED: selected display unavailable');
    try {
      await captureScreenshotFrameNative(captureDisplay.logicalBounds, captureDisplay.scaleFactor || 1);
    } catch (error) {
      this.sessions.delete(sessionId);
      await fs.rm(directory, { recursive: true, force: true });
      throw error;
    }
    const bootstrap: NativeScreenshotSessionBootstrap = {
      sessionId,
      request,
      displays,
      windows: orderedWindows,
      selectedDisplayId,
      sessionDirectory: directory,
      assetRoot,
    };
    session.bootstrap = bootstrap;
    return bootstrap;
  }

  takePendingSession() {
    const session = [...this.sessions.values()].find((candidate) => !candidate.claimed);
    if (!session) throw new Error('SCREENSHOT_SESSION_INVALID: no pending session');
    session.claimed = true;
    return session.bootstrap;
  }

  getRequest(sessionId: string) {
    return this.getSession(sessionId).request;
  }

  getActiveRequest() {
    return [...this.sessions.values()][0]?.request;
  }

  async capture(input: NativeScreenshotCaptureInput) {
    const session = this.getSession(input.sessionId);
    const display = session.displays.find((candidate) => candidate.id === input.displayId);
    if (!display) throw new Error('SCREENSHOT_BOUNDS_INVALID: display is not in session topology');
    let bounds = display.logicalBounds;
    if (session.request.mode === 'window') {
      if (!input.sourceWindowId) {
        throw new Error('SCREENSHOT_BOUNDS_INVALID: source window is required');
      }
      const sourceWindow = session.bootstrap.windows.find((candidate) => candidate.id === input.sourceWindowId);
      if (!sourceWindow) throw new Error('SCREENSHOT_BOUNDS_INVALID: source window is not in session topology');
      if (!sourceWindow.boundsExact) throw new Error('SCREENSHOT_BOUNDS_INVALID: source window bounds are approximate');
      if (sourceWindow.displayId !== undefined && sourceWindow.displayId !== display.id) {
        throw new Error('SCREENSHOT_BOUNDS_INVALID: source window display does not match');
      }
      bounds = sourceWindow.bounds;
    }
    const region = clampRect(input.region, bounds);
    const image = await captureScreenshotRegionNative(region, display.id);
    const png = Buffer.from(image.pngBase64, 'base64');
    const decoded = nativeImage.createFromBuffer(png);
    if (decoded.isEmpty()) throw new Error('SCREENSHOT_CAPTURE_FAILED: empty image');
    const assetId = randomUUID();
    const filePath = path.join(session.assetRoot, `${assetId}.png`);
    await fs.writeFile(filePath, png, { flag: 'wx' });
    const ref: NativeScreenshotAssetRef = {
      assetId,
      filePath,
      mimeType: 'image/png',
      byteSize: png.length,
      width: decoded.getSize().width,
      height: decoded.getSize().height,
      displayId: display.id,
      logicalRegion: region,
      capturedAt: image.capturedAt,
    };
    session.assets.set(assetId, ref);
    return ref;
  }

  async recognize(input: NativeScreenshotRecognitionInput) {
    const session = this.getSession(input.sessionId);
    const asset = this.getAsset(session, input.assetId);
    if (input.mode !== 'local-heuristic') {
      throw new Error(`SCREENSHOT_OCR_UNAVAILABLE: ${input.mode}`);
    }
    const startedAt = Date.now();
    const blocks = await recognizeScreenshotUiBlocksNative(await fs.readFile(asset.filePath), {
      minBlockWidth: 8,
      minBlockHeight: 8,
      mergeGap: 4,
      maxBlocks: 200,
    });
    return { asset, blocks, elapsedMs: Date.now() - startedAt, warnings: [] as string[] };
  }

  async output(input: NativeScreenshotOutputInput) {
    const session = this.getSession(input.sessionId);
    const asset = this.getAsset(session, input.assetId);
    const bytes = await this.renderedPng(asset, input.annotations ?? []);
    switch (input.kind) {
      case 'clipboard': {
        const image = nativeImage.createFromBuffer(bytes);
        if (image.isEmpty()) throw new Error('SCREENSHOT_OUTPUT_DENIED: invalid image');
        await writeClipboardImage(image.toPNG());
        return { kind: input.kind, accepted: true };
      }
      case 'file': {
        const result = await dialog.showSaveDialog({
          defaultPath: input.fileName ?? `screenshot-${Date.now()}.png`,
          filters: [{ name: 'PNG 图片', extensions: ['png'] }],
        });
        if (result.canceled || !result.filePath) return { kind: input.kind, accepted: false };
        await fs.writeFile(result.filePath, bytes);
        return { kind: input.kind, accepted: true, filePath: result.filePath };
      }
      case 'pin':
        return {
          kind: input.kind,
          ...(await createPinWindow({ pngBase64: bytes.toString('base64') })),
        };
      case 'knowledge':
        return {
          kind: input.kind,
          ...(await saveAssetToKnowledge(asset, bytes, input.annotations ?? [])),
        };
      case 'ai': {
        return { kind: input.kind, accepted: true, assetId: asset.assetId };
      }
    }
  }

  async preview(input: NativeScreenshotPreviewInput) {
    const session = this.getSession(input.sessionId);
    const asset = this.getAsset(session, input.assetId);
    const bytes = await this.renderedPng(asset, input.annotations);
    const previewPath = path.join(session.assetRoot, `${asset.assetId}-${randomUUID()}-preview.png`);
    await fs.writeFile(previewPath, bytes);
    return { assetId: asset.assetId, filePath: previewPath, width: asset.width, height: asset.height };
  }

  async complete(sessionId: string, assetId: string, annotations: NativeScreenshotAnnotation[]) {
    const session = this.getSession(sessionId);
    const asset = this.getAsset(session, assetId);
    for (const annotation of annotations) validateAnnotation(annotation, asset);
    return { sessionId, asset, annotations };
  }

  async materializeResult(
    sessionId: string,
    assetId: string,
    blocks: ScreenshotRecognitionResult['blocks'] = [],
    annotations: NativeScreenshotAnnotation[] = [],
    additionalWarnings: string[] = []
  ) {
    const session = this.getSession(sessionId);
    const asset = this.getAsset(session, assetId);
    const result = buildNativeScreenshotResult(asset, blocks, annotations);
    result.image.pngBase64 = (await this.renderedPng(asset, annotations)).toString('base64');
    result.image.byteSize = Buffer.byteLength(result.image.pngBase64, 'base64');
    result.annotations = annotations.map((annotation) => ({ ...annotation }));
    result.warnings.push(...additionalWarnings);
    return result;
  }

  private async renderedPng(asset: NativeScreenshotAssetRef, annotations: NativeScreenshotAnnotation[]) {
    if (annotations.length > 500) throw new Error('SCREENSHOT_BOUNDS_INVALID: too many annotations');
    const source = await fs.readFile(asset.filePath);
    if (annotations.length === 0) return source;
    for (const annotation of annotations) validateAnnotation(annotation, asset);
    const decoded = nativeImage.createFromBuffer(source);
    if (decoded.isEmpty()) throw new Error('SCREENSHOT_ASSET_INVALID');
    const size = decoded.getSize();
    const bgra = renderAnnotationsOnBgra(decoded.toBitmap(), size.width, size.height, annotations);
    const rendered = nativeImage.createFromBitmap(bgra, size);
    if (rendered.isEmpty()) throw new Error('SCREENSHOT_ANNOTATION_RENDER_FAILED');
    const bytes = rendered.toPNG();
    return bytes;
  }

  async cancel(sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    await fs.rm(session.directory, { recursive: true, force: true });
  }

  async dispose() {
    await Promise.all([...this.sessions.keys()].map((sessionId) => this.cancel(sessionId)));
  }

  private getSession(sessionId: string) {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('SCREENSHOT_SESSION_INVALID');
    return session;
  }

  private getAsset(session: NativeScreenshotSession, assetId: string) {
    const asset = session.assets.get(assetId);
    if (!asset || !isInside(asset.filePath, session.assetRoot)) {
      throw new Error('SCREENSHOT_ASSET_INVALID');
    }
    return asset;
  }
}

function getNativeDisplays(): NativeScreenshotDisplay[] {
  return screen.getAllDisplays().map((display) => ({
    id: display.id,
    scaleFactor: display.scaleFactor || 1,
    logicalBounds: display.bounds,
    physicalBounds: {
      x: Math.round(display.bounds.x * (display.scaleFactor || 1)),
      y: Math.round(display.bounds.y * (display.scaleFactor || 1)),
      width: Math.round(display.bounds.width * (display.scaleFactor || 1)),
      height: Math.round(display.bounds.height * (display.scaleFactor || 1)),
    },
    workArea: display.workArea,
  }));
}

function clampRect(rect: ScreenshotRect, bounds: ScreenshotRect): ScreenshotRect {
  const left = Math.max(rect.x, bounds.x);
  const top = Math.max(rect.y, bounds.y);
  const right = Math.min(rect.x + rect.width, bounds.x + bounds.width);
  const bottom = Math.min(rect.y + rect.height, bounds.y + bounds.height);
  if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) {
    throw new Error('SCREENSHOT_BOUNDS_INVALID');
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function isInside(filePath: string, root: string) {
  const normalizedRoot = path.resolve(root) + path.sep;
  return path.resolve(filePath).startsWith(normalizedRoot);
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
  const storagePath = path.join(assetDir, `${hash}.png`);
  await fs.writeFile(storagePath, bytes, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
  const created = await database.createKnowledgeAsset({
    hash,
    originalName: `screenshot-${asset.capturedAt.replace(/[:.]/g, '-')}.png`,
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
      byteSize: asset.byteSize,
      displayId: asset.displayId,
      region: asset.logicalRegion,
      capturedAt: asset.capturedAt,
    },
    blocks: blocks.map((block) => ({
      ...block,
      metadata: { ...block.metadata, assetId: asset.assetId },
    })),
    elapsedMs: 0,
    warnings: annotations.length > 0 ? [`${annotations.length} native annotations applied`] : [],
  };
}
