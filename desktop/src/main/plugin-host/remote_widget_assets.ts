import { open, realpath, lstat } from 'node:fs/promises';
import path from 'node:path';
import type { InstalledPluginRecord } from '@/contracts/plugin_host';
import { getPluginResourceRoot } from './runtime_security';
import { PluginApiError } from './plugin_api_error';
import { REMOTE_ASSET_LIMITS as limits } from './quota';

const denied = () => new PluginApiError('FILE_NOT_GRANTED', 'REMOTE_ASSET_DENIED');

// Read dimensions before handing bytes to a decoder. Do not decode plugin data in main.
function rasterMime(extension: string, b: Buffer) {
  function bounded(mime: string, width: number, height: number) {
    if (
      !width ||
      !height ||
      width > limits.side ||
      height > limits.side ||
      width * height > limits.pixels
    )
      throw denied();
    return 'image/' + mime;
  }
  if (
    extension === '.png' &&
    b.length >= 33 &&
    b.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452'
  ) {
    return bounded('png', b.readUInt32BE(16), b.readUInt32BE(20));
  }
  if ((extension === '.jpg' || extension === '.jpeg') && b.readUInt16BE(0) === 0xffd8) {
    let i = 2;
    while (i + 9 < b.length && b[i++] === 0xff) {
      while (b[i] === 0xff) i++;
      const marker = b[i++];
      const size = b.readUInt16BE(i);
      if (size < 2 || i + size > b.length || marker === 0xda) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && size >= 8)
        return bounded('jpeg', b.readUInt16BE(i + 5), b.readUInt16BE(i + 3));
      i += size;
    }
  }
  if (
    extension === '.webp' &&
    b.toString('latin1', 0, 4) === 'RIFF' &&
    b.toString('latin1', 8, 12) === 'WEBP' &&
    b.readUInt32LE(4) + 8 === b.length
  ) {
    switch (b.toString('latin1', 12, 16)) {
      case 'VP8X':
        if (!(b[20] & 2)) return bounded('webp', b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
        break;
      case 'VP8 ':
        if (b.readUIntLE(23, 3) === 0x2a019d)
          return bounded('webp', b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
        break;
      case 'VP8L':
        if (b[20] === 0x2f)
          return bounded(
            'webp',
            (b.readUInt32LE(21) & 0x3fff) + 1,
            ((b.readUInt32LE(21) >>> 14) & 0x3fff) + 1
          );
        break;
    }
  }
  throw denied();
}

export async function readRemoteAsset(record: InstalledPluginRecord, asset: string) {
  try {
    if (asset.length > 512 || !asset.startsWith('asset:dist/')) throw denied();
    const relative = asset.slice('asset:'.length);
    const parts = relative.split('/');
    if (
      parts.some(
        (part) =>
          !/^[-.a-zA-Z0-9_]+$/.test(part) ||
          part.endsWith('.') ||
          /^(con|prn|aux|nul|com[0-9]|lpt[0-9])([.]|$)/i.test(part)
      )
    )
      throw denied();
    const extension = path.extname(relative).toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.webp'].includes(extension)) throw denied();
    const entry = record.manifest.entry.worker;
    if (!entry || path.isAbsolute(entry) || entry.split(/[\\/]/).includes('..')) throw denied();
    const base = getPluginResourceRoot(record, 'worker');
    if (path.resolve(base, entry) !== record.resolvedEntryPaths.worker) throw denied();
    const root = await realpath(base);
    const file = path.join(root, ...parts);
    if ((await realpath(file)) !== file) throw denied();
    const info = await lstat(file);
    if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > limits.bytes)
      throw denied();
    const handle = await open(file, 'r');
    try {
      const opened = await handle.stat();
      if (
        opened.dev !== info.dev ||
        opened.ino !== info.ino ||
        opened.size !== info.size ||
        (await realpath(file)) !== file
      )
        throw denied();
      const bytes = Buffer.alloc(info.size);
      if ((await handle.read(bytes, 0, bytes.length, 0)).bytesRead !== bytes.length) throw denied();
      return {
        mime: rasterMime(extension, bytes),
        bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length),
      };
    } finally {
      await handle.close();
    }
  } catch {
    throw denied();
  } // Keep local paths and filesystem details out of IPC errors.
}
