import { app, BrowserWindow, clipboard, dialog, ipcMain } from 'electron';
import path from 'path';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { terminalHost } from './host';
import { sshHost } from '../ssh/host';
import {
  persistWindowBounds,
  resolvePersistedWindowBounds,
} from '../windows/persisted_window_bounds';
import type {
  CreateTerminalSessionPayload,
  DetachedTerminalSessionKind,
  ResizeTerminalSessionPayload,
} from '@/contracts/terminal';

const TERMINAL_PROFILE_ASSET_HOST = 'terminal-profile-assets';
const TERMINAL_PROFILE_ASSET_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
};

async function selectAndSaveTerminalProfileImage() {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const source = result.filePaths[0];
  const bytes = await fs.readFile(source);
  if (!bytes.length || bytes.length > 32 * 1024 * 1024) throw new Error('终端背景图片不能超过 32 MB');
  const sourceExtension = path.extname(source).toLowerCase();
  const mimeType = ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' } as Record<string, string>)[sourceExtension];
  if (!mimeType) throw new Error('不支持的终端背景图片格式');
  const extension = TERMINAL_PROFILE_ASSET_EXTENSIONS[mimeType];
  const validSignature = mimeType === 'image/png'
    ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    : mimeType === 'image/jpeg'
      ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : mimeType === 'image/gif'
        ? bytes.subarray(0, 3).toString('ascii') === 'GIF'
        : bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!validSignature) throw new Error('文件内容与图片格式不匹配');  const hash = createHash('sha256').update(bytes).digest('hex');
  const fileName = `${hash}${extension}`;
  const root = path.join(app.getPath('userData'), TERMINAL_PROFILE_ASSET_HOST);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, fileName), bytes, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
  return { url: `app://${TERMINAL_PROFILE_ASSET_HOST}/${encodeURIComponent(fileName)}`, fileName, mimeType, sizeBytes: bytes.length };
}
let registered = false;
const DETACHED_TERMINAL_BOUNDS_STATE_FILE = 'detached_terminal_window_bounds.json';
const DETACHED_TERMINAL_DEFAULT_WIDTH = 1080;
const DETACHED_TERMINAL_DEFAULT_HEIGHT = 720;
const DETACHED_TERMINAL_MIN_WIDTH = 720;
const DETACHED_TERMINAL_MIN_HEIGHT = 480;
const detachedWindowCloseModes = new Map<number, 'close-session' | 'return-to-main'>();

function buildPopupTarget(sessionId: string, kind: DetachedTerminalSessionKind) {
  return `popup:${kind}:${sessionId}:${Date.now()}`;
}

