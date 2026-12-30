import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { MusicQueueSnapshot, MusicSong } from '@/contracts/music';
import type { PlaybackState } from '@/contracts/plugin_media';
import { normalizeMusicSourceSong } from './music_source_registry';

type StoredQueue = Omit<MusicQueueSnapshot, 'version'> & {
  order: number[];
  localPaths: Record<string, string>;
};
type PlaybackBookmark = Pick<PlaybackState, 'position' | 'duration' | 'volume' | 'muted'> & {
  ref?: string;
};

function songMetadata(song: MusicSong): MusicSong {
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

  constructor(
    directory: string,
    private readonly bookmark: () => PlaybackBookmark
  ) {
    this.queueFile = path.join(directory, 'queue.json');
    this.bookmarkFile = path.join(directory, 'playback.json');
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
