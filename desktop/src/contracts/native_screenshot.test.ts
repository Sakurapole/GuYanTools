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
      'runtime.screenshot.session.take',
      'runtime.screenshot.capture',
      'runtime.screenshot.preview',
      'runtime.screenshot.output',
      'runtime.screenshot.session.state',
      'runtime.screenshot.session.cancel',
      'runtime.screenshot.session.complete',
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
});
