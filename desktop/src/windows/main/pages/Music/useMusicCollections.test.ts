import { describe, expect, it } from 'vitest';
import type { MusicSong } from '@/contracts/music';
import { importPlaylistText } from './useMusicCollections';

function track(title: string, id: string): MusicSong {
  return {
    ref: 'local:' + id,
    sourceId: 'local',
    sourceSongId: id,
    title,
    artists: [],
    availability: 'playable',
  };
}

describe('music playlist import', () => {
  it('matches selected tracks in playlist order and ignores metadata and duplicates', () => {
    const first = track('晨雾', 'a');
    const second = track('Sunset', 'b');
    const text =
      '\ufeff#EXTM3U\r\n#EXTINF:5,Song\r\nfolder/sunset.FLAC\r\nD:\\Music\\晨雾.mp3\r\nSunset.flac';
    expect(importPlaylistText(text, [first, second])).toEqual({
      items: [second, first],
      skipped: 0,
    });
  });

  it('skips unknown paths, remote URLs and ambiguous local titles', () => {
    const files = [track('One', 'a'), track('one', 'b'), track('two', 'c')];
    const text = 'one.mp3\nabsent.wav\nhttps://example.invalid/two.ogg';
    expect(importPlaylistText(text, files)).toEqual({ items: [], skipped: 3 });
  });
});
