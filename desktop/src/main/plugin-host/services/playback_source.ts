import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { PluginPermission } from '@/contracts/plugin_host';
import type { MusicReplayGain } from '@/contracts/music';
import type {
  FileGrant,
  NetworkRequest,
  PlaybackSource,
  PluginCredentialReference,
  PreviewGrant,
} from '@/contracts/plugin_media';
import type { FileGrantService } from './file_grant_service';
import type { NetworkService } from './network_service';

export interface PlaybackContext {
  runtimeId: number;
  workspaceId: string;
  pluginId: string;
  /** Resource root of the installed version, never supplied by the plugin. */
  pluginRoot: string;
  assertPermission(permission: PluginPermission): void;
}

export interface PlaybackSources {
  files: Pick<FileGrantService, 'resolve'> & {
    getPlaybackGrant(pluginId: string, id: string): FileGrant;
  };
  media: {
    getPlaybackPreview(
      pluginId: string,
      id: string
    ): {
      grant: PreviewGrant;
      sourceUrl: string;
      headers: Headers;
      credential?: PluginCredentialReference;
    };
  };
  network: Pick<NetworkService, 'fetch'>;
}

export interface AuthorizedAudio {
  mime: string;
  size: number;
  expiresAt?: number;
  replayGain?: MusicReplayGain;
  check(): void;
  read(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>;
}

const MAX_BYTES = 512 * 1024 * 1024;
export const PLAYBACK_CHUNK_BYTES = 512 * 1024;
const CHUNK = PLAYBACK_CHUNK_BYTES;
const MAX_RANGE_SUBREQUESTS = 8;
const formats = new Map([
  ['.ogg', 'audio/ogg'],
  ['.oga', 'audio/ogg'],
  ['.opus', 'audio/ogg'],
  ['.wav', 'audio/wav'],
  ['.mp3', 'audio/mpeg'],
  ['.flac', 'audio/flac'],
  ['.m4a', 'audio/mp4'],
  ['.aac', 'audio/aac'],
]);

const audioMimeAliases = new Map([
  ['audio/ogg', 'audio/ogg'],
  ['audio/opus', 'audio/ogg'],
  ['application/ogg', 'audio/ogg'],
  ['audio/wav', 'audio/wav'],
  ['audio/x-wav', 'audio/wav'],
  ['audio/wave', 'audio/wav'],
  ['audio/mpeg', 'audio/mpeg'],
  ['audio/mp3', 'audio/mpeg'],
  ['audio/x-mp3', 'audio/mpeg'],
  ['audio/x-mpeg', 'audio/mpeg'],
  ['audio/mpeg3', 'audio/mpeg'],
  ['audio/x-mpeg3', 'audio/mpeg'],
  ['audio/flac', 'audio/flac'],
  ['audio/x-flac', 'audio/flac'],
  ['audio/vnd.flac', 'audio/flac'],
  ['application/flac', 'audio/flac'],
  ['application/x-flac', 'audio/flac'],
  ['audio/mp4', 'audio/mp4'],
  ['audio/m4a', 'audio/mp4'],
  ['audio/x-m4a', 'audio/mp4'],
  ['audio/mp4a-latm', 'audio/mp4'],
  ['audio/alac', 'audio/mp4'],
  ['audio/x-alac', 'audio/mp4'],
  ['audio/aac', 'audio/aac'],
  ['audio/x-aac', 'audio/aac'],
  ['audio/aacp', 'audio/aac'],
]);

function ensure(valid: unknown): asserts valid {
  if (!valid) throw new Error('PLAYBACK_SOURCE_DENIED');
}

function isGenericBinaryMime(type: string | undefined) {
  return (
    !type ||
    type === 'application/octet-stream' ||
    type === 'binary/octet-stream' ||
    type === 'application/binary' ||
    type === 'application/force-download' ||
    type === 'application/download' ||
    type === 'application/x-download'
  );
}

function normalizeAudioMime(type: string | undefined) {
  return type ? audioMimeAliases.get(type) : undefined;
}

function id3v2EndOffset(bytes: Buffer): number | undefined {
  if (
    bytes.length < 10 ||
    bytes[0] !== 0x49 ||
    bytes[1] !== 0x44 ||
    bytes[2] !== 0x33 ||
    bytes[3] === 0xff ||
    bytes[4] === 0xff ||
    (bytes[6] & 0x80) !== 0 ||
    (bytes[7] & 0x80) !== 0 ||
    (bytes[8] & 0x80) !== 0 ||
    (bytes[9] & 0x80) !== 0
  ) {
    return undefined;
  }
  const tagSize = (bytes[6] << 21) | (bytes[7] << 14) | (bytes[8] << 7) | bytes[9];
  const footerSize = (bytes[5] & 0x10) !== 0 ? 10 : 0;
  return 10 + tagSize + footerSize;
}

function isOggBytes(bytes: Buffer) {
  return (
    bytes.length >= 12 &&
    bytes.toString('latin1', 0, 4) === 'OggS' &&
    bytes[4] === 0 &&
    (bytes.includes('vorbis') || bytes.includes('OpusHead') || bytes.includes('FLAC'))
  );
}

function isWavBytes(bytes: Buffer) {
  return (
    bytes.length >= 12 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WAVE'
  );
}

function isFlacBytes(bytes: Buffer, allowOversizedId3 = false) {
  if (bytes.length >= 4 && bytes.toString('latin1', 0, 4) === 'fLaC') return true;
  const offset = id3v2EndOffset(bytes);
  if (offset === undefined) return false;
  if (offset + 4 <= bytes.length) {
    return bytes.toString('latin1', offset, offset + 4) === 'fLaC';
  }
  return allowOversizedId3;
}

function isMp4Bytes(bytes: Buffer) {
  return bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp';
}

function isAdtsAacBytes(bytes: Buffer) {
  return bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0;
}

function isMp3Bytes(bytes: Buffer) {
  if (isFlacBytes(bytes)) return false;
  return (
    bytes.length >= 3 &&
    (bytes.toString('latin1', 0, 3) === 'ID3' ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0))
  );
}

