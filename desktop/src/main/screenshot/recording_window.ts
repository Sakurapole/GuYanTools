import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { BaseWindow, BrowserWindow, desktopCapturer, screen, View } from 'electron';
import type { NativeScreenshotDisplay } from '@/contracts/native_screenshot';
import type { ScreenshotRect } from '@/contracts/screenshot';
import {
  SCREEN_RECORDING_CHANNELS as channels,
  type ScreenRecordingSetup,
} from '@/contracts/screen_recording';

export function recordingToolbarBounds(region: ScreenshotRect, work: Electron.Rectangle) {
  const width = Math.min(672, work.width);
  const height = width < 640 ? 110 : 68;
  const clamp = (v: number, min: number, max: number) =>
    Math.max(min, Math.min(Math.round(v), max));
  const x = clamp(region.x + (region.width - width) / 2, work.x, work.x + work.width - width);
  const bottom = work.y + work.height - height;
  const below = region.y + region.height + 8;
  const above = region.y - height - 8;
  const y = clamp(below <= bottom ? below : above >= work.y ? above : bottom - 8, work.y, bottom);
  return { x, y, width, height };
}

export function recordingPreviewBounds(
  pixels: ScreenshotRect,
  display: Pick<Electron.Display, 'workArea' | 'scaleFactor'>
): Electron.Rectangle {
  const { workArea: area, scaleFactor } = display;
  const header = 56;
  // Window bounds use DIPs. Fit the original pixels on the monitor holding
  // the toolbar, which may have moved since the region was selected.
  const scale = Math.min(
    1 / scaleFactor,
    area.width / pixels.width,
    Math.max(1, area.height - header) / pixels.height
  );
  const width = Math.min(area.width, Math.max(420, Math.ceil(pixels.width * scale)));
  const height = Math.min(area.height, Math.max(280, Math.ceil(pixels.height * scale) + header));
  return {
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    width,
    height,
  };
}

// The Windows compositor can fill the hole of an opaque setShape window with
// gray even when capture protection hides that window from the recorded video.
// Keep the entire surface transparent and paint only the four native edges.
function createRegionFrame(region: ScreenshotRect, display: Electron.Rectangle) {
  const edge = 2;
  const outset = edge + 1; // Leave room for rounding at fractional display scales.
  // Keep all four edges on this monitor, even for a full-display selection.
  // Only the decoration is inset. The encoder still uses the original crop.
  const x = Math.max(display.x, Math.floor(region.x) - outset);
  const y = Math.max(display.y, Math.floor(region.y) - outset);
  const right = Math.min(display.x + display.width, Math.ceil(region.x + region.width) + outset);
  const bottom = Math.min(display.y + display.height, Math.ceil(region.y + region.height) + outset);
  const width = right - x;
  const height = bottom - y;
  const frame = new BaseWindow({
    x,
    y,
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    thickFrame: false,
    roundedCorners: false,
    focusable: false,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
  });
  frame.contentView.setBackgroundColor('#00000000');
  for (const bounds of [
    { x: 0, y: 0, width, height: edge },
    { x: 0, y: height - edge, width, height: edge },
    { x: 0, y: 0, width: edge, height },
    { x: width - edge, y: 0, width: edge, height },
  ]) {
    const line = new View();
    line.setBackgroundColor('#66ccff');
    line.setBounds(bounds);
    frame.contentView.addChildView(line);
  }
  frame.setIgnoreMouseEvents(true);
  return frame;
}

