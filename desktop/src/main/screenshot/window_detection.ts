import { desktopCapturer, screen } from 'electron';
import * as nativeCore from '@guyantools/core';
import type { ScreenshotDetectedWindow, ScreenshotRect } from '@/contracts/screenshot';

interface NativeWindowRecord {
  id: string;
  title: string;
  processName?: string;
  physicalBounds: ScreenshotRect;
}

interface CaptureWindowSource {
  id: string;
  name: string;
  display_id?: string;
}

interface WindowDisplay {
  id: number;
  scaleFactor: number;
  bounds: ScreenshotRect;
  workArea: ScreenshotRect;
}

type WindowDetectionCore = typeof nativeCore & {
  listVisibleWindowsNative?: () => Promise<string>;
};

export function mapNativeWindowsToCaptureSources(
  nativeWindows: NativeWindowRecord[],
  sources: CaptureWindowSource[],
  displays: WindowDisplay[]
): ScreenshotDetectedWindow[] {
  const results: ScreenshotDetectedWindow[] = [];
  const remainingNativeWindows = [...nativeWindows];
  for (const source of sources) {
    const displayId = source.display_id ? Number(source.display_id) : undefined;
    const display = displayId ? displays.find((candidate) => candidate.id === displayId) : undefined;
    if (!display || !source.name?.trim()) continue;
    const nativeIndex = remainingNativeWindows.findIndex(
      (candidate) =>
        candidate.title.trim() === source.name.trim() &&
        intersectsPhysical(candidate.physicalBounds, display)
    );
    if (nativeIndex < 0) continue;
    const [nativeWindow] = remainingNativeWindows.splice(nativeIndex, 1);
    if (!display) continue;
    if (!nativeWindow) continue;
    results.push({
      id: source.id,
      title: nativeWindow.title,
      displayId: display.id,
      boundsExact: true,
      processName: nativeWindow.processName,
      bounds: physicalToLogical(nativeWindow.physicalBounds, display),
    });
  }
  return results;
}

/** Detect exact top-level HWND bounds on Windows, with desktopCapturer fallback. */
export async function detectVisibleWindows(): Promise<ScreenshotDetectedWindow[]> {
  const sources = (await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 1, height: 1 },
    fetchWindowIcons: false,
  })) as CaptureWindowSource[];
  const displays = screen.getAllDisplays();
  const nativeEnum = (nativeCore as WindowDetectionCore).listVisibleWindowsNative;
  if (nativeEnum) {
    try {
      const nativeWindows = JSON.parse(await nativeEnum()) as NativeWindowRecord[];
      const exact = mapNativeWindowsToCaptureSources(nativeWindows, sources, displays);
      if (exact.length > 0) return exact;
    } catch (error) {
      console.warn('[screenshot] native window enumeration unavailable; using work-area fallback', error);
    }
  }

  return sources.flatMap((source) => {
    if (!source.name?.trim()) return [];
    const displayId = source.display_id ? Number(source.display_id) : undefined;
    const display = displayId ? displays.find((item) => item.id === displayId) : undefined;
    if (!display) return [];
    return [{
      id: source.id,
      title: source.name,
      displayId: display.id,
      boundsExact: false,
      bounds: { ...display.workArea },
    }];
  });
}

function intersectsPhysical(bounds: ScreenshotRect, display: WindowDisplay) {
  const scale = display.scaleFactor || 1;
  const left = display.bounds.x * scale;
  const top = display.bounds.y * scale;
  const right = left + display.bounds.width * scale;
  const bottom = top + display.bounds.height * scale;
  return bounds.x < right && bounds.x + bounds.width > left && bounds.y < bottom && bounds.y + bounds.height > top;
}

function physicalToLogical(bounds: ScreenshotRect, display: WindowDisplay): ScreenshotRect {
  const scale = display.scaleFactor || 1;
  return {
    x: display.bounds.x + (bounds.x - display.bounds.x * scale) / scale,
    y: display.bounds.y + (bounds.y - display.bounds.y * scale) / scale,
    width: bounds.width / scale,
    height: bounds.height / scale,
  };
}
