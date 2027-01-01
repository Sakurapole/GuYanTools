import { ref, shallowRef } from 'vue';
import type {
  MusicRemoteCollection,
  MusicRemoteCollectionDetail,
  MusicSong,
  MusicSourceCollectionKind,
  MusicSourceSection,
} from '@/contracts/music';
import {
  clearFavoritesCacheBySource,
  diffRemoteTrackList,
  peekFavoritesCache,
  readFavoritesCache,
  writeFavoritesCache,
  type RemoteFavoritesCacheEntry,
  type RemoteTrackDiff,
} from './remoteFavoritesCache';
import { musicError } from './useMusicPlayback';

export type RemoteQuickSection = Extract<
  MusicSourceSection,
  'favorites' | 'recent' | 'cloud' | 'daily' | 'heart'
>;

export interface RemoteSectionState {
  items: MusicRemoteCollection[];
  loading: boolean;
  error: string;
  needsAuth: boolean;
  loaded: boolean;
}

export interface FavoritesSyncUpdate {
  collection: MusicRemoteCollection;
  items: MusicSong[];
  fromCache: boolean;
  syncing: boolean;
  diff?: RemoteTrackDiff;
}

export interface LoadFavoritesWithCacheOptions {
  sourceId: string;
  accountId?: string;
  knownCollectionId?: string;
  knownCollection?: MusicRemoteCollection;
  preloadedCache?: RemoteFavoritesCacheEntry | null;
  force?: boolean;
  onUpdate: (update: FavoritesSyncUpdate) => void;
}

const PAGE_SIZE = 500;
const MAX_TRACKS = 5000;

function emptyState(): RemoteSectionState {
  return {
    items: [],
    loading: false,
    error: '',
    needsAuth: false,
    loaded: false,
  };
}

function isCollectionMetaChanged(
  prev: MusicRemoteCollection,
  next: MusicRemoteCollection
): boolean {
  return (
    prev.title !== next.title ||
    (prev.coverUrl ?? '') !== (next.coverUrl ?? '') ||
    (prev.description ?? '') !== (next.description ?? '') ||
    (prev.subtitle ?? '') !== (next.subtitle ?? '') ||
    (prev.trackCount ?? 0) !== (next.trackCount ?? 0)
  );
}

/**
 * Isolated store for remote music-source collections (e.g. NetEase Cloud Music).
 * Never merges with local GuYan playlists or imported local files.
 */