export function createRecordingWindow(
  display: NativeScreenshotDisplay,
  region: ScreenshotRect,
  setup: ScreenRecordingSetup
) {
  const target = screen.getAllDisplays().find((d) => d.id === display.id);
  const bounds = display.logicalBounds;
  if (
    !target ||
    target.scaleFactor !== display.scaleFactor ||
    target.bounds.x !== bounds.x ||
    target.bounds.y !== bounds.y ||
    target.bounds.width !== bounds.width ||
    target.bounds.height !== bounds.height
  )
    throw new Error('SCREENSHOT_DISPLAY_UNAVAILABLE');
  const toolbarBounds = recordingToolbarBounds(region, target.workArea);
  const win = new BrowserWindow({
    ...toolbarBounds,
    title: '区域录屏',
    show: false,
    frame: false,
    skipTaskbar: true,
    minimizable: false,
    alwaysOnTop: true,
    resizable: false,
    maximizable: false,
    backgroundColor: setup.theme === 'dark' ? '#172632' : '#ffffff',
    webPreferences: {
      partition: 'screen-recording-' + randomUUID(),
      preload: path.join(__dirname, 'preload-recording.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const wc = win.webContents;
  const isolated = wc.session;
  let preview = false;
  let invalid = false;
  let frame: BaseWindow | undefined;
  const canCapture = () => !preview && !invalid && !!frame && !win.isDestroyed() && win.isVisible();
  const setCaptureProtection = (enabled: boolean) => {
    win.setContentProtection(enabled);
    frame?.setContentProtection(enabled);
  };
  const removeFrame = () => {
    if (frame && !frame.isDestroyed()) frame.destroy();
    frame = undefined;
  };
  const invalidate = (_: Electron.Event, changed: Electron.Display, metrics?: string[]) => {
    if (preview || invalid || changed.id !== display.id) return;
    if (metrics && !metrics.some((m) => ['bounds', 'scaleFactor', 'rotation'].includes(m))) return;
    invalid = true;
    removeFrame();
    wc.send(channels.displayChanged);
  };
  screen.on('display-removed', invalidate);
  screen.on('display-metrics-changed', invalidate);
  const show = () => {
    if (!frame || invalid || preview || win.isDestroyed())
      throw new Error('SCREEN_RECORDING_UNAVAILABLE');
    frame.showInactive();
    frame.setAlwaysOnTop(true, 'screen-saver');
    win.setBounds(toolbarBounds);
    win.show();
    // Apply the z-order after ShowWindow returns, above the click-through frame.
    win.setAlwaysOnTop(true, 'screen-saver');
    win.moveTop();
  };
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event) => event.preventDefault());
  wc.once('render-process-gone', () => {
    if (!win.isDestroyed()) win.destroy();
  });

  // This session is private to the toolbar. No picker, microphone permission or
  // display grant is installed on the main window or on a plugin session.
  isolated.setPermissionCheckHandler(
    (sender, permission, _origin, details) =>
      sender === wc &&
      (preview
        ? permission === 'fullscreen'
        : canCapture() &&
          (permission === 'display-capture' ||
            (permission === 'media' && details.mediaType === 'audio')))
  );
  isolated.setPermissionRequestHandler((sender, permission, respond, details) => {
    const audioOnly =
      'mediaTypes' in details &&
      details.mediaTypes?.length === 1 &&
      details.mediaTypes[0] === 'audio';
    respond(
      sender === wc &&
        details.isMainFrame &&
        (preview
          ? permission === 'fullscreen'
          : canCapture() &&
            (permission === 'display-capture' || (permission === 'media' && audioOnly)))
    );
  });
  isolated.setDisplayMediaRequestHandler((request, respond) => {
    if (
      !canCapture() ||
      request.frame !== wc.mainFrame ||
      !request.videoRequested ||
      !request.userGesture
    )
      return respond(null);
    // Windows also excludes protected windows from desktop previews. Wait for
    // Start, but enable protection before enumerating and granting the screen.
    setCaptureProtection(true);
    void desktopCapturer
      .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then(
        (sources) => {
          const source = sources.find((s) => s.display_id === String(display.id));
          if (!source || !canCapture() || request.frame !== wc.mainFrame) return respond(null);
          respond(
            request.audioRequested ? { video: source, audio: 'loopback' } : { video: source }
          );
        },
        () => respond(null)
      );
  });
  const download = (
    event: Electron.Event,
    item: Electron.DownloadItem,
    sender: Electron.WebContents
  ) => {
    if (!preview || !setup.canSave || sender !== wc || !item.getURL().startsWith('blob:')) {
      event.preventDefault();
      return;
    }
    item.setSaveDialogOptions({
      title: '保存录屏',
      filters: [{ name: 'WebM 视频', extensions: ['webm'] }],
    });
  };
  isolated.on('will-download', download);
  wc.ipc.handle(channels.preview, (event) => {
    if (event.senderFrame !== wc.mainFrame || preview) return;
    preview = true;
    removeFrame();
    win.setContentProtection(false);
    win.setAlwaysOnTop(false);
    win.setSkipTaskbar(false);
    win.setMinimizable(true);
    win.setResizable(true);
    win.setMaximizable(true);
    const previewBounds = recordingPreviewBounds(
      setup.region,
      screen.getDisplayMatching(win.getBounds())
    );
    win.setMinimumSize(Math.min(420, previewBounds.width), Math.min(280, previewBounds.height));
    win.setBounds(previewBounds);
    win.setTitle('录屏回放');
    win.show();
    win.focus();
  });

  const ready = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('SCREEN_RECORDING_LOAD_TIMEOUT')), 10000);
    wc.ipc.handle(channels.setup, (event) => {
      if (event.senderFrame !== wc.mainFrame || invalid || preview)
        throw new Error('SCREEN_RECORDING_UNAVAILABLE');
      // Prepare both surfaces while the screenshot editor still covers the desktop.
      frame ??= createRegionFrame(region, bounds);
      return setup;
    });
    wc.ipc.on(channels.toolbarReady, (event) => {
      if (event.senderFrame !== wc.mainFrame || preview) return;
      // A failed media request returns to idle and must expose the error and retry UI.
      if (win.isVisible()) {
        setCaptureProtection(false);
        return;
      }
      if (!frame && !invalid) return;
      clearTimeout(timeout);
      if (invalid) reject(new Error('SCREEN_RECORDING_UNAVAILABLE'));
      else resolve();
    });
    win.once('closed', () => {
      clearTimeout(timeout);
      removeFrame();
      screen.off('display-removed', invalidate);
      screen.off('display-metrics-changed', invalidate);
      isolated.off('will-download', download);
      isolated.setDisplayMediaRequestHandler(null);
      isolated.setPermissionCheckHandler(null);
      isolated.setPermissionRequestHandler(null);
      reject(new Error('SCREEN_RECORDING_CLOSED'));
    });
    const load = MAIN_WINDOW_VITE_DEV_SERVER_URL
      ? win.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL + '/screen_recording.html')
      : win.loadFile(
          path.join(__dirname, '../renderer', MAIN_WINDOW_VITE_NAME, 'screen_recording.html')
        );
    void load.catch(reject);
  });
  return { window: win, ready, show };
}
