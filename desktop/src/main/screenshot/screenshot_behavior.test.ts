import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { startScreenshotCaptureWithFallback } from './capture_start';

const sourceRoot = resolve(process.cwd(), 'src');

describe('screenshot interaction behavior', () => {
  it('starts the native built-in when the main-window capture request prefers it', async () => {
    const request = { mode: 'region' as const, recognize: true };
    const startNative = vi.fn().mockResolvedValue({ accepted: true });
    const startElectron = vi.fn().mockResolvedValue({ accepted: true });

    await expect(
      startScreenshotCaptureWithFallback(request, {
        useNative: true,
        startNative,
        startElectron,
      })
    ).resolves.toEqual({ accepted: true });

    expect(startNative).toHaveBeenCalledWith(request);
    expect(startElectron).not.toHaveBeenCalled();
  });

  it('falls back to the Electron overlay when native startup fails', async () => {
    const request = { mode: 'region' as const, recognize: true };
    const error = new Error('native runtime unavailable');
    const startNative = vi.fn().mockRejectedValue(error);
    const startElectron = vi.fn().mockResolvedValue({ accepted: true });
    const onNativeFailure = vi.fn();

    await expect(
      startScreenshotCaptureWithFallback(request, {
        useNative: true,
        startNative,
        startElectron,
        onNativeFailure,
      })
    ).resolves.toEqual({ accepted: true });

    expect(onNativeFailure).toHaveBeenCalledWith(error);
    expect(startElectron).toHaveBeenCalledWith(request);
  });

  it('keeps Electron as the path when native is not requested', async () => {
    const request = { mode: 'region' as const, recognize: true };
    const startNative = vi.fn().mockResolvedValue({ accepted: true });
    const startElectron = vi.fn().mockResolvedValue({ accepted: true });

    await startScreenshotCaptureWithFallback(request, {
      useNative: false,
      startNative,
      startElectron,
    });

    expect(startNative).not.toHaveBeenCalled();
    expect(startElectron).toHaveBeenCalledWith(request);
  });

  it('routes the renderer start-capture IPC through the native-preferring path', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/ipc.ts'), 'utf8');

    expect(source).toContain('return startScreenshotCaptureFromHost(request, true);');
    expect(source).toContain(
      "useNative: preferNative || process.env.GUYANTOOLS_NATIVE_SCREENSHOT === '1'"
    );
  });

  it('prewarms and reuses the loaded capture window instead of loading it on every capture', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/window.ts'), 'utf8');

    expect(source).toContain('prepareScreenshotWindow');
    expect(source).toContain('screenshotWindow && !screenshotWindow.isDestroyed()');
    expect(source).toContain('screenshotWindow.hide()');
    expect(source).not.toContain('win.close()');
    expect(source).toContain(
      "win.webContents.send('screenshot:capture-options', currentCaptureOptions)"
    );
  });

  it('captures a native desktop frame before showing the selection overlay', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/window.ts'), 'utf8');

    expect(source).toContain('captureScreenshotFrameNative');
    expect(source).toContain('await prepareNativeFrame(bounds, targetDisplay.scaleFactor || 1)');
    expect(source.indexOf('void captureScreenshotFrameNative')).toBeLessThan(
      source.indexOf('win.show();')
    );
  });

  it('clears the native desktop frame after the screenshot session closes', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/window.ts'), 'utf8');

    expect(source).toContain('clearScreenshotFrameNative');
    expect(source).toContain('clearScreenshotFrameNative()');
  });

  it('keeps Electron desktop capture only as an explicit fallback', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/capture.ts'), 'utf8');

    expect(source).toContain('captureScreenshotRegionNative');
    expect(source).toContain('desktopCapturer.getSources');
    expect(source).toContain('captureScreenshotRegion');
  });

  it('routes selected regions through Rust native capture before the Electron fallback', () => {
    const ipcSource = readFileSync(resolve(sourceRoot, 'main/screenshot/ipc.ts'), 'utf8');
    const captureSource = readFileSync(resolve(sourceRoot, 'main/screenshot/capture.ts'), 'utf8');

    expect(ipcSource).toContain('captureScreenshotRegionNative(region, displayId)');
    expect(ipcSource).toContain('cached native region cropped');
    expect(ipcSource).toContain('captureScreenshotRegionNative(region, displayId, true)');
    expect(ipcSource).toContain('native region capture failed; using Electron fallback');
    expect(captureSource).toContain('nativeCapture.captureScreenshotRegionNative');
  });

  it('defers approximate window enumeration until the user moves the selection pointer', () => {
    const source = readFileSync(resolve(sourceRoot, 'windows/screenshot/App.vue'), 'utf8');

    expect(source).toContain('let windowDetectionRequested = false');
    expect(source).toContain('if (!windowDetectionRequested)');
    expect(source).not.toContain('if (nextPayload) windowDetection.loadWindows()');
  });

  it('resets prior edit state when a reused screenshot window receives a new capture request', () => {
    const source = readFileSync(resolve(sourceRoot, 'windows/screenshot/App.vue'), 'utf8');

    expect(source).toContain('function resetCaptureState');
    expect(source).toContain('resetCaptureState(nextPayload)');
    expect(source).toContain("phase.value = 'select'");
  });
  it('starts displaying the overlay without waiting for the screen preload', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/window.ts'), 'utf8');

    expect(source).not.toContain('preloadScreenCaptures');
    expect(source).toContain('await win.loadURL(url)');
    expect(source).toContain('await ensureScreenshotWindow()');
    expect(source).toContain('win.show();');
    expect(source).not.toContain('await Promise.all([preloadScreens');
  });

  it('enters annotation after a valid selection and exposes resize handles while editing', () => {
    const source = readFileSync(resolve(sourceRoot, 'windows/screenshot/App.vue'), 'utf8');

    expect(source).toContain('void enterAnnotatePhase();');
    expect(source).toContain("phase.value !== 'select' && phase.value !== 'annotate'");
    expect(source).toContain("phase === 'select' || phase === 'annotate') && selection");
    expect(source).toContain('annotation.translateElements');
    const canvasSource = readFileSync(
      resolve(sourceRoot, 'windows/screenshot/components/AnnotationCanvas.vue'),
      'utf8'
    );
    expect(canvasSource).toContain('props.imageBase64, props.imageWidth, props.imageHeight');
    expect(canvasSource).toContain('loadBackgroundImage');
    expect(source).not.toContain('双击或按 Enter 确认选区');
  });

  it('formats selection dimensions to two decimal places and binds overlay colors to app theme tokens', () => {
    const source = readFileSync(resolve(sourceRoot, 'windows/screenshot/App.vue'), 'utf8');

    expect(source).toContain('formatScreenshotSize(selection!.width)');
    expect(source).toContain('formatScreenshotSize(selection!.height)');
    expect(source).toContain("@use '../main/assets/theme.scss'");
    expect(source).toContain('--primary-color');
  });
});
