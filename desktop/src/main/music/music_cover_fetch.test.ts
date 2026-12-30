import { describe, expect, it, vi } from 'vitest';
import { MusicCoverFetcher } from './music_cover_fetch';

const TINY_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe('MusicCoverFetcher', () => {
  it('fetches, validates magic bytes, caches, and deduplicates cover image requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      headers: { 'content-type': 'image/png' },
      body: TINY_PNG.toString('base64'),
      finalUrl: 'https://p1.music.126.net/demo/cover.png',
    });
    const fetcher = new MusicCoverFetcher({ fetch: fetchMock });

    const [first, second] = await Promise.all([
      fetcher.readDataUrl('https://p1.music.126.net/demo/cover.png'),
      fetcher.readDataUrl('https://p1.music.126.net/demo/cover.png'),
    ]);

    expect(first).toBe(`data:image/png;base64,${TINY_PNG.toString('base64')}`);
    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const third = await fetcher.readDataUrl('https://p1.music.126.net/demo/cover.png');
    expect(third).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects non-http URLs, non-image payloads, and error responses safely', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        headers: { 'content-type': 'image/png' },
        body: Buffer.from('<html>not an image</html>').toString('base64'),
        finalUrl: 'https://cdn.example.com/fake.png',
      })
      .mockResolvedValueOnce({
        status: 404,
        headers: { 'content-type': 'image/jpeg' },
        body: TINY_JPEG.toString('base64'),
        finalUrl: 'https://cdn.example.com/missing.jpg',
      });
    const fetcher = new MusicCoverFetcher({ fetch: fetchMock });

    expect(await fetcher.readDataUrl('file:///etc/passwd')).toBeNull();
    expect(await fetcher.readDataUrl('javascript:alert(1)')).toBeNull();
    expect(await fetcher.readDataUrl('not a url')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    expect(await fetcher.readDataUrl('https://cdn.example.com/fake.png')).toBeNull();
    expect(await fetcher.readDataUrl('https://cdn.example.com/missing.jpg')).toBeNull();
  });
});
