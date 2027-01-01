import { reactive } from 'vue';

// Electron captures the composited window without walking the renderer DOM.
const snapshots = reactive<Record<string, string>>({});
const capturedAt = new Map<string, number>();
let inFlight: { key: string; promise: Promise<boolean> } | undefined;
let scheduledSnapshotTimer: number | undefined;
let scheduledSnapshot: object | undefined;
let interactionUntil = 0;
let interactionListenersInstalled = false;
let appearanceRevision = 0;

const SNAPSHOT_TTL_MS = 30_000;
const MAX_SNAPSHOT_ENTRIES = 8;
const RETRY_DELAY_MS = 1000;
const MAX_CAPTURE_ATTEMPTS = 3;
const FOREGROUND_WAIT_MS = 180;

type IsCurrentPage = () => boolean;

function snapshotKey(route: string): string {
  const [path, query] = route.split('#')[0].split('?');
  const webviewUrl = path === '/webview' && new URLSearchParams(query).get('url');
  return webviewUrl ? `/webview?url=${encodeURIComponent(webviewUrl)}` : path;
}

function isThemeTransitioning() {
  return document.documentElement.classList.contains('theme-transitioning');
}

function isRenderBusy() {
  const root = document.documentElement;
  return isThemeTransitioning() || root.classList.contains('app-rendering-busy');
}

function isSwitcherMounted() {
  return document.querySelector('[data-tab-snapshot-overlay]') !== null;
}

function installInteractionPause() {
  if (interactionListenersInstalled) return;
  interactionListenersInstalled = true;
  const pause = () => {
    interactionUntil = Date.now() + 800;
  };
  window.addEventListener('pointerdown', pause, { passive: true });
  window.addEventListener('keydown', pause, { passive: true });
  window.addEventListener('wheel', pause, { passive: true });
}

function requestIdleTask(callback: (hasTime: boolean) => void) {
  if (window.requestIdleCallback) {
    window.requestIdleCallback(
      (deadline) => callback(deadline.didTimeout || deadline.timeRemaining() >= 8),
      { timeout: 3000 }
    );
  } else {
    window.setTimeout(() => callback(true), 1);
  }
}

function pruneSnapshots() {
  const keys = Object.keys(snapshots);
  if (keys.length <= MAX_SNAPSHOT_ENTRIES) return;

  const sorted = keys.sort((a, b) => (capturedAt.get(a) ?? 0) - (capturedAt.get(b) ?? 0));
  for (const key of sorted.slice(0, keys.length - MAX_SNAPSHOT_ENTRIES)) {
    delete snapshots[key];
    capturedAt.delete(key);
  }
}

function capturePageSnapshot(key: string, isCurrent: IsCurrentPage): Promise<boolean> | undefined {
  if (!isCurrent() || isSwitcherMounted() || isThemeTransitioning() || !window.tabPreviewApi) {
    return;
  }
  if (inFlight) return inFlight.key === key ? inFlight.promise : undefined;

  const revision = appearanceRevision;
  const surface = document.documentElement.classList;
  const theme = surface.contains('dark') ? 'dark' : 'light';
  const acrylicTheme =
    surface.contains('surface-acrylic') || surface.contains('surface-liquid-glass') ? theme : undefined;
  const promise = window.tabPreviewApi
    .captureWindow(acrylicTheme)
    .then((dataUrl) => {
      if (!dataUrl || revision !== appearanceRevision || !isCurrent() || isSwitcherMounted()) {
        return false;
      }
      snapshots[key] = dataUrl;
      capturedAt.set(key, Date.now());
      pruneSnapshots();
      return true;
    })
    .catch((error: unknown) => {
      console.warn('[useTabSnapshot] 截图失败:', error);
      return false;
    })
    .finally(() => {
      inFlight = undefined;
    });
  inFlight = { key, promise };
  return promise;
}

/** 在遮罩显示或路由离开前补齐缺失的预览，并限制交互等待时间。 */
export async function captureMissingPageSnapshot(route: string, isCurrent: IsCurrentPage) {
  const key = snapshotKey(route);
  if (!key || key === '/' || snapshots[key]) return;

  const capture = capturePageSnapshot(key, isCurrent);
  if (!capture) return;
  let timeout: number | undefined;
  try {
    await Promise.race([
      capture,
      new Promise<void>((resolve) => {
        timeout = window.setTimeout(resolve, FOREGROUND_WAIT_MS);
      }),
    ]);
  } finally {
    window.clearTimeout(timeout);
  }
}

export function cancelScheduledPageSnapshot() {
  window.clearTimeout(scheduledSnapshotTimer);
  scheduledSnapshot = undefined;
}

export function invalidatePageSnapshots(route?: string) {
  if (route !== undefined) {
    const key = snapshotKey(route);
    if (inFlight?.key === key) appearanceRevision += 1;
    delete snapshots[key];
    capturedAt.delete(key);
    return;
  }
  appearanceRevision += 1;
  for (const key of Object.keys(snapshots)) delete snapshots[key];
  capturedAt.clear();
}

export function schedulePageSnapshot(route: string, delay: number, isCurrent: IsCurrentPage) {
  cancelScheduledPageSnapshot();
  const key = snapshotKey(route);
  if (!key || key === '/' || !window.tabPreviewApi) return;
  installInteractionPause();

  const request = {};
  scheduledSnapshot = request;
  let failedAttempts = 0;
  const isPending = () => scheduledSnapshot === request && isCurrent();

  function queue(wait: number) {
    scheduledSnapshotTimer = window.setTimeout(() => requestIdleTask(run), wait);
  }

  function run(hasTime: boolean) {
    if (!isPending()) return;
    const lastCapture = capturedAt.get(key);
    if (lastCapture !== undefined && Date.now() - lastCapture < SNAPSHOT_TTL_MS) return;
    if (!hasTime || isRenderBusy() || interactionUntil > Date.now()) {
      queue(RETRY_DELAY_MS);
      return;
    }
    const capture = capturePageSnapshot(key, isPending);
    if (!capture) {
      queue(RETRY_DELAY_MS);
      return;
    }
    void capture.then((success) => {
      if (!success && isPending() && ++failedAttempts < MAX_CAPTURE_ATTEMPTS) {
        queue(RETRY_DELAY_MS);
      }
    });
  }

  queue(delay);
}

export function getSnapshot(route: string): string | null {
  return snapshots[snapshotKey(route)] ?? null;
}

export function getSnapshotsForOverlay(): Record<string, string> {
  return { ...snapshots };
}
