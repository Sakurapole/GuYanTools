import { desktopCapturer, screen } from 'electron';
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
  clearScreenshotFrameNative?: () => void;
  captureScreenshotRegionNative?: (
    x: number,
    y: number,
    width: number,
    height: number,
    scaleFactor: number,
    allowFreshCapture?: boolean
  ) => Promise<Buffer>;
};
const nativeCapture = nativeCore as NativeCaptureModule;

export async function captureScreenshotFrameNative(
  bounds: ScreenshotRect,
  _scaleFactor: number
): Promise<string> {
  const captureFrame = nativeCapture.captureScreenshotFrameNative;
  if (!captureFrame) throw new Error('NATIVE_SCREEN_FRAME_UNAVAILABLE');
  const startedAt = Date.now();
  const physicalBounds = logicalRectToPhysical(bounds);
  const metadata = await captureFrame(
    physicalBounds.x,
    physicalBounds.y,
    physicalBounds.width,
    physicalBounds.height,
    1
  );
  console.info('[screenshot] native desktop frame cached', {
    elapsedMs: Date.now() - startedAt,
    ...JSON.parse(metadata),
  });
  return metadata;
}

export function clearScreenshotFrameNative(): void {
  nativeCapture.clearScreenshotFrameNative?.();
}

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
  const startedAt = Date.now();
  const physicalRegion = logicalRectToPhysical(region);
  const png = await capture(
    physicalRegion.x,
    physicalRegion.y,
    physicalRegion.width,
    physicalRegion.height,
    1,
    allowFreshCapture
  );
  console.info('[screenshot] native GDI callback completed', { elapsedMs: Date.now() - startedAt });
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

// ── 原始截图方式（回退用） ────────────────────────

export async function captureScreenshotRegion(
  region: ScreenshotRect,
  displayId: number
): Promise<ScreenshotCaptureImage> {
  const display =
    screen.getAllDisplays().find((item) => item.id === displayId) ??
    screen.getDisplayMatching(region);
  const source = await getScreenSource(display.id);
  const fullImage = source.thumbnail;
  if (fullImage.isEmpty()) {
    throw new Error('无法读取屏幕截图');
  }

  const scaleFactor = display.scaleFactor || 1;
  const cropRect = {
    x: Math.round((region.x - display.bounds.x) * scaleFactor),
    y: Math.round((region.y - display.bounds.y) * scaleFactor),
    width: Math.round(region.width * scaleFactor),
    height: Math.round(region.height * scaleFactor),
  };

  const cropped = fullImage.crop(cropRect);
  const png = cropped.toPNG();
  if (!png.length) {
    throw new Error('区域截图编码失败');
  }

  return {
    pngBase64: png.toString('base64'),
    mimeType: 'image/png',
    byteSize: png.length,
    displayId: display.id,
    region,
    capturedAt: new Date().toISOString(),
  };
}

async function getScreenSource(displayId: number) {
  const displays = screen.getAllDisplays();
  const maxWidth = Math.max(
    ...displays.map((display) => Math.ceil(display.bounds.width * display.scaleFactor))
  );
  const maxHeight = Math.max(
    ...displays.map((display) => Math.ceil(display.bounds.height * display.scaleFactor))
  );
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: maxWidth, height: maxHeight },
  });
  const source = sources.find((item) => item.display_id === String(displayId)) ?? sources[0];
  if (!source) {
    throw new Error('未找到可用屏幕源');
  }
  return source;
}
