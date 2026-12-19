import { screen } from 'electron';
import * as nativeCore from '@guyantools/core';
import type { ScreenshotCaptureImage, ScreenshotRect } from '@/contracts/screenshot';

type NativeCaptureModule = typeof nativeCore & {
  captureScreenshotFrameNative?: (
    x: number,
    y: number,
    width: number,
    height: number,
    scaleFactor: number
  ) => Promise<string>;
  writeScreenshotFrameNative?: (filePath: string) => Promise<string>;
  clearScreenshotFrameNative?: () => void;
  captureScreenshotRegionNative?: (
    x: number,
    y: number,
    width: number,
    height: number,
    scaleFactor: number,
    allowFreshCapture?: boolean
  ) => Promise<Buffer>;
  captureScreenshotRegionNativeToFile?: (
    x: number,
    y: number,
    width: number,
    height: number,
    scaleFactor: number,
    allowFreshCapture: boolean,
    filePath: string
  ) => Promise<string>;
};
const nativeCapture = nativeCore as NativeCaptureModule;

function elapsedSince(startedAt: number) {
  return Math.round(performance.now() - startedAt);
}

export async function captureScreenshotFrameNative(
  bounds: ScreenshotRect,
  _scaleFactor: number
): Promise<string> {
  const captureFrame = nativeCapture.captureScreenshotFrameNative;
  if (!captureFrame) throw new Error('NATIVE_SCREEN_FRAME_UNAVAILABLE');
  const startedAt = performance.now();
  const physicalBounds = logicalRectToPhysical(bounds);
  const metadata = await captureFrame(
    physicalBounds.x,
    physicalBounds.y,
    physicalBounds.width,
    physicalBounds.height,
    1
  );
  console.info('[screenshot][T2] native desktop frame ready', {
    elapsedMs: elapsedSince(startedAt),
    ...JSON.parse(metadata),
  });
  return metadata;
}

export async function writeScreenshotFrameNative(filePath: string): Promise<{
  width: number;
  height: number;
  byteSize: number;
}> {
  const writeFrame = nativeCapture.writeScreenshotFrameNative;
  if (!writeFrame) throw new Error('NATIVE_SCREEN_FRAME_EXPORT_UNAVAILABLE');
  const startedAt = performance.now();
  const metadata = JSON.parse(await writeFrame(filePath)) as {
    width: number;
    height: number;
    byteSize: number;
  };
  console.info('[screenshot][T3] raw frame file ready', {
    elapsedMs: elapsedSince(startedAt),
    ...metadata,
  });
  return metadata;
}

export function clearScreenshotFrameNative(): void {
  nativeCapture.clearScreenshotFrameNative?.();
}

export async function captureScreenshotRegionRawNative(
  region: ScreenshotRect,
  displayId: number,
  filePath: string,
  allowFreshCapture = false
): Promise<{ width: number; height: number; byteSize: number }> {
  const display =
    screen.getAllDisplays().find((item) => item.id === displayId) ??
    screen.getDisplayMatching(region);
  const captureToFile = nativeCapture.captureScreenshotRegionNativeToFile;
  if (!captureToFile) throw new Error('NATIVE_SCREEN_RAW_CAPTURE_UNAVAILABLE');
  const startedAt = performance.now();
  const physicalRegion = logicalRectToPhysical(region);
  const metadata = JSON.parse(
    await captureToFile(
      physicalRegion.x,
      physicalRegion.y,
      physicalRegion.width,
      physicalRegion.height,
      1,
      allowFreshCapture,
      filePath
    )
  ) as { width: number; height: number; byteSize: number };
  console.info('[screenshot] native raw region materialized', {
    elapsedMs: elapsedSince(startedAt),
    displayId: display.id,
    ...metadata,
  });
  return metadata;
}

/** Kept for callers that explicitly need a PNG outside the native editor hot path. */
export async function captureScreenshotRegionNative(
  region: ScreenshotRect,
  displayId: number,
  allowFreshCapture = false
): Promise<ScreenshotCaptureImage> {
  const display =
    screen.getAllDisplays().find((item) => item.id === displayId) ??
    screen.getDisplayMatching(region);
  const capture = nativeCapture.captureScreenshotRegionNative;
  if (!capture) throw new Error('NATIVE_SCREEN_CAPTURE_UNAVAILABLE');
  const startedAt = performance.now();
  const physicalRegion = logicalRectToPhysical(region);
  const png = await capture(
    physicalRegion.x,
    physicalRegion.y,
    physicalRegion.width,
    physicalRegion.height,
    1,
    allowFreshCapture
  );
  console.info('[screenshot] native PNG callback completed', {
    elapsedMs: elapsedSince(startedAt),
  });
  if (!png.length) throw new Error('NATIVE_SCREEN_CAPTURE_EMPTY');
  return {
    pngBase64: png.toString('base64'),
    mimeType: 'image/png',
    byteSize: png.length,
    displayId: display.id,
    region,
    capturedAt: new Date().toISOString(),
  };
}

export function rectFromPhysicalPoints(
  start: { x: number; y: number },
  end: { x: number; y: number }
): ScreenshotRect {
  return {
    x: Math.floor(Math.min(start.x, end.x)),
    y: Math.floor(Math.min(start.y, end.y)),
    width: Math.max(1, Math.ceil(Math.max(start.x, end.x)) - Math.floor(Math.min(start.x, end.x))),
    height: Math.max(1, Math.ceil(Math.max(start.y, end.y)) - Math.floor(Math.min(start.y, end.y))),
  };
}

function logicalRectToPhysical(rect: ScreenshotRect): ScreenshotRect {
  const start = screen.dipToScreenPoint({ x: rect.x, y: rect.y });
  const end = screen.dipToScreenPoint({ x: rect.x + rect.width, y: rect.y + rect.height });
  return rectFromPhysicalPoints(start, end);
}
