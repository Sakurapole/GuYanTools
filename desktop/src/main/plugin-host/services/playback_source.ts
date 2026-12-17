import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { PluginPermission } from '@/contracts/plugin_host';
import type {
  FileGrant,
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
  check(): void;
  read(start: number, end: number): Promise<Uint8Array>;
}

const MAX_BYTES = 256 * 1024 * 1024;
const CHUNK = 512 * 1024;
const formats = new Map([
  ['.ogg', 'audio/ogg'],
  ['.oga', 'audio/ogg'],
  ['.opus', 'audio/ogg'],
  ['.wav', 'audio/wav'],
  ['.mp3', 'audio/mpeg'],
  ['.flac', 'audio/flac'],
  ['.m4a', 'audio/mp4'],
]);

function ensure(valid: unknown): asserts valid {
  if (!valid) throw new Error('PLAYBACK_SOURCE_DENIED');
}

function checkFormat(bytes: Buffer, mime: string) {
  const tag = bytes.toString('latin1', 0, 4);
  switch (mime) {
    case 'audio/ogg':
      return ensure(
        tag === 'OggS' &&
          bytes[4] === 0 &&
          (bytes.includes('vorbis') || bytes.includes('OpusHead') || bytes.includes('FLAC'))
      );
    case 'audio/wav':
      return ensure(tag === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE');
    case 'audio/mpeg':
      return ensure(tag.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0));
    case 'audio/flac':
      return ensure(tag === 'fLaC');
    case 'audio/mp4':
      return ensure(bytes.toString('latin1', 4, 8) === 'ftyp');
    default:
      throw new Error('PLAYBACK_SOURCE_DENIED');
  }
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
  expiresAt?: number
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
  async function read(start: number, end: number) {
    check();
    ensure((await realpath(file)) === file);
    const handle = await open(file, 'r');
    try {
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
      check();
      return bytes;
    } finally {
      await handle.close();
    }
  }
  checkFormat(await read(0, Math.min(info.size, 4096) - 1), mime);
  return { size: info.size, mime, read, check, expiresAt };
}

async function previewAudio(
  services: PlaybackSources,
  context: PlaybackContext,
  id: string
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
  let size: number;
  let mime: string;
  let etag: string;
  async function read(start: number, end: number) {
    check();
    // No redirects: an approved preview does not authorize a different target.
    const result = await services.network.fetch(
      {
        url: preview.sourceUrl,
        responseType: 'bytes',
        followRedirects: false,
        credential: preview.credential,
        maxBytes: CHUNK,
        headers: {
          ...Object.fromEntries(preview.headers.entries()),
          range: 'bytes=' + start + '-' + end,
        },
      },
      pluginId
    );
    check();
    ensure(result.finalUrl === preview.sourceUrl && typeof result.body === 'string');
    ensure(result.body.length <= 4 * Math.ceil(CHUNK / 3));
    const bytes = Buffer.from(result.body, 'base64');
    const type = result.headers['content-type']?.split(';')[0].trim().toLowerCase();
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(result.headers['content-range'] || '');
    const total = range ? Number(range[3]) : bytes.length;
    ensure(bytes.length <= CHUNK);
    ensure(total >= 12 && total <= MAX_BYTES && bytes.length === Math.min(end + 1, total) - start);
    ensure(
      result.status === 206
        ? range && Number(range[1]) === start && Number(range[2]) === start + bytes.length - 1
        : result.status === 200 && !range && start === 0
    );
    if (!size) {
      size = total;
      mime = type;
      etag = result.headers.etag;
      ensure(
        !preview.grant.mimeType || preview.grant.mimeType.split(';')[0].toLowerCase() === mime
      );
      checkFormat(bytes.subarray(0, 4096), mime);
    }
    ensure(size === total && mime === type && etag === result.headers.etag);
    return bytes;
  }
  const first = await read(0, CHUNK - 1);
  return {
    size: size!,
    mime: mime!,
    expiresAt,
    check,
    read: async (start, end) => {
      check();
      if (end < first.length) return first.subarray(start, end + 1);
      return read(start, end);
    },
  };
}

export async function resolvePlaybackSource(
  services: PlaybackSources,
  ctx: PlaybackContext,
  source: PlaybackSource
): Promise<AuthorizedAudio> {
  validateSource(source);
  const check = () => ctx.assertPermission('media.playback');
  check();
  if (source.kind === 'asset')
    return localAudio(ctx.pluginRoot, source.id.slice(6), MAX_BYTES, check);
  if (source.kind === 'preview') return previewAudio(services, ctx, source.grantId);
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
    Date.parse(expiresAt)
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
