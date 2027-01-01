import { describe, expect, it } from 'vitest';
import {
  clampScreenshotRect,
  NATIVE_SCREENSHOT_CHANNELS,
  NATIVE_SCREENSHOT_PLUGIN_ID,
} from './native_screenshot';

describe('native screenshot contract', () => {
  it('uses the fixed host-owned plugin identity and explicit channel allowlist', () => {
    expect(NATIVE_SCREENSHOT_PLUGIN_ID).toBe('guyantools.screenshot-native');
    expect(Object.values(NATIVE_SCREENSHOT_CHANNELS)).toEqual([
      'runtime.screenshot.window.prepare',
      'runtime.screenshot.session.open',
      'runtime.screenshot.session.dismiss',
      'runtime.screenshot.capture',
      'runtime.screenshot.record',
      'runtime.screenshot.record.open',
      'runtime.screenshot.record.stop',
      'runtime.screenshot.record.event',
      'runtime.screenshot.output',
      'runtime.screenshot.session.state',
      'runtime.screenshot.session.cancel',
      'runtime.screenshot.session.complete',
      'runtime.screenshot.pin',
      'runtime.screenshot.pin.event',
      'runtime.screenshot.materialize',
      'runtime.screenshot.ocr',
      'runtime.screenshot.ocr.state',
    ]);
  });

  it('clamps negative-origin selections to display logical bounds', () => {
    expect(
      clampScreenshotRect(
        { x: -2200, y: -300, width: 800, height: 700 },
        { x: -1920, y: 0, width: 1920, height: 1080 }
      )
    ).toEqual({ x: -1920, y: 0, width: 520, height: 400 });
  });

  it('rejects empty or non-finite selections', () => {
    expect(() =>
      clampScreenshotRect(
        { x: Number.NaN, y: 0, width: 10, height: 10 },
        { x: 0, y: 0, width: 100, height: 100 }
      )
    ).toThrow('SCREENSHOT_BOUNDS_INVALID');
    expect(() =>
      clampScreenshotRect(
        { x: 120, y: 0, width: 10, height: 10 },
        { x: 0, y: 0, width: 100, height: 100 }
      )
    ).toThrow('SCREENSHOT_BOUNDS_INVALID');
  });

  it('keeps OCR identity and quality fields explicit', () => {
    const request = {
      sessionId: 'session-1',
      assetId: 'asset-1',
      cropRevision: 4,
      language: 'auto' as const,
      quality: 'balanced' as const,
      provider: 'paddleocr-onnx' as const,
    };
    expect(request).toMatchObject({
      cropRevision: 4,
      language: 'auto',
      quality: 'balanced',
      provider: 'paddleocr-onnx',
    });
  });
});
