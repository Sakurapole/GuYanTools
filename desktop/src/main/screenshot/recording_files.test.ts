import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  discardRecording,
  RecordingFile,
  recoveryCandidates,
  reserveRecording,
  type RecordingSlot,
} from './recording_files';

const box = (type: string, body = '0123456789') => {
  const result = Buffer.alloc(8 + body.length);
  result.writeUInt32BE(result.length);
  result.write(type, 4, 'ascii');
  result.write(body, 8, 'ascii');
  return result;
};
const complete = Buffer.concat([box('ftyp'), box('uuid'), box('moov'), box('moof'), box('mdat')]);
const request = (range?: string, method = 'GET') =>
  new Request('https://recording.invalid/preview.mp4', {
    method,
    headers: range ? { Range: range } : {},
  });
let folder: string;
let root: string;
let slot: RecordingSlot;
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'guyantools-mp4-test-'));
  root = path.join(folder, 'clips');
  slot = await reserveRecording(root);
});
afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true });
});

describe('recording storage and streaming', () => {
  it('serves full, suffix, bounded and invalid ranges and revokes on close', async () => {
    await fs.writeFile(slot.file, complete);
    const file = await RecordingFile.open(slot);
    expect(file.recovered).toBe(false);
    expect(file.response(request(undefined, 'HEAD')).headers.get('content-length')).toBe('90');
    const first = file.response(request('bytes=1-14'));
    expect(first.status).toBe(206);
    expect(first.headers.get('content-range')).toBe('bytes 1-14/90');
    expect(Buffer.from(await first.arrayBuffer())).toEqual(complete.subarray(1, 15));
    expect(await file.response(request('bytes=-5')).text()).toBe('56789');
    expect(await file.response(request('bytes=82-')).text()).toBe('23456789');
    for (const range of [
      'bytes=94-',
      'bytes=5-2',
      'bytes=1-2,4-8',
      'bytes=-0',
      'bytes=1-999999999999999999999999',
    ]) {
      expect(file.response(request(range)).status).toBe(416);
    }
    expect(file.response(request(undefined, 'POST')).status).toBe(405);
    expect(Buffer.from(await file.response(request()).arrayBuffer())).toEqual(complete);
    await file.close(true);
    expect(file.response(request()).status).toBe(410);
    await expect(fs.stat(slot.file)).rejects.toHaveProperty('code', 'ENOENT');
  });

  it('recovers only complete fragments and leaves the source untouched before a normal close', async () => {
    const torn = Buffer.concat([complete, box('moof'), box('mdat').subarray(0, 11)]);
    await fs.writeFile(slot.file, torn);
    const file = await RecordingFile.open(slot, true);
    expect(file.size).toBe(complete.length);
    expect(file.recovered).toBe(true);
    expect(await recoveryCandidates(root, new Set([slot.id]))).toEqual([]);
    expect(await recoveryCandidates(root, new Set())).toEqual([slot]);
    expect(() => file.save(slot.file)).toThrow('目录');
    const selected = path.join(folder, 'output.mp4');
    await file.save(selected);
    expect(await fs.readFile(selected)).toEqual(complete);
    await file.close(false);
    expect(await fs.readFile(slot.file)).toEqual(torn);
    await discardRecording(slot);
  });

  it('pins the source through concurrent close and writes all chunks without double-saving', async () => {
    const data = Buffer.concat([
      complete,
      box('moof'),
      box('mdat', 'a'.repeat(850000)),
      box('mfra'),
    ]);
    await fs.writeFile(slot.file, data);
    const file = await RecordingFile.open(slot);
    const target = path.join(folder, 'new.mp4');
    const saving = file.save(target);
    expect(() => file.save(target)).toThrow();
    await Promise.all([saving, file.close(true)]);
    expect((await fs.readFile(target)).equals(data)).toBe(true);
    expect(await fs.readdir(root)).toEqual([]);
  });

  it('rejects missing initialization or incomplete first pair and cannot read or discard foreign files', async () => {
    for (const bytes of [
      Buffer.alloc(0),
      box('mdat'),
      Buffer.concat([box('ftyp'), box('moov'), box('moof')]),
      complete.subarray(0, 89),
    ]) {
      await fs.writeFile(slot.file, bytes);
      await expect(RecordingFile.open(slot)).rejects.toThrow('完整');
    }
    const elsewhere = path.join(folder, 'unrelated.mp4');
    await fs.writeFile(elsewhere, complete);
    await fs.unlink(slot.file);
    await fs.link(elsewhere, slot.file);
    await expect(RecordingFile.open(slot)).rejects.toThrow('INVALID_RECORDING_FILE');
    expect(await recoveryCandidates(root, new Set())).toEqual([]);
    await discardRecording(slot);
    expect(await fs.readFile(elsewhere)).toEqual(complete);
  });

  it('will not follow a redirected recording directory', async () => {
    await fs.rmdir(slot.directory);
    const elsewhere = path.join(folder, 'unrelated');
    await fs.mkdir(elsewhere);
    await fs.writeFile(path.join(elsewhere, 'clip.mp4'), complete);
    await fs.symlink(elsewhere, slot.directory, 'junction');
    await expect(RecordingFile.open(slot)).rejects.toThrow('INVALID_RECORDING_DIRECTORY');
    await expect(discardRecording(slot)).rejects.toThrow('INVALID_RECORDING_DIRECTORY');
    expect(await fs.readFile(path.join(elsewhere, 'clip.mp4'))).toEqual(complete);
  });
});
