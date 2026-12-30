import { describe, expect, it } from 'vitest';
import type {
  MusicAudioDescriptor,
  MusicAudioQuality,
  MusicLyrics,
  MusicPage,
  MusicSourceSong,
} from '@/contracts/music';
import { MusicSourceRegistry, normalizeMusicSourceSong } from './music_source_registry';

const source = {
  id: 'netease',
  displayName: '网易云音乐',
  capabilities: ['search', 'songs', 'playback.audio', 'lyrics'] as const,
  search: async (): Promise<MusicPage<MusicSourceSong>> => ({ items: [], hasMore: false }),
  getSong: async (_sourceSongId: string): Promise<MusicSourceSong | null> => null,
  getAudioSource: async (
    _song: MusicSourceSong,
    _quality: MusicAudioQuality
  ): Promise<MusicAudioDescriptor | null> => null,
  getLyrics: async (_song: MusicSourceSong): Promise<MusicLyrics | null> => null,
};

describe('MusicSourceRegistry', () => {
  it('registers, lists and unregisters sources with lifecycle events', () => {
    const registry = new MusicSourceRegistry();
    const events: boolean[] = [];
    const off = registry.onAvailabilityChanged((event) => events.push(event.available));
    const handle = registry.register(source);
    expect(registry.list().map((item) => item.id)).toEqual(['netease']);
    handle.unregister();
    handle.unregister();
    off();
    expect(registry.list()).toEqual([]);
    expect(events).toEqual([true, false]);
  });

  it('rejects conflicts and incomplete capability declarations', () => {
    const registry = new MusicSourceRegistry();
    registry.register(source);
    expect(() => registry.register(source)).toThrow('MUSIC_SOURCE_CONFLICT');
    expect(() =>
      registry.register({
        id: 'broken',
        displayName: 'Broken',
        capabilities: ['playback.audio'],
      })
    ).toThrow('MUSIC_SOURCE_AUDIO_MISSING');
  });

  it('does not let an observer break registration', () => {
    const registry = new MusicSourceRegistry();
    registry.onAvailabilityChanged(() => {
      throw new Error('observer failed');
    });
    expect(() => registry.register(source)).not.toThrow();
  });

  it('assigns a stable host reference without mutating the source DTO', () => {
    const sourceSong = {
      sourceId: 'netease',
      sourceSongId: '123',
      title: 'Test',
      artists: [{ name: 'Artist' }],
    } as MusicSourceSong;
    const normalized = normalizeMusicSourceSong(sourceSong);
    expect(normalized.ref).toBe('netease:123');
    expect(normalized.availability).toBe('unknown');
    expect(sourceSong).not.toHaveProperty('ref');
  });
});
