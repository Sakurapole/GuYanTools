import { screen } from 'electron';
import type { NativeScreenshotDisplay } from '@/contracts/native_screenshot';
import type { ScreenshotRect } from '@/contracts/screenshot';

export function getCaptureDisplay(): NativeScreenshotDisplay {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const physicalBounds = screen.dipToScreenRect(null, display.bounds);
  const workArea = screen.dipToScreenRect(null, display.workArea);
  return {
    id: display.id,
    scaleFactor: display.scaleFactor,
    rotation: display.rotation,
    logicalBounds: display.bounds,
    physicalBounds,
    workArea,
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