function detectAudioMime(bytes: Buffer): string | undefined {
  if (isOggBytes(bytes)) return 'audio/ogg';
  if (isWavBytes(bytes)) return 'audio/wav';
  if (isFlacBytes(bytes)) return 'audio/flac';
  if (isMp4Bytes(bytes)) return 'audio/mp4';
  if (isAdtsAacBytes(bytes)) return 'audio/aac';
  if (isMp3Bytes(bytes)) return 'audio/mpeg';
  return undefined;
}

function matchesFormat(bytes: Buffer, mime: string): boolean {
  const tag = bytes.toString('latin1', 0, 4);
  switch (mime) {
    case 'audio/ogg':
      return isOggBytes(bytes);
    case 'audio/wav':
      return isWavBytes(bytes);
    case 'audio/mpeg':
      return (
        !isFlacBytes(bytes) &&
        (tag.startsWith('ID3') ||
          (bytes.length >= 2 && bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0))
      );
    case 'audio/flac':
      return isFlacBytes(bytes, true);
    case 'audio/mp4':
      return isMp4Bytes(bytes);
    case 'audio/aac':
      return isAdtsAacBytes(bytes) || tag.startsWith('ID3');
    default:
      return false;
  }
}

function checkFormat(bytes: Buffer, mime: string) {
  ensure(matchesFormat(bytes, mime));
}

function resolvePreviewMime(bytes: Buffer, rawType: string | undefined): string {
  // Audio CDNs often serve audio tracks as generic octet-stream, vendor MIME aliases,
  // or a default audio MIME (such as audio/mpeg for .flac objects). Always verify the
  // container magic bytes and expose a canonical audio MIME for nosniff.
  if (isGenericBinaryMime(rawType)) {
    const detected = detectAudioMime(bytes);
    ensure(detected);
    return detected;
  }
  const canonical = normalizeAudioMime(rawType);
  ensure(canonical);
  if (matchesFormat(bytes, canonical)) return canonical;
  const detected = detectAudioMime(bytes);
  ensure(detected);
  return detected;
}

export function validateSource(source: PlaybackSource) {
  ensure(source && typeof source === 'object' && !Array.isArray(source));
  if (source.kind === 'asset') {
    ensure(
      Object.keys(source).length === 2 &&
        typeof source.id === 'string' &&
        source.id.startsWith('asset:dist/assets/')
    );
  } else {
    ensure(source.kind === 'file' || source.kind === 'preview');
    ensure(typeof source.grantId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(source.grantId));
    ensure(Object.keys(source).length === (source.kind === 'file' ? 3 : 2));
    if (source.kind === 'preview') return;
  }
  const relative = source.kind === 'asset' ? source.id.slice(6) : source.path;
  ensure(
    typeof relative === 'string' &&
      relative.length <= 512 &&
      relative
        .split('/')
        .every(
          (p) =>
            p &&
            !/[<>:"\\|?*%#\p{Cc}]|[. ]$/u.test(p) &&
            !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)
        )
  );
}

