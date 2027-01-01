import { randomUUID } from 'node:crypto';
import type {
  MusicCollectionRequest,
  MusicCollections,
  MusicPlaylist,
  MusicPlaylistDetails,
  MusicSong,
} from '@/contracts/music';

function details(input: MusicPlaylistDetails): MusicPlaylistDetails {
  if (
    typeof input?.name !== 'string' ||
    !input.name.trim() ||
    input.name.trim().length > 80 ||
    typeof input.description !== 'string' ||
    input.description.length > 500 ||
    !Array.isArray(input.tags) ||
    input.tags.length > 12 ||
    input.tags.some((tag) => typeof tag !== 'string' || tag.length > 24)
  )
    throw new Error('MUSIC_PLAYLIST_DETAILS_INVALID');
  return {
    name: input.name.trim(),
    description: input.description.trim(),
    tags: [...new Set(input.tags.map((tag) => tag.trim()).filter(Boolean))],
  };
}

export class MusicCollectionsStore {
  private version = 0;
  private readonly favorites: MusicPlaylist = {
    id: 'favorites',
    name: '我的喜欢',
    description: '',
    tags: [],
    items: [],
  };
  private readonly playlists: MusicPlaylist[] = [];
  private recent: MusicSong[] = [];

  constructor(
    private readonly resolveSong: (input: MusicSong) => MusicSong,
    private readonly onEdit?: (snapshot: MusicCollections) => void,
    private readonly onRecent?: (recent: MusicSong[]) => void
  ) {}

  /** Restore before source plugins register. A missing provider does not remove a saved song. */
  restore(
    saved: Pick<MusicCollections, 'favorites' | 'playlists'> | undefined,
    recent: MusicSong[] | undefined,
    resolve: (input: MusicSong) => MusicSong | undefined
  ) {
    const tracks = (values: MusicSong[] | undefined, limit = 5000) => {
      const items = new Map<string, MusicSong>();
      if (Array.isArray(values)) {
        for (const value of values) {
          const song = resolve(value);
          if (song && !items.has(song.ref)) items.set(song.ref, song);
          if (items.size === limit) break;
        }
      }
      return [...items.values()];
    };
    this.favorites.items = tracks(saved?.favorites?.items);
    this.recent = tracks(recent, 100);
    const ids = new Set([this.favorites.id]);
    this.playlists.length = 0;
    if (Array.isArray(saved?.playlists)) {
      for (const list of saved.playlists) {
        if (typeof list?.id !== 'string' || !list.id || ids.has(list.id)) continue;
        try {
          this.playlists.push({ id: list.id, ...details(list), items: tracks(list.items) });
          ids.add(list.id);
        } catch {
          // An invalid playlist must not make the rest of the library inaccessible.
        }
      }
    }
    this.version++;
  }

  snapshot(): MusicCollections {
    return structuredClone({
      version: this.version,
      favorites: this.favorites,
      playlists: this.playlists,
      recent: this.recent,
    });
  }

  recordPlayback(song: MusicSong | null) {
    if (!song || this.recent[0]?.ref === song.ref) return;
    this.recent = [song, ...this.recent.filter((item) => item.ref !== song.ref)].slice(0, 100);
    this.version++;
    this.onRecent?.(this.recent);
  }

  private merge(existing: MusicSong[], incoming: MusicSong[]) {
    if (!Array.isArray(incoming) || incoming.length > 5000)
      throw new Error('MUSIC_PLAYLIST_TOO_LARGE');
    const unique = new Map(existing.map((song) => [song.ref, song]));
    for (const input of incoming) {
      const song = this.resolveSong(input);
      unique.set(song.ref, song);
    }
    if (unique.size > 5000) throw new Error('MUSIC_PLAYLIST_TOO_LARGE');
    return [...unique.values()];
  }

  update(request: MusicCollectionRequest): MusicCollections {
    if (!request || typeof request !== 'object') throw new Error('MUSIC_PLAYLIST_ACTION_INVALID');
    if (request.action === 'create') {
      const info = details(request.details);
      const items = this.merge([], request.items ?? []);
      this.playlists.unshift({ id: randomUUID(), ...info, items });
    } else {
      const index = this.playlists.findIndex((item) => item.id === request.id);
      const playlist = request.id === this.favorites.id ? this.favorites : this.playlists[index];
      if (!playlist) throw new Error('MUSIC_PLAYLIST_NOT_FOUND');
      if (playlist === this.favorites && request.action !== 'remove' && request.action !== 'add')
        throw new Error('MUSIC_PLAYLIST_PROTECTED');
      switch (request.action) {
        case 'edit':
          Object.assign(playlist, details(request.details));
          break;
        case 'delete':
          this.playlists.splice(index, 1);
          break;
        case 'move': {
          if (request.direction !== 1 && request.direction !== -1)
            throw new Error('MUSIC_PLAYLIST_ACTION_INVALID');
          const destination = index + request.direction;
          if (!this.playlists[destination]) throw new Error('MUSIC_PLAYLIST_ACTION_INVALID');
          this.playlists.splice(index, 1);
          this.playlists.splice(destination, 0, playlist);
          break;
        }
        case 'add':
          playlist.items = this.merge(playlist.items, request.items);
          break;
        case 'remove':
          playlist.items = playlist.items.filter((item) => item.ref !== request.ref);
          break;
        default:
          throw new Error('MUSIC_PLAYLIST_ACTION_INVALID');
      }
    }
    this.version++;
    const snapshot = this.snapshot();
    this.onEdit?.(snapshot);
    return snapshot;
  }

  clear() {
    this.recent = [];
    this.favorites.items.length = 0;
    this.playlists.length = 0;
    this.version++;
  }
}