async function openDetachedTerminalWindow(
  sourceWindow: BrowserWindow,
  sessionId: string,
  kind: DetachedTerminalSessionKind = 'local',
  requestedLabel = ''
) {
  const target = buildPopupTarget(sessionId, kind);
  let label = requestedLabel || 'Terminal';

  if (kind === 'local') {
    terminalHost.attachSession(sessionId, target);
    const sessions = terminalHost.listSessions();
    const session = sessions.find((s) => s.sessionId === sessionId);
    label = session?.profileLabel ?? label;
  } else {
    sshHost.attachSession(sessionId, target);
    const sessions = sshHost.listSessions();
    const session = sessions.find((s) => s.sessionId === sessionId);
    label = session?.profileLabel ?? label;
  }

  const preloadPath = path.join(__dirname, 'preload.js');
  const parentBounds = sourceWindow.getBounds();
  const bounds = resolvePersistedWindowBounds({
    stateFileName: DETACHED_TERMINAL_BOUNDS_STATE_FILE,
    key: kind,
    width: DETACHED_TERMINAL_DEFAULT_WIDTH,
    height: DETACHED_TERMINAL_DEFAULT_HEIGHT,
    minWidth: DETACHED_TERMINAL_MIN_WIDTH,
    minHeight: DETACHED_TERMINAL_MIN_HEIGHT,
    parentBounds,
  });
  const win = new BrowserWindow({
    ...bounds,
    minWidth: DETACHED_TERMINAL_MIN_WIDTH,
    minHeight: DETACHED_TERMINAL_MIN_HEIGHT,
    frame: false,
    backgroundColor: '#101821',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  persistWindowBounds(win, {
    stateFileName: DETACHED_TERMINAL_BOUNDS_STATE_FILE,
    key: kind,
    minWidth: DETACHED_TERMINAL_MIN_WIDTH,
    minHeight: DETACHED_TERMINAL_MIN_HEIGHT,
  });
  detachedWindowCloseModes.set(win.id, 'close-session');

  win.on('closed', () => {
    const closeMode = detachedWindowCloseModes.get(win.id) ?? 'close-session';
    detachedWindowCloseModes.delete(win.id);
    if (closeMode === 'return-to-main') {
      return;
    }

    if (kind === 'local') {
      try {
        terminalHost.killSession(sessionId);
      } catch (error) {
        console.error('[terminal] Failed to close detached terminal session:', error);
      }
    } else {
      try {
        sshHost.disconnect(sessionId);
      } catch (error) {
        console.error('[terminal] Failed to close detached SSH session:', error);
      }
    }
  });

  /**
   * Load the dedicated terminal HTML entry with session identity and metadata.
   * The detached window has its own independent Vue app / Pinia store
   * that is completely isolated from the main window.
   */
  const queryParams = new URLSearchParams({ sessionId, target, label, kind });
  const query = `?${queryParams.toString()}`;
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    const terminalUrl = `${MAIN_WINDOW_VITE_DEV_SERVER_URL}/index_terminal.html${query}`;
    console.log('[terminal] Opening detached window at:', terminalUrl);
    await win.loadURL(terminalUrl);
  } else {
    const terminalHtmlPath = path.join(
      __dirname,
      `../renderer/${MAIN_WINDOW_VITE_NAME}/index_terminal.html`
    );
    console.log('[terminal] Opening detached window from file:', terminalHtmlPath);
    await win.loadFile(terminalHtmlPath, { query: { sessionId, target, label, kind } });
  }
}

export function registerTerminalIpcHandlers() {
  if (registered) return;

  ipcMain.handle('terminal:select-profile-image', async () => selectAndSaveTerminalProfileImage());

  ipcMain.handle('terminal:list-profiles', async () => {
    return terminalHost.listProfiles();
  });

  ipcMain.handle('terminal:list-sessions', async () => {
    return terminalHost.listSessions();
  });

  ipcMain.handle(
    'terminal:create-session',
    async (_event, payload: CreateTerminalSessionPayload) => {
      return terminalHost.createSession(payload);
    }
  );

  ipcMain.handle('terminal:get-buffer', async (_event, sessionId: string) => {
    return terminalHost.getBuffer(sessionId);
  });

  ipcMain.handle('terminal:clear-buffer', async (_event, sessionId: string) => {
    terminalHost.clearBuffer(sessionId);
  });

  ipcMain.handle('terminal:write', async (_event, sessionId: string, data: string) => {
    terminalHost.write(sessionId, data);
  });

  ipcMain.handle(
    'terminal:resize-session',
    async (_event, payload: ResizeTerminalSessionPayload) => {
      terminalHost.resizeSession(payload);
    }
  );

  ipcMain.handle('terminal:kill-session', async (_event, sessionId: string) => {
    terminalHost.killSession(sessionId);
  });

  ipcMain.handle('terminal:attach-session', async (_event, sessionId: string, target: string) => {
    terminalHost.attachSession(sessionId, target);
  });

  ipcMain.handle('terminal:attach-main', async (_event, sessionId: string) => {
    terminalHost.attachToMain(sessionId);
  });

  ipcMain.handle(
    'terminal:detach-to-window',
    async (event, sessionId: string, kind: DetachedTerminalSessionKind = 'local', label = '') => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender);
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        throw new Error('无法获取当前窗口');
      }
      const sessionKind = kind === 'ssh' ? 'ssh' : 'local';
      await openDetachedTerminalWindow(sourceWindow, sessionId, sessionKind, label);
    }
  );

  ipcMain.handle(
    'terminal:return-detached-to-main',
    async (
      event,
      sessionId: string,
      target: string,
      kind: DetachedTerminalSessionKind = 'local'
    ) => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender);
      const sessionKind = kind === 'ssh' ? 'ssh' : 'local';
      if (sessionKind === 'ssh') {
        sshHost.closeDetachedView(sessionId, target);
      } else {
        terminalHost.closeDetachedView(sessionId, target);
      }

      if (sourceWindow && !sourceWindow.isDestroyed()) {
        detachedWindowCloseModes.set(sourceWindow.id, 'return-to-main');
        sourceWindow.close();
      }
    }
  );

  ipcMain.handle('terminal:clipboard-read', async () => {
    return clipboard.readText();
  });

  ipcMain.handle('terminal:clipboard-write', async (_event, text: string) => {
    await clipboard.writeText(text ?? '');
  });

  registered = true;
}
