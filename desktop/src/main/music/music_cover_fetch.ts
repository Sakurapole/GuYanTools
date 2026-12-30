import type { NetworkService } from '../plugin-host/services/network_service';

type NetworkClient = Pick<NetworkService, 'fetch'>;

const MAX_COVER_URL_LENGTH = 2048;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const COVER_FETCH_TIMEOUT_MS = 6000;
const MAX_CACHE_ENTRIES = 64;

const ALLOWED_IMAGE_MIME = new Map<string, string>([
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/png', 'image/png'],
  ['image/webp', 'image/webp'],
  ['image/gif', 'image/gif'],
  ['image/avif', 'image/avif'],
]);

function detectImageMime(bytes: Buffer, contentTypeHeader: string | undefined): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 6) {
    const header = bytes.subarray(0, 6).toString('ascii');
    if (header === 'GIF87a' || header === 'GIF89a') {
      return 'image/gif';
    }
  }
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = bytes.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return 'image/avif';
    }
  }

  const normalized = contentTypeHeader?.split(';')[0]?.trim().toLowerCase();
  if (normalized && ALLOWED_IMAGE_MIME.has(normalized)) {
    return null;
  }
  return null;
}

function readHeader(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

/**
 * Fetches remote music cover images through NetworkService (SSRF-safe, size-bounded)
 * and returns a validated data URL so renderer canvas extraction works even without image CORS headers.
 */
export class MusicCoverFetcher {
  private readonly cache = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<string | null>>();

  constructor(private readonly network: NetworkClient) {}

  async readDataUrl(rawUrl: string): Promise<string | null> {
    if (typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > MAX_COVER_URL_LENGTH) return null;

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }

    const key = parsed.toString();
    const cached = this.cache.get(key);
    if (cached) {
      this.touchCache(key, cached);
      return cached;
    }

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const task = this.fetchValidatedDataUrl(key).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, task);
    return task;
  }

  private touchCache(key: string, value: string): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, value);
  }

  private async fetchValidatedDataUrl(url: string): Promise<string | null> {
    try {
      const response = await this.network.fetch({
        url,
        method: 'GET',
        responseType: 'bytes',
        followRedirects: true,
        timeoutMs: COVER_FETCH_TIMEOUT_MS,
        maxBytes: MAX_COVER_BYTES,
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5',
        },
      });
      if (response.status < 200 || response.status >= 300 || typeof response.body !== 'string') {
        return null;
      }

      const bytes = Buffer.from(response.body, 'base64');
      if (bytes.length === 0 || bytes.length > MAX_COVER_BYTES) {
        return null;
      }

      const mime = detectImageMime(bytes, readHeader(response.headers, 'content-type'));
      if (!mime) {
        return null;
      }

      const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
      this.touchCache(url, dataUrl);
      return dataUrl;
    } catch {
      return null;
    }
  }
}
