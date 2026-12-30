import { ref } from 'vue';

export const DEFAULT_CARD_ARTWORK_SIZE = 420;

const MAX_LOADED_URLS = 600;
const MAX_FAILED_URLS = 200;
const PRELOAD_TIMEOUT_MS = 8000;

const loadedArtworkUrls = new Set<string>();
const failedArtworkUrls = new Set<string>();
const inFlight = new Map<string, Promise<void>>();

export const artworkCacheVersion = ref(0);

function touchLru(set: Set<string>, key: string, max: number) {
  if (!key) return;
  if (set.has(key)) {
    set.delete(key);
  } else if (set.size >= max) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(key);
}

export function optimizeArtworkUrl(
  raw: string | undefined,
  size = DEFAULT_CARD_ARTWORK_SIZE
): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname.endsWith('.music.126.net') &&
      !url.searchParams.has('param')
    ) {
      url.searchParams.set('param', `${size}y${size}`);
      return url.toString();
    }
  } catch {
    return raw;
  }
  return raw;
}

export function rememberLoadedArtwork(src: string) {
  if (!src) return;
  const wasLoaded = loadedArtworkUrls.has(src);
  const wasFailed = failedArtworkUrls.delete(src);
  touchLru(loadedArtworkUrls, src, MAX_LOADED_URLS);
  if (!wasLoaded || wasFailed) {
    artworkCacheVersion.value += 1;
  }
}

export function markFailedArtwork(src: string) {
  if (!src) return;
  const wasFailed = failedArtworkUrls.has(src);
  touchLru(failedArtworkUrls, src, MAX_FAILED_URLS);
  if (!wasFailed) {
    artworkCacheVersion.value += 1;
  }
}

export function isArtworkFailed(
  raw: string | undefined,
  size = DEFAULT_CARD_ARTWORK_SIZE
): boolean {
  if (!raw) return false;
  const src = optimizeArtworkUrl(raw, size);
  return Boolean(src && failedArtworkUrls.has(src));
}

export function isArtworkReady(raw: string | undefined, size = DEFAULT_CARD_ARTWORK_SIZE): boolean {
  if (!raw) return true;
  const src = optimizeArtworkUrl(raw, size);
  return !src || loadedArtworkUrls.has(src) || failedArtworkUrls.has(src);
}

export function preloadArtwork(
  raw: string | undefined,
  size = DEFAULT_CARD_ARTWORK_SIZE
): Promise<void> {
  if (!raw) return Promise.resolve();
  const src = optimizeArtworkUrl(raw, size);
  if (!src || loadedArtworkUrls.has(src) || failedArtworkUrls.has(src)) {
    return Promise.resolve();
  }
  const existing = inFlight.get(src);
  if (existing) return existing;

  if (typeof Image === 'undefined') {
    rememberLoadedArtwork(src);
    return Promise.resolve();
  }

  const promise = new Promise<void>((resolve) => {
    const img = new Image();
    let settled = false;

    const timer = setTimeout(() => finish(false), PRELOAD_TIMEOUT_MS);

    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      inFlight.delete(src);
      if (ok) rememberLoadedArtwork(src);
      else markFailedArtwork(src);
      resolve();
    };

    const handleLoad = (): void => {
      if (settled) return;
      if (typeof img.decode === 'function') {
        img.decode().then(
          (): void => finish(true),
          (): void => finish(true)
        );
        return;
      }
      finish(true);
    };

    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = handleLoad;
    img.onerror = () => finish(false);
    img.src = src;

    if (img.complete && img.naturalWidth > 0) {
      handleLoad();
    }
  });

  inFlight.set(src, promise);
  return promise;
}

export function resetArtworkPreloadCache() {
  loadedArtworkUrls.clear();
  failedArtworkUrls.clear();
  inFlight.clear();
  artworkCacheVersion.value = 0;
}
