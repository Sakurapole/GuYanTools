import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { clipboardPlatformAdapter } from '@/main/multi-device-clipboard/clipboard_platform_adapter';
import { readClipboardImage, readClipboardMimeText } from './clipboard_api';

vi.mock('electron', () => ({
  clipboard: {},
  nativeImage: {
    createFromBuffer: (bytes: Buffer) => ({ isEmpty: () => bytes.toString() !== 'bitmap' }),
  },
}));

function item(entries: Record<string, string | Error>) {
  return {
    types: Object.keys(entries),
    getType: vi.fn(async (type: string) => {
      const data = entries[type];
      if (data instanceof Error) throw data;
      return new Blob([data], { type });
    }),
  } as unknown as Electron.ClipboardItem;
}

describe('Electron clipboard items', () => {
  it('reads only the requested representation and preserves Unicode and empty strings', async () => {
    const entry = item({ 'text/html': '<b>你好</b>', 'text/plain': '' });
    expect(await readClipboardMimeText([entry], 'text/plain')).toBe('');
    expect(entry.getType).toHaveBeenCalledTimes(1);
    expect(await readClipboardMimeText([entry], 'text/html')).toBe('<b>你好</b>');
    expect(await readClipboardMimeText([entry], 'text/rtf')).toBeNull();
  });

  it('keeps reading when a lazy representation becomes unavailable', async () => {
    const stale = item({ 'text/plain': new Error('changed') });
    const text = item({ 'text/plain': '第二项' });
    expect(await readClipboardMimeText([stale, text], 'text/plain')).toBe('第二项');
  });

  it('prefers PNG and falls back to another decodable representation', async () => {
    const image = item({ 'image/jpeg': 'bitmap', 'image/png': 'invalid' });
    expect(await readClipboardImage([image])).not.toBeNull();
    expect(image.getType).toHaveBeenNthCalledWith(1, 'image/png');
    expect(image.getType).toHaveBeenNthCalledWith(2, 'image/jpeg');
  });

  it('resolves copied files from a URI list without re-reading the OS clipboard', async () => {
    const url = import.meta.url;
    const files = item({ 'text/uri-list': ['# comment', url, url, ''].join('\r\n') });
    expect(await clipboardPlatformAdapter.readFilePaths([files])).toEqual([fileURLToPath(url)]);
    expect(await clipboardPlatformAdapter.readFilePaths([])).toEqual([]);
  });
});
