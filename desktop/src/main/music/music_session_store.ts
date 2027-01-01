import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  MusicCollections,
  MusicPlaylist,
  MusicQueueSnapshot,
  MusicSong,
} from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';
import { normalizeMusicSourceSong } from './music_source_registry';

type StoredQueue = Omit<MusicQueueSnapshot, 'version'> & {
  order: number[];
  /** Compatibility with sessions written before the independent library. */
  localPaths?: Record<string, string>;
};
type ImportedFile = { id: string; path: string };
type SavedCollections = Pick<MusicCollections, 'favorites' | 'playlists'>;
type PlaybackBookmark = Pick<PlaybackState, 'position' | 'duration' | 'volume' | 'muted'> & {
  ref?: string;
};

export function songMetadata(song: MusicSong): MusicSong {
  // Project onto durable song metadata. Never serialize the plugin response,
  // audio descriptor, preview URL, grants or arbitrary source payload.
  return normalizeMusicSourceSong({
    sourceId: song.sourceId,
    sourceSongId: song.sourceSongId,
    publicId: song.publicId,
    title: song.title,
    artists: song.artists.map(({ id, name }) => ({ id, name })),
    album: song.album && {
      id: song.album.id,
      name: song.album.name,
      coverUrl: song.album.coverUrl,
    },
    coverUrl: song.coverUrl,
    durationMs: song.durationMs,
    lyricIds: song.lyricIds,
    availability: song.availability,
    availabilityReason: song.availabilityReason,
  });
}

async function read<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      console.warn('[music] Cannot read saved playback', error);
  }
}

async function write(file: string, data: unknown) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  await mkdir(path.dirname(file), { recursive: true });
  try {
    await writeFile(temporary, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await unlink(temporary).catch((): void => undefined);
    throw error;
  }
}

/** Frequent progress samples should never rewrite a 5,000-song queue. */
export class MusicSessionStore {
  private readonly queueFile: string;
  private readonly bookmarkFile: string;
  private pendingQueue?: StoredQueue;
  private timer?: ReturnType<typeof setTimeout>;
  private writes = Promise.resolve();
  private readonly pendingLibrary = new Map<string, () => unknown>();

  constructor(
    private readonly directory: string,
    private readonly bookmark: () => PlaybackBookmark
  ) {
    this.queueFile = path.join(directory, 'queue.json');
    this.bookmarkFile = path.join(directory, 'playback.json');
  }

  async loadLibrary() {
    const [files, collections, recent] = await Promise.all([
      read<ImportedFile[]>(path.join(this.directory, 'library.json')),
      read<SavedCollections>(path.join(this.directory, 'collections.json')),
      read<MusicSong[]>(path.join(this.directory, 'recent.json')),
    ]);
    return { files: Array.isArray(files) ? files : [], collections, recent };
  }

  libraryChanged(files: ImportedFile[]) {
    this.pendingLibrary.set('library.json', () => files);
    this.schedule();
  }

  collectionsChanged({ favorites, playlists }: SavedCollections) {
    const project = (list: MusicPlaylist) => ({ ...list, items: list.items.map(songMetadata) });
    this.pendingLibrary.set('collections.json', () => ({
      favorites: project(favorites),
      playlists: playlists.map(project),
    }));
    this.schedule();
  }

  recentChanged(recent: MusicSong[]) {
    this.pendingLibrary.set('recent.json', () => recent.map(songMetadata));
    this.schedule();
  }

  // Explicit imports and edits await their own writes. Progress updates do
  // not rewrite the library, even for a queue spanning thousands of tracks.
  flushLibrary() {
    const pending = new Map(this.pendingLibrary);
    const saved = this.writes.then(async () => {
      let failed = false;
      for (const [file, data] of pending) {
        if (!this.pendingLibrary.has(file)) continue;
        try {
          await write(path.join(this.directory, file), data());
          if (this.pendingLibrary.get(file) === data) this.pendingLibrary.delete(file);
        } catch (error) {
          failed = true;
          console.warn('[music] Cannot save library', error);
        }
      }
      if (failed) throw new Error('MUSIC_LIBRARY_SAVE_FAILED');
    });
    this.writes = saved.catch(() => {});
    return saved;
  }

  async load() {
    const [queue, bookmark] = await Promise.all([
      read<StoredQueue>(this.queueFile),
      read<PlaybackBookmark>(this.bookmarkFile),
    ]);
    const levels = {
      volume:
        typeof bookmark?.volume === 'number' && bookmark.volume >= 0 && bookmark.volume <= 1
          ? bookmark.volume
          : 1,
      muted: bookmark?.muted === true,
    };
    if (
      !queue ||
      !Array.isArray(queue.items) ||
      queue.items.length > 5000 ||
      !Number.isInteger(queue.currentIndex) ||
      queue.currentIndex < -1 ||
      queue.currentIndex >= queue.items.length
    )
      return { levels };
    try {
      queue.items = queue.items.map(songMetadata);
      if (!['off', 'one', 'all', 'shuffle'].includes(queue.loopMode)) queue.loopMode = 'off';
      const current = queue.items[queue.currentIndex];
      const resume = current && bookmark?.ref === current.ref ? bookmark : undefined;
      return { levels, queue, resume };
    } catch (error) {
      console.warn('[music] Ignoring invalid saved queue', error);
      return { levels };
    }
  }

  queueChanged(queue: StoredQueue) {
    this.pendingQueue = queue;
    this.schedule();
  }

  schedule(progressOnly = false) {
    if (progressOnly && this.timer) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), progressOnly ? 10_000 : 300);
    this.timer.unref?.();
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.pendingLibrary.size) void this.flushLibrary();
    const queue = this.pendingQueue;
    this.pendingQueue = undefined;
    const bookmark = this.bookmark();
    this.writes = this.writes
      .then(async () => {
        if (queue) await write(this.queueFile, { ...queue, items: queue.items.map(songMetadata) });
        await write(this.bookmarkFile, bookmark);
      })
      .catch((error) => {
        this.pendingQueue ??= queue;
        console.warn('[music] Cannot save playback', error);
      });
    return this.writes;
  }
}
