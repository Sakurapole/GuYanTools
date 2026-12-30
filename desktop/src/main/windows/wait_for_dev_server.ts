import type { BrowserWindow, WebContents } from 'electron';
import { setImmediate as nextTurn } from 'node:timers/promises';

const DEV_SERVER_TIMEOUT_MS = 20_000;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitForDevServer(
  url: string,
  timeoutMs = DEV_SERVER_TIMEOUT_MS
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;

  while (Date.now() < deadline) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1000);

    try {
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (response.ok || response.status < 500) {
        return;
      }
      lastError = new Error(`Unexpected status: ${response.status}`);
    } catch (error) {
      clearTimeout(timeout);
      lastError = error;
    }

    await delay(250);
  }

  throw new Error(`Timed out waiting for dev server: ${url}. Last error: ${String(lastError)}`);
}

/** Vite can reload a page before Electron resolves its initial loadURL promise. */
export async function loadDevServerPage(win: BrowserWindow, url: string): Promise<void> {
  await waitForDevServer(url);
  const contents = win.webContents;
  try {
    await win.loadURL(url);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ERR_ABORTED') throw error;

    const samePage = () => !contents.isDestroyed() && contents.getURL().split('#')[0] === url;
    if (
      samePage() &&
      contents.isLoadingMainFrame() &&
      (await waitForReload(contents)) &&
      samePage()
    ) {
      return;
    }

    // Electron can reject inside DidStartNavigation. Closing the window on that stack
    // would destroy Chromium's active navigation request before its callback returns.
    await nextTurn();
    throw error;
  }
}

function waitForReload(contents: WebContents): Promise<boolean> {
  return new Promise((resolve) => {
    const loaded = () => finish(true);
    const stopped = () => finish(false);
    const failed = (
      _event: Electron.Event,
      code: number,
      _message: string,
      _url: string,
      main: boolean
    ) => {
      // The superseded load still emits did-fail-load for ERR_ABORTED.
      if (main && code !== -3) stopped();
    };
    const timeout = setTimeout(stopped, DEV_SERVER_TIMEOUT_MS);
    function finish(success: boolean) {
      clearTimeout(timeout);
      contents.off('did-finish-load', loaded);
      contents.off('did-stop-loading', stopped);
      contents.off('did-fail-load', failed);
      contents.off('destroyed', stopped);
      resolve(success);
    }
    contents.once('did-finish-load', loaded);
    contents.once('did-stop-loading', stopped);
    contents.on('did-fail-load', failed);
    contents.once('destroyed', stopped);
  });
}
