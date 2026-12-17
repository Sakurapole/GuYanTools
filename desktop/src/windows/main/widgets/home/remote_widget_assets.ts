import { isRemoteAsset, type RemoteHostApi } from '@guyantools/plugin-sdk';

interface Asset {
  images: Set<HTMLImageElement>;
  url?: string;
  release?: () => void;
}

// Share decoded images only after each session has independently obtained the bytes.
const urls = new Map<string, { url: string; references: number; bytes: number }>();
// Charge a content-addressed Blob once, not once per referencing widget or cache copy.
const maxSharedBytes = 64 * 1024 * 1024;
let sharedBytes = 0;
export function remoteWidgetAssetMetrics() {
  return { bytes: sharedBytes, entries: urls.size };
}

export function remoteWidgetAssets(api: RemoteHostApi, sessionId: string) {
  const assets = new Map<string, Asset>();
  const sources = new Map<HTMLImageElement, string>();

  async function load(src: string, asset: Asset) {
    const { bytes, mime } = await api.readRemoteWidgetAsset(sessionId, src);
    if (
      !asset.images.size ||
      bytes.byteLength > 4 * 1024 * 1024 ||
      !/^image\/(png|jpeg|webp)$/.test(mime)
    )
      return;
    const data = new Uint8Array(bytes);
    const blob = new Blob([data], { type: mime });
    const digest = globalThis.crypto?.subtle && (await crypto.subtle.digest('SHA-256', data));
    const key = digest ? `${mime}:${new Uint8Array(digest).join('.')}` : `${sessionId}:${src}`;
    if (!asset.images.size) return;
    if (!urls.has(key) && typeof createImageBitmap !== 'undefined') {
      const image = await createImageBitmap(blob);
      const oversized =
        image.width > 4096 || image.height > 4096 || image.width * image.height > 4096 * 1024;
      image.close();
      if (oversized || !asset.images.size) return;
    }
    let entry = urls.get(key);
    if (!entry) {
      if (sharedBytes + blob.size > maxSharedBytes) return;
      entry = { url: URL.createObjectURL(blob), references: 0, bytes: blob.size };
      urls.set(key, entry);
      sharedBytes += blob.size;
    }
    entry.references++;
    asset.url = entry.url;
    asset.release = () => {
      if (--entry.references === 0) {
        URL.revokeObjectURL(entry.url);
        urls.delete(key);
        sharedBytes -= entry.bytes;
      }
    };
    for (const image of asset.images) image.src = entry.url;
  }

  function set(image: HTMLImageElement, src?: string) {
    const old = sources.get(image);
    if (old === src) return;
    if (old) {
      const asset = assets.get(old)!;
      image.removeAttribute('src');
      sources.delete(image);
      asset.images.delete(image);
      if (!asset.images.size) {
        asset.release?.();
        assets.delete(old);
      }
    }
    if (!isRemoteAsset(src) || !src.startsWith('asset:dist/')) return;
    let asset = assets.get(src);
    if (!asset) {
      if (assets.size >= 32) return;
      asset = { images: new Set() };
      assets.set(src, asset);
      // A missing or denied image falls back to alt text, never to a raw URL.
      void load(src, asset).catch(() => {});
    }
    sources.set(image, src);
    asset.images.add(image);
    if (asset.url) image.src = asset.url;
  }
  return {
    set,
    dispose() {
      for (const image of sources.keys()) set(image);
    },
  };
}
