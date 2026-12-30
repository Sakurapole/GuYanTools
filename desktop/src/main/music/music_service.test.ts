import { describe, expect, it, vi } from 'vitest';
import type { MusicPage, MusicSourceSong } from '@/contracts/music';
import { MusicService } from './music_service';
import { MusicSourceRegistry } from './music_source_registry';

const song = (id: string): MusicSourceSong => ({
  sourceId: 'netease',
  sourceSongId: id,
  title: 'Song ' + id,
  artists: [{ name: 'Artist' }],
  availability: 'playable',
});

describe('MusicService', () => {
  it('normalizes source search results before they enter the host queue', async () => {
    const registry = new MusicSourceRegistry();
    registry.register({
      id: 'netease',
      displayName: '网易云音乐',
      capabilities: ['search'],
      search: async (): Promise<MusicPage<MusicSourceSong>> => ({
        items: [song('1')],
        hasMore: false,
      }),
    });
    const service = new MusicService(registry);
    const result = await service.search('netease', 'Song');
    expect(result.items[0].ref).toBe('netease:1');
    expect(result.items[0].availability).toBe('playable');
  });

  it('fails closed when a source capability is missing', async () => {
    const registry = new MusicSourceRegistry();
    registry.register({
      id: 'netease',
      displayName: '网易云音乐',
      capabilities: ['search'],
      search: async () => ({ items: [], hasMore: false }),
    });
    const service = new MusicService(registry);
    await expect(service.getLyrics({ ...song('1'), ref: 'netease:1' })).rejects.toThrow(
      'MUSIC_SOURCE_LYRICS_UNSUPPORTED'
    );
  });

  it('routes writes by song source, rejects mismatched references and strips host refs', async () => {
    const registry = new MusicSourceRegistry();
    const mutateCollection = vi.fn(async (): Promise<void> => {});
    registry.register({
      id: 'netease',
      displayName: '网易云音乐',
      capabilities: ['mutations'],
      getFavoriteState: async (id) => id === '1',
      mutateCollection,
    });
    const service = new MusicService(registry);
    const track = { ...song('1'), ref: 'netease:1' };
    const change = { action: 'addToPlaylist', playlistId: '42' } as const;
    await service.mutateCollection(track, change);
    expect(mutateCollection).toHaveBeenCalledWith(song('1'), change);
    await expect(service.getFavoriteState('netease', '1')).resolves.toBe(true);
    await expect(service.mutateCollection({ ...track, ref: 'qqmusic:1' }, change)).rejects.toThrow(
      'MUSIC_SOURCE_SONG_INVALID'
    );
    registry.register({ id: 'read-only', displayName: 'Read only', capabilities: ['library'] });
    await expect(
      service.mutateCollection({ ...track, sourceId: 'read-only', ref: 'read-only:1' }, change)
    ).rejects.toThrow('MUSIC_SOURCE_MUTATIONS_UNSUPPORTED');
    expect(mutateCollection).toHaveBeenCalledTimes(1);
  });

  it('normalizes remote collections and collection detail tracks with host refs', async () => {
    const registry = new MusicSourceRegistry();
    registry.register({
      id: 'netease',
      displayName: '网易云音乐',
      capabilities: ['library', 'catalog', 'recommendations'],
      listCollections: async () => ({
        items: [
          {
            id: '100',
            sourceId: 'netease',
            kind: 'playlist',
            title: 'Remote Mix',
            items: [song('1')],
          },
          {
            id: '200',
            sourceId: 'other',
            kind: 'playlist',
            title: 'Ignored Foreign Source',
          },
        ],
        hasMore: false,
      }),
      getCollectionDetail: async () => ({
        collection: {
          id: '100',
          sourceId: 'netease',
          kind: 'playlist',
          title: 'Remote Mix',
        },
        items: [song('1'), song('2')],
        hasMore: false,
        total: 2,
      }),
    });

    const service = new MusicService(registry);
    const list = await service.listCollections('netease', 'playlists');
    expect(list.items).toHaveLength(1);
    expect(list.items[0].items?.[0].ref).toBe('netease:1');

    const detail = await service.getCollectionDetail('netease', '100', 'playlist');
    expect(detail?.items.map((item) => item.ref)).toEqual(['netease:1', 'netease:2']);
  });
});
