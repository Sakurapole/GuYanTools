import { randomUUID } from 'node:crypto';
import fs, { type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { parseByteRange } from '../media/byte_range';

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fileName = 'clip.mp4';
const blockSize = 256 * 1024;

export interface RecordingSlot {
  id: string;
  directory: string;
  file: string;
}

function slot(root: string, id: string): RecordingSlot {
  if (!idPattern.test(id)) throw new Error('INVALID_RECORDING_ID');
  const directory = path.join(root, id);
  return { id, directory, file: path.join(directory, fileName) };
}

async function checkDirectory(directory: string) {
  const info = await fs.lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('INVALID_RECORDING_DIRECTORY');
}

export async function reserveRecording(root: string): Promise<RecordingSlot> {
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  await checkDirectory(root);
  const reservation = slot(root, randomUUID());
  await fs.mkdir(reservation.directory, { mode: 0o700 });
  return reservation;
}

/** A failed handoff or process exit might already have written fragments.
 * Only release the empty reservation in those cases. */
export async function releaseReservation(reservation: RecordingSlot) {
  await checkDirectory(path.dirname(reservation.directory));
  await checkDirectory(reservation.directory);
  await fs.rmdir(reservation.directory).catch((e: NodeJS.ErrnoException) => {
    if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes(e.code ?? '')) throw e;
  });
}

/** Never follow links or recursively remove the containing directory. */
export async function discardRecording(reservation: RecordingSlot) {
  await checkDirectory(path.dirname(reservation.directory));
  await checkDirectory(reservation.directory);
  await fs.unlink(reservation.file).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
  });
  await fs.rmdir(reservation.directory);
}

export async function recoveryCandidates(root: string, exclude: ReadonlySet<string>) {
  await checkDirectory(root);
  const entries = await fs.readdir(root, { withFileTypes: true });
  const found: { slot: RecordingSlot; modified: number }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !idPattern.test(entry.name) || exclude.has(entry.name)) continue;
    const candidate = slot(root, entry.name);
    const info = await fs.lstat(candidate.file).catch((): null => null);
    if (info?.isFile() && !info.isSymbolicLink() && info.size > 0 && info.nlink === 1)
      found.push({ slot: candidate, modified: info.mtimeMs });
  }
  return found.sort((a, b) => b.modified - a.modified).map((entry) => entry.slot);
}

/** The Windows fragmented sink writes init boxes followed by moof/mdat pairs.
 * Ignore a torn tail without modifying the only surviving copy. */
export async function playablePrefix(handle: FileHandle, size: number) {
  const header = Buffer.alloc(16);
  let pos = 0;
  let hasInit = false;
  let fragment = false;
  let end = 0;
  while (pos + 8 <= size) {
    const { bytesRead } = await handle.read(header, 0, header.length, pos);
    if (bytesRead < 8) break;
    const kind = header.toString('ascii', 4, 8);
    const length = header.readUInt32BE(0);
    const wide = length === 1;
    if (wide && bytesRead < 16) break;
    const bytes = wide ? Number(header.readBigUInt64BE(8)) : length;
    if (!Number.isSafeInteger(bytes) || bytes < (wide ? 16 : 8) || bytes > size - pos) break;
    if (pos === 0 && kind !== 'ftyp') break;
    if (fragment && kind !== 'mdat') break;
    if (kind === 'moov' && !hasInit) hasInit = true;
    else if (kind === 'moof' && hasInit) fragment = true;
    else if (kind === 'mdat' && fragment && bytes > (wide ? 16 : 8)) {
      fragment = false;
      end = pos + bytes;
    } else if (kind === 'mfra' && end) {
      end = pos + bytes;
      break;
    } else if (!['ftyp', 'free', 'uuid', 'pdin', 'sidx', 'styp'].includes(kind)) break;
    pos += bytes;
  }
  return end;
}

/** Keep a single read handle. Ranged playback and saving never re-open a
 * renderer-provided pathname, and an incomplete tail is never exposed. */
export class RecordingFile {
  private closed = false;
  private saving?: Promise<void>;
  private constructor(
    readonly slot: RecordingSlot,
    private readonly handle: FileHandle,
    readonly size: number,
    readonly recovered: boolean
  ) {}

  static async open(reservation: RecordingSlot, recovering = false) {
    const { directory, file } = reservation;
    await checkDirectory(path.dirname(directory));
    await checkDirectory(directory);
    const before = await fs.lstat(file);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1)
      throw new Error('INVALID_RECORDING_FILE');
    const handle = await fs.open(file, 'r');
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.nlink !== 1 || info.dev !== before.dev || info.ino !== before.ino)
        throw new Error('INVALID_RECORDING_FILE');
      const size = await playablePrefix(handle, info.size);
      if (!size) throw new Error('录屏文件没有完整的视频片段');
      return new RecordingFile(reservation, handle, size, recovering || size < info.size);
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  response(request: Request) {
    if (this.closed) return new Response(null, { status: 410 });
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response(null, { status: 405 });
    const range = parseByteRange(request.headers.get('range'), this.size);
    const headers = new Headers({
      'Content-Type': 'video/mp4',
      'Cache-Control': 'no-store',
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
    });
    if (range && 'invalid' in range) {
      headers.set('Content-Range', `bytes */${this.size}`);
      return new Response(null, { status: 416, headers });
    }
    const { start, end } = range && 'start' in range ? range : { start: 0, end: this.size - 1 };
    headers.set('Content-Length', String(end - start + 1));
    if (range) headers.set('Content-Range', `bytes ${start}-${end}/${this.size}`);
    const init = { headers, status: range ? 206 : 200 };
    if (request.method === 'HEAD') return new Response(null, init);
    let pos = start;
    const body = new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        if (this.closed || request.signal.aborted) return controller.close();
        const bytes = await this.read(pos, end + 1);
        pos += bytes.length;
        controller.enqueue(bytes);
        if (pos > end) controller.close();
      },
    });
    return new Response(body, init);
  }

  private async read(pos: number, limit: number) {
    const buffer = new Uint8Array(Math.min(blockSize, limit - pos));
    const { bytesRead } = await this.handle.read(buffer, 0, buffer.byteLength, pos);
    if (!bytesRead) throw new Error('录屏文件已损坏');
    return buffer.subarray(0, bytesRead);
  }

  save(destination: string) {
    if (this.closed || this.saving) throw new Error('录屏已关闭或正在保存');
    const relative = path.relative(path.dirname(this.slot.directory), path.resolve(destination));
    if (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
      throw new Error('请将录屏保存到临时目录之外');
    this.saving = this.copy(destination).finally(() => {
      this.saving = undefined;
    });
    return this.saving;
  }

  private async copy(destination: string) {
    const staging = path.join(path.dirname(destination), '.recording-' + randomUUID() + '.tmp');
    const output = await fs.open(staging, 'wx', 0o600);
    try {
      try {
        for (let pos = 0; pos < this.size;) {
          const chunk = await this.read(pos, this.size);
          await output.writeFile(chunk);
          pos += chunk.byteLength;
        }
        await output.sync();
      } finally {
        await output.close();
      }
      await fs.rename(staging, destination);
    } catch (error) {
      await fs.unlink(staging).catch(() => {});
      throw error;
    }
  }

  async close(discard: boolean) {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.saving;
    } catch {
      discard = false;
    }
    await this.handle.close();
    if (discard) await discardRecording(this.slot);
  }
}
