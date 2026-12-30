// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MusicRemoteCollection,
  MusicRemoteCollectionDetail,
  MusicSong,
} from '@/contracts/music';
import {
  clearFavoritesCacheBySource,
  diffRemoteTrackList,
  peekFavoritesCache,
  readFavoritesCache,
  writeFavoritesCache,
} from './remoteFavoritesCache';
import { useRemoteMusicSource, type FavoritesSyncUpdate } from './useRemoteMusicSource';

function makeSong(id: string, title = `Song ${id}`, overrides: Partial<MusicSong> = {}): MusicSong {
  return {
    ref: `netease:${id}`,
    sourceId: 'netease',
    sourceSongId: id,
    title,
    artists: [{ name: 'Artist' }],
    durationMs: 180_000,
    coverUrl: `https://p1.music.126.net/${id}.jpg`,
    availability: 'playable',
    ...overrides,
  };
}

function makeCollection(overrides: Partial<MusicRemoteCollection> = {}): MusicRemoteCollection {
  return {
    id: 'fav-100',
    sourceId: 'netease',
    kind: 'favorites',
    title: '我喜欢的音乐',
    subtitle: 'Tester',
    trackCount: 2,
    ...overrides,
  };
}

beforeEach(async () => {
  await clearFavoritesCacheBySource('netease');
  await clearFavoritesCacheBySource('other');
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as { musicApi?: unknown }).musicApi;
});

describe('remoteFavoritesCache', () => {
  it('detects unchanged, added, removed, reordered, and metadata changes accurately', () => {
    const a = makeSong('1', 'Alpha');
    const b = makeSong('2', 'Beta');
    const c = makeSong('3', 'Gamma');

    expect(diffRemoteTrackList([a, b], [a, b])).toEqual({
      changed: false,
      added: [],
      removedRefs: [],
      reordered: false,
      metadataChanged: false,
    });

    const withAddedFront = diffRemoteTrackList([a, b], [c, a, b]);
    expect(withAddedFront.changed).toBe(true);
    expect(withAddedFront.added.map((s) => s.ref)).toEqual(['netease:3']);
    expect(withAddedFront.removedRefs).toEqual([]);
    expect(withAddedFront.reordered).toBe(false);

    const withRemoved = diffRemoteTrackList([a, b], [a]);
    expect(withRemoved.changed).toBe(true);
    expect(withRemoved.removedRefs).toEqual(['netease:2']);

    const reordered = diffRemoteTrackList([a, b], [b, a]);
    expect(reordered.changed).toBe(true);
    expect(reordered.reordered).toBe(true);

    const metaChanged = diffRemoteTrackList([a, b], [makeSong('1', 'Alpha Remix'), b]);
    expect(metaChanged.changed).toBe(true);
    expect(metaChanged.metadataChanged).toBe(true);
  });

  it('stores entries with memory fallback and clears by sourceId only', async () => {
    const fav = makeCollection();
    await writeFavoritesCache({
      sourceId: 'netease',
      accountKey: 'u1',
      collection: fav,
      items: [makeSong('1')],
      total: 1,
      updatedAt: 1000,
    });
    await writeFavoritesCache({
      sourceId: 'other',
      accountKey: 'u1',
      collection: { ...fav, sourceId: 'other' },
      items: [makeSong('2')],
      total: 1,
      updatedAt: 1000,
    });

    expect(peekFavoritesCache('netease', 'u1')?.items.map((s) => s.ref)).toEqual(['netease:1']);
    expect((await readFavoritesCache('netease', 'u1'))?.items.map((s) => s.ref)).toEqual([
      'netease:1',
    ]);
    expect(peekFavoritesCache('netease', 'u2')).toBeNull();
    expect(await readFavoritesCache('netease', 'u2')).toBeNull();

    await clearFavoritesCacheBySource('netease');
    expect(peekFavoritesCache('netease', 'u1')).toBeNull();
    expect(await readFavoritesCache('netease', 'u1')).toBeNull();
    expect((await readFavoritesCache('other', 'u1'))?.items).toHaveLength(1);
  });
});

