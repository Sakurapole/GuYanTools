import type { MusicRemoteCollection, MusicSong } from '@/contracts/music';

export interface RemoteFavoritesCacheEntry {
  key: string;
  sourceId: string;
  accountKey: string;
  collection: MusicRemoteCollection;
  items: MusicSong[];
  total: number;
  updatedAt: number;
}

export interface RemoteTrackDiff {
  changed: boolean;
  added: MusicSong[];
  removedRefs: string[];
  reordered: boolean;
  metadataChanged: boolean;
}

const DB_NAME = 'guyan-music-remote-cache-v1';
const DB_VERSION = 1;
const STORE_NAME = 'favorites';

const memoryStore = new Map<string, RemoteFavoritesCacheEntry>();
let dbPromise: Promise<IDBDatabase | null> | undefined;

export function buildFavoritesCacheKey(sourceId: string, accountKey?: string) {
  return `${sourceId}:${accountKey || 'default'}`;
}

function toPlainSong(song: MusicSong): MusicSong {
  const plain: MusicSong = {
    ref: song.ref,
    sourceId: song.sourceId,
    sourceSongId: song.sourceSongId,
    title: song.title,
    artists: Array.isArray(song.artists)
      ? song.artists.map((artist) => ({
          ...(artist.id !== undefined ? { id: artist.id } : {}),
          name: artist.name,
        }))
      : [],
    availability: song.availability,
  };
  if (song.publicId !== undefined) plain.publicId = song.publicId;
  if (song.album) {
    plain.album = {
      ...(song.album.id !== undefined ? { id: song.album.id } : {}),
      name: song.album.name,
      ...(song.album.coverUrl !== undefined ? { coverUrl: song.album.coverUrl } : {}),
    };
  }
  if (song.durationMs !== undefined) plain.durationMs = song.durationMs;
  if (song.coverUrl !== undefined) plain.coverUrl = song.coverUrl;
  if (song.availabilityReason !== undefined) plain.availabilityReason = song.availabilityReason;
  if (song.lyricIds) plain.lyricIds = { ...song.lyricIds };
  if (song.sourceData) {
    plain.sourceData = JSON.parse(JSON.stringify(song.sourceData)) as MusicSong['sourceData'];
  }
  return plain;
}

function toPlainCollection(collection: MusicRemoteCollection): MusicRemoteCollection {
  return {
    id: collection.id,
    sourceId: collection.sourceId,
    kind: collection.kind,
    title: collection.title,
    ...(collection.subtitle !== undefined ? { subtitle: collection.subtitle } : {}),
    ...(collection.description !== undefined ? { description: collection.description } : {}),
    ...(collection.coverUrl !== undefined ? { coverUrl: collection.coverUrl } : {}),
    ...(collection.trackCount !== undefined ? { trackCount: collection.trackCount } : {}),
    ...(collection.creator !== undefined ? { creator: collection.creator } : {}),
    ...(Array.isArray(collection.tags) ? { tags: [...collection.tags] } : {}),
  };
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export function peekFavoritesCache(
  sourceId: string,
  accountKey?: string
): RemoteFavoritesCacheEntry | null {
  return memoryStore.get(buildFavoritesCacheKey(sourceId, accountKey)) ?? null;
}

export async function readFavoritesCache(
  sourceId: string,
  accountKey?: string
): Promise<RemoteFavoritesCacheEntry | null> {
  const key = buildFavoritesCacheKey(sourceId, accountKey);
  const db = await openCacheDb();
  if (!db) {
    return memoryStore.get(key) ?? null;
  }
  return new Promise<RemoteFavoritesCacheEntry | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        const entry = (req.result as RemoteFavoritesCacheEntry | undefined) ?? null;
        if (entry) memoryStore.set(key, entry);
        resolve(entry);
      };
      req.onerror = () => resolve(memoryStore.get(key) ?? null);
    } catch {
      resolve(memoryStore.get(key) ?? null);
    }
  });
}

export async function writeFavoritesCache(
  entry: Omit<RemoteFavoritesCacheEntry, 'key'>
): Promise<void> {
  const key = buildFavoritesCacheKey(entry.sourceId, entry.accountKey);
  const plainEntry: RemoteFavoritesCacheEntry = {
    key,
    sourceId: entry.sourceId,
    accountKey: entry.accountKey || 'default',
    collection: toPlainCollection(entry.collection),
    items: entry.items.map(toPlainSong),
    total: entry.total,
    updatedAt: entry.updatedAt,
  };
  // Mirror synchronously so subsequent opens avoid an IndexedDB await before showing cached tracks.
  memoryStore.set(key, plainEntry);
  const db = await openCacheDb();
  if (!db) {
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(plainEntry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearFavoritesCacheBySource(sourceId: string): Promise<void> {
  const prefix = `${sourceId}:`;
  for (const key of memoryStore.keys()) {
    if (key.startsWith(prefix)) memoryStore.delete(key);
  }
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const entryKey = String(cursor.key);
        if (entryKey.startsWith(prefix)) cursor.delete();
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function artistSignature(song: MusicSong): string {
  return song.artists.map((artist) => artist.name).join('\u0001');
}

function isTrackMetadataChanged(prev: MusicSong, next: MusicSong): boolean {
  return (
    prev.title !== next.title ||
    (prev.coverUrl ?? '') !== (next.coverUrl ?? '') ||
    prev.availability !== next.availability ||
    (prev.durationMs ?? 0) !== (next.durationMs ?? 0) ||
    artistSignature(prev) !== artistSignature(next)
  );
}

export function diffRemoteTrackList(
  cached: readonly MusicSong[],
  remote: readonly MusicSong[]
): RemoteTrackDiff {
  const cachedByRef = new Map(cached.map((song) => [song.ref, song]));
  const remoteRefs = new Set(remote.map((song) => song.ref));

  const added: MusicSong[] = [];
  let metadataChanged = false;
  for (const song of remote) {
    const prev = cachedByRef.get(song.ref);
    if (!prev) {
      added.push(song);
    } else if (!metadataChanged && isTrackMetadataChanged(prev, song)) {
      metadataChanged = true;
    }
  }

  const removedRefs: string[] = [];
  for (const song of cached) {
    if (!remoteRefs.has(song.ref)) removedRefs.push(song.ref);
  }

  const cachedCommon: string[] = [];
  for (const song of cached) {
    if (remoteRefs.has(song.ref)) cachedCommon.push(song.ref);
  }
  const remoteCommon: string[] = [];
  for (const song of remote) {
    if (cachedByRef.has(song.ref)) remoteCommon.push(song.ref);
  }
  let reordered = false;
  for (let i = 0; i < cachedCommon.length; i++) {
    if (cachedCommon[i] !== remoteCommon[i]) {
      reordered = true;
      break;
    }
  }

  return {
    changed: added.length > 0 || removedRefs.length > 0 || reordered || metadataChanged,
    added,
    removedRefs,
    reordered,
    metadataChanged,
  };
}