async function localAudio(
  base: string,
  relative: string,
  limit: number,
  check: () => void,
  expiresAt?: number,
  signal?: AbortSignal
): Promise<AuthorizedAudio> {
  const mime = formats.get(path.extname(relative).toLowerCase());
  ensure(mime && base && path.isAbsolute(base));
  const root = await realpath(base);
  check();
  const file = path.resolve(root, relative);
  ensure(path.relative(root, file).split(path.sep).join('/') === relative);
  // Reject links at every level, including junctions into another installation.
  let current = root;
  for (const segment of relative.split('/')) {
    current = path.join(current, segment);
    ensure(!(await lstat(current)).isSymbolicLink());
  }
  check();
  const info = await lstat(file);
  ensure(
    info.isFile() && info.nlink === 1 && info.size >= 12 && info.size <= Math.min(limit, MAX_BYTES)
  );
  async function read(start: number, end: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    check();
    ensure((await realpath(file)) === file);
    const handle = await open(file, 'r');
    try {
      signal?.throwIfAborted();
      const stat = await handle.stat();
      ensure(
        stat.isFile() &&
          stat.dev === info.dev &&
          stat.ino === info.ino &&
          stat.nlink === 1 &&
          stat.size === info.size &&
          stat.mtimeMs === info.mtimeMs &&
          (await realpath(file)) === file
      );
      const bytes = Buffer.alloc(end - start + 1);
      ensure((await handle.read(bytes, 0, bytes.length, start)).bytesRead === bytes.length);
      signal?.throwIfAborted();
      check();
      return bytes;
    } finally {
      await handle.close();
    }
  }
  checkFormat(await read(0, Math.min(info.size, 4096) - 1, signal), mime);
  return { size: info.size, mime, read, check, expiresAt };
}

async function previewAudio(
  services: PlaybackSources,
  context: PlaybackContext,
  id: string,
  signal?: AbortSignal
): Promise<AuthorizedAudio> {
  const { pluginId } = context;
  function current() {
    context.assertPermission('media.playback');
    context.assertPermission('media.preview');
    context.assertPermission('network.fetch');
    const p = services.media.getPlaybackPreview(pluginId, id);
    ensure(
      p.grant.pluginId === pluginId &&
        p.grant.id === id &&
        Date.parse(p.grant.expiresAt) > Date.now()
    );
    if (p.credential) context.assertPermission('secrets.self');
    return p;
  }
  const preview = current();
  const expiresAt = Date.parse(preview.grant.expiresAt);
  const check = () => {
    const latest = current();
    ensure(
      latest.sourceUrl === preview.sourceUrl && Date.parse(latest.grant.expiresAt) === expiresAt
    );
  };
  let size: number | undefined;
  let mime: string | undefined;
  let rawType: string | undefined;
  let etag: string | undefined;
  async function fetchRange(start: number, end: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    check();
    const maxBytes = end - start + 1;
    // NetworkService rechecks every redirect target against the current network policy.
    // Audio CDNs commonly redirect range requests to their delivery host.
    const request: NetworkRequest = {
      url: preview.sourceUrl,
      responseType: 'bytes',
      followRedirects: true,
      credential: preview.credential,
      maxBytes,
      headers: {
        ...Object.fromEntries(preview.headers.entries()),
        range: 'bytes=' + start + '-' + end,
      },
    };
    const result = signal
      ? await services.network.fetch(request, pluginId, undefined, signal)
      : await services.network.fetch(request, pluginId);
    signal?.throwIfAborted();
    check();
    ensure(typeof result.body === 'string');
    ensure(result.body.length <= 4 * Math.ceil(maxBytes / 3));
    const bytes = Buffer.from(result.body, 'base64');
    const type = result.headers['content-type']?.split(';')[0].trim().toLowerCase();
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(
      (result.headers['content-range'] || '').trim()
    );
    const total = range ? Number(range[3]) : bytes.length;
    const expectedMax = Math.min(end + 1, total) - start;
    ensure(bytes.length > 0 && bytes.length <= maxBytes && bytes.length <= CHUNK);
    ensure(total >= 12 && total <= MAX_BYTES && expectedMax > 0);
    ensure(
      result.status === 206
        ? range &&
            Number(range[1]) === start &&
            Number(range[2]) === start + bytes.length - 1 &&
            bytes.length <= expectedMax
        : result.status === 200 && !range && start === 0 && bytes.length === expectedMax
    );
    if (size === undefined) {
      ensure(isGenericBinaryMime(type) || Boolean(normalizeAudioMime(type)));
      size = total;
      rawType = type;
      etag = result.headers.etag;
    } else {
      const sameEtag = etag === result.headers.etag;
      const typeConsistent =
        rawType === type ||
        (type !== undefined && mime !== undefined && normalizeAudioMime(type) === mime) ||
        Boolean(
          etag &&
          sameEtag &&
          (isGenericBinaryMime(type) || (type !== undefined && normalizeAudioMime(type)))
        );
      ensure(size === total && typeConsistent && sameEtag);
    }
    return bytes;
  }
  async function read(start: number, end: number, signal?: AbortSignal) {
    const parts: Buffer[] = [];
    let cursor = start;
    let targetEnd = size !== undefined ? Math.min(end, size - 1) : end;
    for (let attempt = 0; attempt < MAX_RANGE_SUBREQUESTS && cursor <= targetEnd; attempt += 1) {
      const chunk = await fetchRange(cursor, targetEnd, signal);
      targetEnd = Math.min(end, size! - 1);
      parts.push(chunk);
      cursor += chunk.length;
    }
    ensure(cursor === targetEnd + 1);
    const combined = parts.length === 1 ? parts[0] : Buffer.concat(parts);
    if (!mime) {
      mime = resolvePreviewMime(combined, rawType);
      const expectedMime = preview.grant.mimeType
        ? normalizeAudioMime(preview.grant.mimeType.split(';')[0].trim().toLowerCase())
        : undefined;
      ensure(!preview.grant.mimeType || (expectedMime && expectedMime === mime));
    }
    return combined;
  }
  const first = await read(0, CHUNK - 1, signal);
  return {
    size: size!,
    mime: mime!,
    expiresAt,
    check,
    read: async (start, end, signal) => {
      signal?.throwIfAborted();
      check();
      if (end < first.length) return first.subarray(start, end + 1);
      return read(start, end, signal);
    },
  };
}

