import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = resolve(process.cwd(), 'src');

describe('native screenshot interaction behavior', () => {
  it('routes renderer capture directly to the host-owned native runtime', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/ipc.ts'), 'utf8');
    expect(source).toContain("ipcMain.handle('screenshot:start-capture'");
    expect(source).toContain('return pluginHost.startNativeScreenshot({ ...request, traceId });');
    expect(source).not.toContain('showScreenshotWindow');
  });

  it('exposes a host-mediated cancel command for the main window', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/ipc.ts'), 'utf8');
    expect(source).toContain("ipcMain.handle('screenshot:cancel-capture'");
    expect(source).toContain("pluginHost.stopNativeScreenshot('renderer-cancelled')");
  });

  it('captures and persists a full-screen background before native selection starts', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/native_host.ts'), 'utf8');
    expect(source).toContain('captureScreenshotFrameNative');
    expect(source).toContain('captureScreenshotRegionRawNative(');
    expect(source).toContain('background.bgra');
    expect(source).toContain('writeScreenshotFrameNative');
    expect(source).toContain('background: session.background');
  });

  it('clears the native frame cache when a session is disposed', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/screenshot/native_host.ts'), 'utf8');
    expect(source).toContain('clearScreenshotFrameNative();');
  });

  it('broadcasts native session state and final results to renderer windows', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/plugin-host/index.ts'), 'utf8');
    expect(source).toContain('broadcastScreenshotState({ sessionId: bootstrap.sessionId, state: \'selecting\' });');
    expect(source).toContain('broadcastScreenshotResult(result);');
    expect(source).toContain("state: 'completed'");
  });

  it('prewarms the native runtime after the plugin host initializes', () => {
    const source = readFileSync(resolve(sourceRoot, 'main/index.ts'), 'utf8');
    const hostSource = readFileSync(resolve(sourceRoot, 'main/plugin-host/index.ts'), 'utf8');
    expect(source).toContain('pluginHost.prewarmNativeScreenshot()');
    expect(hostSource).toContain('async prewarmNativeScreenshot()');
    expect(hostSource).toContain('this.nativeScreenshotPrewarmed = true');
  });

  it('keeps the editor image local and materializes the raw asset asynchronously', () => {
    const source = readFileSync(
      resolve(process.cwd(), '../native_apps/apps/screenshot-native/src/main.rs'),
      'utf8'
    );
    expect(source).toContain('crop_decoded_image');
    expect(source).toContain('T8-local-editor-ready');
    expect(source).not.toContain('UiCommand::Preview');
  });

  it('submits a valid selection immediately instead of waiting for a confirm button', () => {
    const source = readFileSync(
      resolve(process.cwd(), '../native_apps/apps/screenshot-native/src/main.rs'),
      'utf8'
    );
    expect(source).toContain('正在准备编辑区域');
    expect(source).toContain('submit_capture(&bootstrap, rect.to_contract(), &command_tx)');
  });
});
