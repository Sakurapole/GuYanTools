import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { openPromise, type Entry, type ZipFile } from 'yauzl';

export const MAX_ZIP_BYTES = 512 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MAX_WORKER_BYTES = 8 * 1024 * 1024;
const manifestNames = ['guyantools.plugin.json', 'plugin.json'];

export function isPluginZipPathSegment(segment: string): boolean {
  return (
    !!segment &&
    segment !== '.' &&
    segment !== '..' &&
    !/[\\/:*?"<>|]/.test(segment) &&
    !Array.from(segment).some((char) => char.charCodeAt(0) < 32) &&
    !/[. ]$/.test(segment) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:[.]|$)/i.test(segment)
  );
}

function limitExceeded() {
  return new Error('PLUGIN_ZIP_LIMIT_EXCEEDED: 插件 ZIP 超出文件大小或数量限制');
}

async function snapshotZip(inputPath: string, snapshotPath: string): Promise<string> {
  const info = await stat(inputPath).catch((): undefined => undefined);
  if (!info?.isFile() || path.extname(inputPath).toLowerCase() !== '.zip')
    throw new Error('PLUGIN_ZIP_FILE_REQUIRED: 请选择可读取的 ZIP 文件');
  if (info.size > MAX_ZIP_BYTES) throw limitExceeded();

  const hash = createHash('sha256');
  let bytes = 0;
  await pipeline(
    createReadStream(inputPath),
    new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > MAX_ZIP_BYTES) return done(limitExceeded());
        hash.update(chunk);
        done(null, chunk);
      },
    }),
    createWriteStream(snapshotPath, { flags: 'wx', mode: 0o600 })
  );
  return hash.digest('hex');
}

async function writeEntry(archive: ZipFile, entry: Entry, filePath: string, mode: number) {
  await mkdir(path.dirname(filePath), { recursive: true });
  let checksum = 0;
  await pipeline(
    await archive.openReadStreamPromise(entry),
    new Transform({
      transform(chunk: Buffer, _encoding, done) {
        checksum = crc32(chunk, checksum);
        done(null, chunk);
      },
      flush(done) {
        done(checksum === entry.crc32 ? undefined : new Error('ZIP entry checksum mismatch'));
      },
    }),
    createWriteStream(filePath, { flags: 'wx', mode: mode & 0o111 ? 0o755 : 0o644 })
  );
}

async function extractZip(snapshotPath: string, destination: string) {
  const archive = await openPromise(snapshotPath, {
    autoClose: false,
    strictFileNames: true,
    validateEntrySizes: true,
  });
  const closed = new Promise<void>((resolve) => archive.once('close', resolve));
  try {
    if (archive.entryCount > MAX_ENTRIES) throw limitExceeded();
    const seen = new Set<string>();
    let bytes = 0;
    for await (const entry of archive.eachEntry()) {
      bytes += entry.uncompressedSize;
      if (bytes > MAX_UNPACKED_BYTES || entry.uncompressedSize > MAX_ZIP_BYTES)
        throw limitExceeded();

      const mode = entry.externalFileAttributes >>> 16;
      const fileType = mode & 0o170000;
      if (![0, 0o040000, 0o100000].includes(fileType))
        throw new Error('PLUGIN_ZIP_UNSAFE_ENTRY: ZIP 只支持普通文件和目录');
      if (entry.generalPurposeBitFlag & 1)
        throw new Error('PLUGIN_ZIP_ENCRYPTED: 插件 ZIP 不能使用密码加密');

      const directory =
        fileType === 0o040000 ||
        entry.fileName.endsWith('/') ||
        (fileType === 0 && (entry.externalFileAttributes & 0x10) !== 0);
      if (entry.fileName === './' && directory) continue;
      const relative = entry.fileName.replace(/^\.\//, '').replace(/\/$/, '');
      const segments = relative.split('/');
      if (relative.length > 512 || segments.some((segment) => !isPluginZipPathSegment(segment)))
        throw new Error('PLUGIN_ZIP_UNSAFE_ENTRY: ZIP 含有不受支持的文件路径');
      if (segments[0] === '__MACOSX' || segments.at(-1) === '.DS_Store') continue;
      const key = relative.normalize('NFC').toLowerCase();
      if (seen.has(key)) throw new Error('PLUGIN_ZIP_DUPLICATE_ENTRY: ZIP 含有重复路径');
      seen.add(key);
      if (
        (entry.uncompressedSize > MAX_METADATA_BYTES &&
          /(?:^|\/)(?:guyantools\.plugin|plugin|package|worker\.bundle)\.json$/i.test(relative)) ||
        (entry.uncompressedSize > MAX_WORKER_BYTES && /(?:^|\/)dist\/worker\.js$/i.test(relative))
      )
        throw limitExceeded();

      const filePath = path.join(destination, ...segments);
      if (directory) await mkdir(filePath, { recursive: true });
      else await writeEntry(archive, entry, filePath, mode);
    }
  } finally {
    archive.close();
    await closed;
  }
}

async function findPackageRoot(extracted: string): Promise<string> {
  const entries = await readdir(extracted, { withFileTypes: true });
  if (entries.some((entry) => entry.isFile() && manifestNames.includes(entry.name)))
    return extracted;
  if (entries.length === 1 && entries[0].isDirectory()) {
    const child = path.join(extracted, entries[0].name);
    const files = await readdir(child, { withFileTypes: true });
    if (files.some((entry) => entry.isFile() && manifestNames.includes(entry.name))) return child;
  }
  throw new Error('PLUGIN_ZIP_MANIFEST_MISSING: ZIP 内未找到插件清单');
}

export async function unpackPluginZip(inputPath: string, staging: string, expectedSha256?: string) {
  const snapshot = path.join(staging, 'package.zip');
  const extracted = path.join(staging, 'files');
  try {
    // Hash and unpack the same bytes even if the user replaces the original archive.
    const sha256 = await snapshotZip(inputPath, snapshot);
    if (expectedSha256 !== undefined && sha256 !== expectedSha256.toLowerCase())
      throw new Error(
        'PLUGIN_CATALOG_MISMATCH: packageSha256 does not match the downloaded package'
      );
    await mkdir(extracted);
    await extractZip(snapshot, extracted);
    return { root: await findPackageRoot(extracted), sha256 };
  } catch (error) {
    if (error instanceof Error && /^(PLUGIN_ZIP_|PLUGIN_CATALOG_MISMATCH)/.test(error.message))
      throw error;
    throw new Error('PLUGIN_ZIP_INVALID: 无法读取或解压插件 ZIP', { cause: error });
  }
}