export async function resolvePlaybackSource(
  services: PlaybackSources,
  ctx: PlaybackContext,
  source: PlaybackSource,
  signal?: AbortSignal
): Promise<AuthorizedAudio> {
  validateSource(source);
  const check = () => ctx.assertPermission('media.playback');
  check();
  if (source.kind === 'asset')
    return localAudio(ctx.pluginRoot, source.id.slice(6), MAX_BYTES, check, undefined, signal);
  if (source.kind === 'preview') return previewAudio(services, ctx, source.grantId, signal);
  const { pluginId } = ctx;
  const { grantId } = source;
  function getGrant() {
    check();
    ctx.assertPermission('files.read');
    const grant = services.files.getPlaybackGrant(pluginId, grantId);
    ensure(
      grant.id === grantId &&
        grant.pluginId === pluginId &&
        grant.accessMode === 'read' &&
        grant.purpose === 'plugin-input' &&
        !grant.revoked &&
        Date.parse(grant.expiresAt) > Date.now()
    );
    return grant;
  }
  const { rootPath, maxBytes, expiresAt } = getGrant();
  ensure(
    services.files.resolve(pluginId, grantId, source.path, 'read') ===
      path.resolve(rootPath, source.path)
  );
  return localAudio(
    rootPath,
    source.path,
    maxBytes,
    () => {
      const grant = getGrant();
      ensure(
        grant.rootPath === rootPath && grant.maxBytes === maxBytes && grant.expiresAt === expiresAt
      );
    },
    Date.parse(expiresAt),
    signal
  );
}

/** Only the isolated platform session can request these ranges. */
export function audioResponse(audio: AuthorizedAudio, request: Request, signal: AbortSignal) {
  audio.check();
  const range = request.headers.get('range');
  const match = range && /^bytes=(\d+)-(\d*)$/.exec(range);
  const start = match ? Number(match[1]) : 0;
  const end = Math.min(match && match[2] ? Number(match[2]) : audio.size - 1, audio.size - 1);
  if ((range && !match) || start > end)
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': 'bytes */' + audio.size },
    });
  let offset = start;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      signal.throwIfAborted();
      const stop = Math.min(offset + CHUNK - 1, end);
      const bytes = await audio.read(offset, stop);
      signal.throwIfAborted();
      audio.check();
      controller.enqueue(bytes);
      offset = stop + 1;
      if (offset > end) controller.close();
    },
  });
  const headers = new Headers({
    'Content-Type': audio.mime,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (range) headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + audio.size);
  return new Response(body, { status: range ? 206 : 200, headers });
}
