import { app, BrowserWindow, ipcMain, shell } from 'electron';
import * as electronUpdater from 'electron-updater';
import type {
  ProgressInfo,
  UpdateDownloadedEvent,
  UpdateInfo as ElectronUpdateInfo,
} from 'electron-updater';
import type { UpdateInfo } from '@/contracts/updater';

const { autoUpdater } = electronUpdater;

const GITHUB_OWNER = 'Sakurapole';
const GITHUB_REPO = 'GuYanTools';
const RELEASE_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
const channel =
  process.arch === 'arm64' ? 'latest-arm64' : process.arch === 'x64' ? 'latest' : null;
const INITIAL_DELAY_MS = 10_000;

type SetupAutoUpdaterOptions = {
  getMainWindow: () => BrowserWindow | null;
  prepareForQuit: () => void;
};

let registered = false;
let state: UpdateInfo = createState({ status: 'idle' });

function createState(partial: Partial<UpdateInfo>): UpdateInfo {
  return {
    status: 'idle',
    supported: app.isPackaged && process.platform === 'win32' && channel !== null,
    platform: process.platform,
    currentVersion: app.getVersion(),
    latestVersion: null,
    releaseName: null,
    releaseNotes: null,
    releaseDate: null,
    manualUrl: RELEASE_PAGE_URL,
    progress: null,
    error: null,
    ...partial,
  };
}

function serializeReleaseNotes(releaseNotes: ElectronUpdateInfo['releaseNotes']): string | null {
  if (!releaseNotes) {
    return null;
  }

  if (typeof releaseNotes === 'string') {
    return releaseNotes;
  }

  return releaseNotes
    .map((item) => {
      const title = item.version ? `v${item.version}` : 'Release';
      return `${title}\n${item.note}`;
    })
    .join('\n\n');
}

function applyUpdateInfo(info: ElectronUpdateInfo | UpdateDownloadedEvent): Partial<UpdateInfo> {
  return {
    latestVersion: info.version ?? null,
    releaseName: info.releaseName ?? null,
    releaseNotes: serializeReleaseNotes(info.releaseNotes),
    releaseDate: info.releaseDate ?? null,
  };
}

function emitUpdate(getMainWindow: () => BrowserWindow | null) {
  const mainWindow = getMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send('updater:event', state);
}

function setState(getMainWindow: () => BrowserWindow | null, partial: Partial<UpdateInfo>) {
  state = createState({
    ...state,
    ...partial,
  });
  emitUpdate(getMainWindow);
}

function matchesInstaller(info: ElectronUpdateInfo): boolean {
  // NSIS falls back to the first EXE when a matching CPU is absent.
  // Accept only the single full installer produced by our release build.
  const expected = `GuYanTools-${info.version}-setup-${process.arch}.exe`;
  return (
    info.files?.length === 1 &&
    info.files[0].url === expected &&
    (!info.path || info.path === expected)
  );
}

function reportFailure(getMainWindow: () => BrowserWindow | null, error: unknown) {
  // The updater can emit "error" and reject the same operation.
  if (state.status === 'error' || state.status === 'manual') return;
  const missingChannel =
    error instanceof Error &&
    'code' in error &&
    error.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND';
  setState(getMainWindow, {
    status: missingChannel ? 'manual' : 'error',
    error: missingChannel ? null : error instanceof Error ? error.message : String(error),
    progress: null,
  });
}

async function checkForUpdates(getMainWindow: () => BrowserWindow | null) {
  if (!state.supported || ['checking', 'downloading', 'downloaded'].includes(state.status)) {
    return state;
  }

  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    reportFailure(getMainWindow, error);
  }
  return state;
}

async function downloadUpdate(getMainWindow: () => BrowserWindow | null) {
  if (!state.supported || state.status !== 'available') return state;
  setState(getMainWindow, { status: 'downloading', progress: null, error: null });
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    reportFailure(getMainWindow, error);
  }
  return state;
}

export function setupAutoUpdater({ getMainWindow, prepareForQuit }: SetupAutoUpdaterOptions) {
  if (registered) {
    return;
  }

  registered = true;
  state = createState({});
  if (!state.supported) state.status = 'unsupported';

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.disableWebInstaller = true;
  if (state.supported && channel) {
    autoUpdater.setFeedURL({
      provider: 'github',
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      private: false,
      channel,
    });
  }

  autoUpdater.on('checking-for-update', () => {
    state = createState({ status: 'checking' });
    emitUpdate(getMainWindow);
  });

  autoUpdater.on('update-available', (info) => {
    setState(getMainWindow, {
      status: matchesInstaller(info) ? 'available' : 'manual',
      error: null,
      progress: null,
      ...applyUpdateInfo(info),
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    setState(getMainWindow, {
      status: 'not-available',
      error: null,
      progress: null,
      ...applyUpdateInfo(info),
    });
  });

  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    if (state.status !== 'downloading') return;
    setState(getMainWindow, {
      status: 'downloading',
      progress: {
        percent: progress.percent,
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
      },
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    if (state.status !== 'downloading') return;
    setState(getMainWindow, {
      status:
        info.version === state.latestVersion && matchesInstaller(info) ? 'downloaded' : 'manual',
      progress: null,
      error: null,
      ...applyUpdateInfo(info),
    });
  });

  autoUpdater.on('error', (error) => reportFailure(getMainWindow, error));

  ipcMain.handle('updater:get-status', async () => state);
  ipcMain.handle('updater:check', async () => checkForUpdates(getMainWindow));
  ipcMain.handle('updater:download', async () => downloadUpdate(getMainWindow));
  ipcMain.handle('updater:install', async () => {
    if (state.status !== 'downloaded') {
      throw new Error('当前没有可安装的更新');
    }

    prepareForQuit();
    autoUpdater.quitAndInstall(false, true);
    return { ok: true };
  });
  ipcMain.handle('updater:open-release-page', async () => {
    await shell.openExternal(RELEASE_PAGE_URL);
  });

  if (!state.supported) {
    return;
  }

  setTimeout(() => {
    if (state.status === 'idle') void checkForUpdates(getMainWindow);
  }, INITIAL_DELAY_MS);
}
