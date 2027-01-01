import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { BrowserWindow, dialog, screen } from 'electron';
import type { ScreenshotRect } from '@/contracts/screenshot';
import {
  SCREEN_RECORDING_CHANNELS as channels,
  type ScreenRecordingSetup,
} from '@/contracts/screen_recording';
import type { RecordingFile } from './recording_files';

export function recordingPreviewBounds(
  pixels: Pick<ScreenshotRect, 'width' | 'height'>,
  display: Pick<Electron.Display, 'workArea' | 'scaleFactor'>
): Electron.Rectangle {
  const { workArea: area, scaleFactor } = display;
  const header = 56;
  // Window bounds use DIPs. Fit the original pixels on the monitor holding
  // the preview. A recording may have been recovered on a different monitor.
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

export interface PlaybackOptions extends Omit<ScreenRecordingSetup, 'mediaUrl' | 'canSave'> {
  displayId: number;
  canSave(): boolean;
}

/** This renderer exists only after capture, encoding and finalization. */
export function createRecordingWindow(file: RecordingFile, options: PlaybackOptions) {
  const { displayId, canSave, ...metadata } = options;
  const display =
    screen.getAllDisplays().find((d) => d.id === displayId) ??
    screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const bounds = recordingPreviewBounds(metadata, display);
  const win = new BrowserWindow({
    ...bounds,
    minWidth: Math.min(bounds.width, 420),
    minHeight: Math.min(bounds.height, 280),
    title: '录屏回放',
    show: false,
    frame: false,
    backgroundColor: options.theme === 'dark' ? '#172632' : '#ffffff',
    webPreferences: {
      partition: 'recording-preview-' + randomUUID(),
      preload: path.join(__dirname, 'preload-recording.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  const wc = win.webContents;
  const isolated = wc.session;
  const mediaUrl = 'https://recording.invalid/' + randomUUID() + '.mp4';
  let shown = false;
  let abnormal = false;
  let saving = false;
  const cleanup = () => {
    if (!win.isDestroyed()) win.destroy();
  };
  const preserve = () => {
    abnormal = true;
    cleanup();
  };
  const preventDownload = (event: Electron.Event) => event.preventDefault();

  win.once('closed', () => {
    isolated.protocol.unhandle('https');
    isolated.off('will-download', preventDownload);
    isolated.setPermissionCheckHandler(null);
    isolated.setPermissionRequestHandler(null);
    void file.close(shown && !abnormal).catch(() => console.warn('[recording] cleanup deferred'));
  });
  try {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (event) => event.preventDefault());
    wc.once('render-process-gone', preserve);
    isolated.setPermissionCheckHandler(
      (sender, permission) => sender === wc && permission === 'fullscreen'
    );
    isolated.setPermissionRequestHandler((sender, permission, reply, details) =>
      reply(sender === wc && details.isMainFrame && permission === 'fullscreen')
    );
    isolated.on('will-download', preventDownload);
    isolated.protocol.handle('https', (request) =>
      request.url === mediaUrl && !win.isDestroyed()
        ? file.response(request)
        : new Response(null, { status: 403 })
    );
    wc.ipc.handle(channels.setup, (event): ScreenRecordingSetup => {
      if (event.senderFrame !== wc.mainFrame) throw new Error('RECORDING_PREVIEW_UNAVAILABLE');
      return { ...metadata, mediaUrl, canSave: canSave() };
    });
    wc.ipc.handle(channels.save, async (event) => {
      if (event.senderFrame !== wc.mainFrame || saving || !canSave())
        throw new Error('RECORDING_SAVE_UNAVAILABLE');
      saving = true;
      try {
        const result = await dialog.showSaveDialog(win, {
          title: '保存录屏',
          defaultPath: '录屏-' + Date.now() + '.mp4',
          filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
        });
        if (result.canceled || !result.filePath || win.isDestroyed()) return 'cancelled';
        if (!canSave()) throw new Error('RECORDING_SAVE_UNAVAILABLE');
        await file.save(result.filePath);
        return 'saved';
      } finally {
        saving = false;
      }
    });
    const load = MAIN_WINDOW_VITE_DEV_SERVER_URL
      ? win.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL + '/screen_recording.html')
      : win.loadFile(
          path.join(__dirname, '../renderer', MAIN_WINDOW_VITE_NAME, 'screen_recording.html')
        );
    const ready = load
      .then(() => {
        if (win.isDestroyed()) throw new Error('RECORDING_PREVIEW_CLOSED');
        win.show();
        shown = true;
        win.focus();
      })
      .catch((e) => {
        cleanup();
        throw e;
      });
    return { window: win, ready, preserve };
  } catch (error) {
    cleanup();
    throw error;
  }
}
