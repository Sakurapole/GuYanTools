import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = resolve(process.cwd(), 'src');

describe('screenshot interaction behavior', () => {
  it('prewarms and reuses the loaded capture window instead of loading it on every capture', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/window.ts'), 'utf8');

    expect(source).toContain('prepareScreenshotWindow');
    expect(source).toContain('screenshotWindow && !screenshotWindow.isDestroyed()');
    expect(source).toContain('screenshotWindow.hide()');
    expect(source).not.toContain('win.close()');
    expect(source).toContain('win.webContents.send(\'screenshot:capture-options\', currentCaptureOptions)');
  });

  it('discards an in-flight screen preload after the capture window is closed', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/capture.ts'), 'utf8');

    expect(source).toContain('let preloadGeneration = 0');
    expect(source).toContain('if (generation !== preloadGeneration) return');
    expect(source).toContain('preloadGeneration += 1');
  });

  it('resets prior edit state when a reused screenshot window receives a new capture request', () => {
    const source = readFileSync(resolve(sourceRoot, 'windows/screenshot/App.vue'), 'utf8');

    expect(source).toContain('function resetCaptureState');
    expect(source).toContain('resetCaptureState(nextPayload)');
    expect(source).toContain("phase.value = 'select'");
  });
  it('starts displaying the overlay without waiting for the screen preload', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/window.ts'), 'utf8');

    expect(source).toContain('void preloadScreenCaptures(targetDisplay.id).catch');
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