describe('useRemoteMusicSource loadFavoritesWithCache', () => {
  it('loads beyond a single playlist page and stops if the provider repeats a page', async () => {
    const getSourceCollectionDetail = vi
      .fn()
      .mockResolvedValueOnce({
        collection: makeCollection(),
        items: [makeSong('1')],
        hasMore: true,
      })
      .mockResolvedValue({ collection: makeCollection(), items: [makeSong('2')], hasMore: true });
    Object.assign(window, { musicApi: { getSourceCollectionDetail } });
    const result = await useRemoteMusicSource().loadDetail('netease', '100', 'playlist');
    expect(result?.items.map((item) => item.ref)).toEqual(['netease:1', 'netease:2']);
    expect(getSourceCollectionDetail).toHaveBeenCalledTimes(3);
  });

  it('patches confirmed favorites only in the correct account cache', async () => {
    const store = useRemoteMusicSource();
    for (const accountKey of ['one', 'two']) {
      await writeFavoritesCache({
        sourceId: 'netease',
        accountKey,
        collection: makeCollection(),
        items: [makeSong('1')],
        total: 1,
        updatedAt: 0,
      });
    }
    await store.updateFavorite(makeSong('2'), 'one', true);
    await store.updateFavorite(makeSong('1'), 'one', false);
    expect(peekFavoritesCache('netease', 'one')?.items.map((item) => item.ref)).toEqual([
      'netease:2',
    ]);
    expect(peekFavoritesCache('netease', 'two')?.items.map((item) => item.ref)).toEqual([
      'netease:1',
    ]);
  });

  it('fetches all pages on cold load, serves cached full list immediately, then diffs updates', async () => {
    const page1 = [makeSong('1'), makeSong('2')];
    const page2 = [makeSong('3')];
    let remoteTracks = [...page1, ...page2];

    const listSourceCollections = vi.fn(async () => ({
      items: [makeCollection({ trackCount: remoteTracks.length })],
      hasMore: false,
    }));
    const getSourceCollectionDetail = vi.fn(
      async (
        _sourceId: string,
        _collectionId: string,
        _kind: string,
        page?: { limit: number; offset: number }
      ): Promise<MusicRemoteCollectionDetail> => {
        const offset = page?.offset ?? 0;
        if (offset === 0) {
          return {
            collection: makeCollection({ trackCount: remoteTracks.length }),
            items: remoteTracks.slice(0, 2),
            hasMore: remoteTracks.length > 2,
            total: remoteTracks.length,
          };
        }
        return {
          collection: makeCollection({ trackCount: remoteTracks.length }),
          items: remoteTracks.slice(offset),
          hasMore: false,
          total: remoteTracks.length,
        };
      }
    );

    Object.assign(window, {
      musicApi: { listSourceCollections, getSourceCollectionDetail },
    });

    const store = useRemoteMusicSource();

    const coldUpdates: FavoritesSyncUpdate[] = [];
    const coldPromise = store.loadFavoritesWithCache({
      sourceId: 'netease',
      accountId: 'acc-1',
      onUpdate: (update) => coldUpdates.push(update),
    });
    expect(store.detailLoading.value).toBe(true);
    expect(store.detailSyncing.value).toBe(true);
    await coldPromise;

    expect(coldUpdates).toHaveLength(2);
    expect(coldUpdates[0].fromCache).toBe(false);
    expect(coldUpdates[0].syncing).toBe(true);
    expect(coldUpdates[0].items.map((s) => s.ref)).toEqual(['netease:1', 'netease:2']);
    expect(coldUpdates[1].fromCache).toBe(false);
    expect(coldUpdates[1].syncing).toBe(false);
    expect(coldUpdates[1].items.map((s) => s.ref)).toEqual(['netease:1', 'netease:2', 'netease:3']);

    const preloaded = peekFavoritesCache('netease', 'acc-1');
    expect(preloaded).not.toBeNull();
    const unchangedUpdates: FavoritesSyncUpdate[] = [];
    const cachedPromise = store.loadFavoritesWithCache({
      sourceId: 'netease',
      accountId: 'acc-1',
      preloadedCache: preloaded,
      onUpdate: (update) => unchangedUpdates.push(update),
    });
    expect(store.detailLoading.value).toBe(false);
    expect(store.detailSyncing.value).toBe(true);
    await cachedPromise;

    expect(unchangedUpdates).toHaveLength(2);
    expect(unchangedUpdates[0].fromCache).toBe(true);
    expect(unchangedUpdates[0].syncing).toBe(true);
    expect(unchangedUpdates[0].items).toHaveLength(3);
    expect(unchangedUpdates[1].fromCache).toBe(true);
    expect(unchangedUpdates[1].syncing).toBe(false);
    expect(unchangedUpdates[1].diff?.changed).toBe(false);
    expect(unchangedUpdates[1].items).toBe(unchangedUpdates[0].items);

    remoteTracks = [makeSong('4'), ...remoteTracks];
    const changedUpdates: FavoritesSyncUpdate[] = [];
    await store.loadFavoritesWithCache({
      sourceId: 'netease',
      accountId: 'acc-1',
      onUpdate: (update) => changedUpdates.push(update),
    });

    expect(changedUpdates[0].fromCache).toBe(true);
    expect(changedUpdates[0].items).toHaveLength(3);
    expect(changedUpdates[1].fromCache).toBe(false);
    expect(changedUpdates[1].syncing).toBe(false);
    expect(changedUpdates[1].diff?.changed).toBe(true);
    expect(changedUpdates[1].diff?.added.map((s) => s.ref)).toEqual(['netease:4']);
    expect(changedUpdates[1].items.map((s) => s.ref)).toEqual([
      'netease:4',
      'netease:1',
      'netease:2',
      'netease:3',
    ]);

    store.clearAccountData('netease');
    await Promise.resolve();
    expect(await readFavoritesCache('netease', 'acc-1')).toBeNull();
  });
});