export function useRemoteMusicSource() {
  const sections = shallowRef<Record<string, RemoteSectionState>>({});
  const detailLoading = ref(false);
  const detailSyncing = ref(false);
  const detailError = ref('');
  const detailNeedsAuth = ref(false);
  const pendingSections = new Map<string, Promise<MusicRemoteCollection[]>>();
  let requestEpoch = 0;
  let syncingSource = '';
  let detailSeq = 0;

  function cancelDetail() {
    detailSeq++;
    syncingSource = '';
    detailLoading.value = false;
    detailSyncing.value = false;
  }

  function cacheKey(sourceId: string, section: MusicSourceSection) {
    return `${sourceId}:${section}`;
  }

  function getSection(sourceId: string, section: MusicSourceSection): RemoteSectionState {
    return sections.value[cacheKey(sourceId, section)] ?? emptyState();
  }

  function updateSection(
    sourceId: string,
    section: MusicSourceSection,
    next: Partial<RemoteSectionState>
  ) {
    const key = cacheKey(sourceId, section);
    const current = sections.value[key] ?? emptyState();
    sections.value = {
      ...sections.value,
      [key]: { ...current, ...next },
    };
  }

  async function loadSection(
    sourceId: string,
    section: MusicSourceSection,
    force = false
  ): Promise<MusicRemoteCollection[]> {
    const api = window.musicApi;
    if (!api || !sourceId || sourceId === 'guyan' || sourceId === 'local') return [];
    const existing = getSection(sourceId, section);
    const key = cacheKey(sourceId, section);
    const pending = pendingSections.get(key);
    if (pending) return pending;
    if (existing.loaded && !force && !existing.error) return existing.items;
    const task = fetchSection(api, sourceId, section);
    pendingSections.set(key, task);
    try {
      return await task;
    } finally {
      if (pendingSections.get(key) === task) pendingSections.delete(key);
    }
  }

  async function fetchSection(
    api: NonNullable<typeof window.musicApi>,
    sourceId: string,
    section: MusicSourceSection
  ) {
    const epoch = requestEpoch;
    updateSection(sourceId, section, { loading: true, error: '', needsAuth: false });
    try {
      const page = await api.listSourceCollections(sourceId, section, { limit: 60, offset: 0 });
      if (epoch !== requestEpoch) return [];
      updateSection(sourceId, section, {
        items: page.items,
        loading: false,
        error: '',
        needsAuth: false,
        loaded: true,
      });
      return page.items;
    } catch (cause) {
      if (epoch !== requestEpoch) return [];
      const rawMessage = cause instanceof Error ? cause.message : String(cause);
      const needsAuth = rawMessage.includes('auth-required');
      updateSection(sourceId, section, {
        items: [],
        loading: false,
        needsAuth,
        error: needsAuth ? '请先登录账号以同步数据' : musicError(cause),
        loaded: true,
      });
      return [];
    }
  }

  async function fetchAllCollectionTracks(
    sourceId: string,
    collectionId: string,
    kind: MusicSourceCollectionKind,
    onProgress?: (collection: MusicRemoteCollection, items: MusicSong[]) => void,
    isStale?: () => boolean,
    initial?: MusicRemoteCollectionDetail
  ): Promise<{ collection: MusicRemoteCollection; items: MusicSong[]; total: number } | null> {
    const api = window.musicApi;
    if (!api || !sourceId) return null;

    const seen = new Set<string>();
    const collected: MusicSong[] = [];
    let collection: MusicRemoteCollection | null = null;
    let total = 0;
    let offset = 0;

    // The provider cursor counts raw cloud records, including rows it cannot turn into songs.
    const maxPages = kind === 'cloud' ? 100 : MAX_TRACKS;
    for (let n = 0; n < maxPages && collected.length < MAX_TRACKS; n++) {
      const page =
        n === 0 && initial
          ? initial
          : await api.getSourceCollectionDetail(sourceId, collectionId, kind, {
              limit: PAGE_SIZE,
              offset,
            });
      if (isStale?.()) return null;
      if (!page) break;
      if (!collection) collection = page.collection;
      if (typeof page.total === 'number' && page.total > total) total = page.total;
      const nextOffset = page.nextOffset ?? offset + page.items.length;
      const before = collected.length;
      for (const song of page.items) {
        if (seen.has(song.ref)) continue;
        seen.add(song.ref);
        collected.push(song);
        if (collected.length >= MAX_TRACKS) break;
      }

      if (offset === 0 && page.hasMore && onProgress && collection) {
        onProgress(collection, [...collected]);
      }

      if (!page.hasMore || !Number.isSafeInteger(nextOffset) || nextOffset <= offset) break;
      if (collected.length === before && (kind !== 'cloud' || page.nextOffset === undefined)) break;
      offset = nextOffset;
    }

    if (!collection) return null;
    return {
      collection: { ...collection, trackCount: total || collected.length },
      items: collected,
      total: total || collected.length,
    };
  }

  async function loadDetail(
    sourceId: string,
    collectionId: string,
    kind: MusicSourceCollectionKind,
    onProgress?: (collection: MusicRemoteCollection, items: MusicSong[]) => void,
    initial?: MusicRemoteCollection
  ): Promise<MusicRemoteCollectionDetail | null> {
    const api = window.musicApi;
    if (!api || !sourceId) return null;
    cancelDetail();
    const seq = detailSeq;
    const epoch = requestEpoch;
    const stale = () => seq !== detailSeq || epoch !== requestEpoch;
    detailLoading.value = true;
    detailError.value = '';
    detailNeedsAuth.value = false;
    try {
      if (kind === 'playlist' || kind === 'cloud' || kind === 'daily') {
        const firstPage =
          initial?.items && initial.itemsNextOffset !== undefined
            ? {
                collection: initial,
                items: initial.items,
                total: initial.trackCount,
                nextOffset: initial.itemsNextOffset ?? undefined,
                hasMore: initial.itemsNextOffset !== null,
              }
            : undefined;
        return await fetchAllCollectionTracks(
          sourceId,
          collectionId,
          kind,
          onProgress,
          stale,
          firstPage
        );
      }
      const detail = await api.getSourceCollectionDetail(sourceId, collectionId, kind, {
        limit: PAGE_SIZE,
        offset: 0,
      });
      return stale() ? null : detail;
    } catch (cause) {
      if (stale()) return null;
      const rawMessage = cause instanceof Error ? cause.message : String(cause);
      detailNeedsAuth.value = rawMessage.includes('auth-required');
      detailError.value = detailNeedsAuth.value ? '请先登录账号以查看详情' : musicError(cause);
      return null;
    } finally {
      if (!stale()) detailLoading.value = false;
    }
  }

  async function loadFavoritesWithCache(
    options: LoadFavoritesWithCacheOptions
  ): Promise<{ collection: MusicRemoteCollection; items: MusicSong[]; fromCache: boolean } | null> {
    const { sourceId, accountId, force = false, onUpdate } = options;
    const api = window.musicApi;
    if (!api || !sourceId || sourceId === 'guyan' || sourceId === 'local') return null;

    const seq = ++detailSeq;
    syncingSource = sourceId;
    const epoch = requestEpoch;
    const isStale = () => seq !== detailSeq || epoch !== requestEpoch;
    const accountKey = accountId || 'default';

    detailError.value = '';
    detailNeedsAuth.value = false;

    const syncCached =
      options.preloadedCache !== undefined
        ? options.preloadedCache
        : peekFavoritesCache(sourceId, accountKey);
    if (syncCached) {
      detailLoading.value = false;
      detailSyncing.value = true;
    } else {
      detailLoading.value = true;
      detailSyncing.value = true;
    }

    const cached =
      options.preloadedCache !== undefined
        ? options.preloadedCache
        : await readFavoritesCache(sourceId, accountKey);
    if (isStale()) return null;

    if (cached) {
      detailLoading.value = false;
      detailSyncing.value = true;
      onUpdate({
        collection: cached.collection,
        items: cached.items,
        fromCache: true,
        syncing: true,
      });
    } else {
      detailLoading.value = true;
      detailSyncing.value = true;
    }

    try {
      let collectionId = options.knownCollectionId || cached?.collection.id;
      let fallbackCollection = options.knownCollection || cached?.collection;

      if (!collectionId) {
        const favList = await loadSection(sourceId, 'favorites', force);
        if (isStale()) return null;
        const first = favList[0];
        if (!first) {
          if (!cached) {
            const secState = getSection(sourceId, 'favorites');
            if (secState.needsAuth) {
              detailNeedsAuth.value = true;
              detailError.value = secState.error || '请先登录账号以查看详情';
            }
          }
          return cached
            ? { collection: cached.collection, items: cached.items, fromCache: true }
            : null;
        }
        collectionId = first.id;
        fallbackCollection = first;
      }

      const remote = await fetchAllCollectionTracks(
        sourceId,
        collectionId,
        'favorites',
        (col, partialItems) => {
          if (isStale() || cached) return;
          detailLoading.value = false;
          onUpdate({
            collection: fallbackCollection ? { ...fallbackCollection, ...col } : col,
            items: partialItems,
            fromCache: false,
            syncing: true,
          });
        },
        isStale
      );

      if (isStale()) return null;
      if (!remote) {
        if (cached) {
          onUpdate({
            collection: cached.collection,
            items: cached.items,
            fromCache: true,
            syncing: false,
          });
          return { collection: cached.collection, items: cached.items, fromCache: true };
        }
        return null;
      }

      if (cached) {
        const trackDiff = diffRemoteTrackList(cached.items, remote.items);
        const metaChanged = isCollectionMetaChanged(cached.collection, remote.collection);
        const diff: RemoteTrackDiff = {
          ...trackDiff,
          metadataChanged: trackDiff.metadataChanged || metaChanged,
          changed: trackDiff.changed || metaChanged,
        };
        if (diff.changed) {
          await writeFavoritesCache({
            sourceId,
            accountKey,
            collection: remote.collection,
            items: remote.items,
            total: remote.total,
            updatedAt: Date.now(),
          });
          if (isStale()) return null;
          onUpdate({
            collection: remote.collection,
            items: remote.items,
            fromCache: false,
            syncing: false,
            diff,
          });
          return { collection: remote.collection, items: remote.items, fromCache: false };
        }

        await writeFavoritesCache({
          sourceId,
          accountKey,
          collection: cached.collection,
          items: cached.items,
          total: cached.total,
          updatedAt: Date.now(),
        });
        if (isStale()) return null;
        onUpdate({
          collection: cached.collection,
          items: cached.items,
          fromCache: true,
          syncing: false,
          diff,
        });
        return { collection: cached.collection, items: cached.items, fromCache: true };
      }

      await writeFavoritesCache({
        sourceId,
        accountKey,
        collection: remote.collection,
        items: remote.items,
        total: remote.total,
        updatedAt: Date.now(),
      });
      if (isStale()) return null;
      onUpdate({
        collection: remote.collection,
        items: remote.items,
        fromCache: false,
        syncing: false,
      });
      return { collection: remote.collection, items: remote.items, fromCache: false };
    } catch (cause) {
      if (isStale()) return null;
      if (cached) {
        onUpdate({
          collection: cached.collection,
          items: cached.items,
          fromCache: true,
          syncing: false,
        });
        return { collection: cached.collection, items: cached.items, fromCache: true };
      }
      const rawMessage = cause instanceof Error ? cause.message : String(cause);
      detailNeedsAuth.value = rawMessage.includes('auth-required');
      detailError.value = detailNeedsAuth.value ? '请先登录账号以查看详情' : musicError(cause);
      return null;
    } finally {
      if (!isStale()) {
        syncingSource = '';
        detailLoading.value = false;
        detailSyncing.value = false;
      }
    }
  }

  async function updateFavorite(song: MusicSong, accountKey: string, liked: boolean) {
    const { sourceId } = song;
    const epoch = requestEpoch;
    if (syncingSource === sourceId) cancelDetail();
    const cached =
      peekFavoritesCache(sourceId, accountKey) ?? (await readFavoritesCache(sourceId, accountKey));
    if (!cached || epoch !== requestEpoch) return;
    const present = cached.items.some((item) => item.ref === song.ref);
    if (present === liked) return;
    const items = liked
      ? [song, ...cached.items]
      : cached.items.filter((item) => item.ref !== song.ref);
    const total = cached.total + (liked ? 1 : -1);
    await writeFavoritesCache({
      ...cached,
      items,
      total,
      collection: { ...cached.collection, trackCount: total },
      updatedAt: Date.now(),
    });
  }

  function clearAccountData(sourceId: string) {
    pendingSections.clear();
    requestEpoch++;
    cancelDetail();
    void clearFavoritesCacheBySource(sourceId);
    const next: Record<string, RemoteSectionState> = {};
    for (const [key, state] of Object.entries(sections.value)) {
      if (key.startsWith(`${sourceId}:`)) {
        const sec = key.slice(sourceId.length + 1);
        // Preserve public catalog entries when clearing account-bound caches.
        if (sec === 'explore') next[key] = state;
      } else {
        next[key] = state;
      }
    }
    sections.value = next;
  }

  function resetAll(sourceId?: string) {
    pendingSections.clear();
    requestEpoch++;
    cancelDetail();
    if (!sourceId) {
      const sourceIds = new Set(Object.keys(sections.value).map((key) => key.split(':')[0]));
      for (const id of sourceIds) {
        if (id) void clearFavoritesCacheBySource(id);
      }
      sections.value = {};
      return;
    }
    void clearFavoritesCacheBySource(sourceId);
    const next: Record<string, RemoteSectionState> = {};
    for (const [key, state] of Object.entries(sections.value)) {
      if (!key.startsWith(`${sourceId}:`)) next[key] = state;
    }
    sections.value = next;
  }

  return {
    sections,
    detailLoading,
    detailSyncing,
    detailError,
    detailNeedsAuth,
    getSection,
    loadSection,
    loadDetail,
    cancelDetail,
    loadFavoritesWithCache,
    updateFavorite,
    clearAccountData,
    resetAll,
  };
}
