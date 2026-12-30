import { computed, ref, shallowRef } from 'vue';
import type {
  MusicCollectionRequest,
  MusicCollections,
  MusicPlaylist,
  MusicSong,
} from '@/contracts/music';
import { musicError } from './useMusicPlayback';

export type LibraryDialog =
  | { mode: 'create'; items?: MusicSong[]; title?: string; notice?: string }
  | { mode: 'edit' | 'delete'; playlist: MusicPlaylist }
  | { mode: 'add' | 'like'; song: MusicSong }
  | { mode: 'move' | 'notes' };

export function useMusicCollections() {
  const collections = shallowRef<MusicCollections>({
    version: 0,
    favorites: { id: 'favorites', name: '我的喜欢', items: [], tags: [], description: '' },
    playlists: [],
    recent: [],
  });
  const dialog = shallowRef<LibraryDialog>();
  const view = ref('home');
  const collectionError = ref('');
  const playlist = computed(() =>
    view.value === 'favorites'
      ? collections.value.favorites
      : collections.value.playlists.find((item) => item.id === view.value)
  );
  const liked = computed(() => new Set(collections.value.favorites.items.map((song) => song.ref)));

  async function loadCollections(request?: MusicCollectionRequest) {
    const api = window.musicApi;
    if (!api) return;
    const result = request ? await api.updateCollections(request) : await api.getCollections();
    if (result.version >= collections.value.version) collections.value = result;
    return result;
  }

  async function save(request: MusicCollectionRequest) {
    const result = await loadCollections(request);
    if (request.action === 'create' && result) view.value = result.playlists[0].id;
    if (request.action === 'delete') view.value = 'home';
    if (request.action !== 'move') dialog.value = undefined;
  }

  function change(request?: MusicCollectionRequest) {
    collectionError.value = '';
    return loadCollections(request).catch((error) => {
      collectionError.value = musicError(error);
    });
  }

  function toggleLike(song: MusicSong) {
    const id = collections.value.favorites.id;
    return change(
      liked.value.has(song.ref)
        ? { action: 'remove', id, ref: song.ref }
        : { action: 'add', id, items: [song] }
    );
  }
  return { collections, playlist, liked, dialog, view, collectionError, change, save, toggleLike };
}

/** M3U paths are identifiers for previously selected files, never a filesystem grant. */
export function importPlaylistText(contents: string, library: MusicSong[]) {
  const byTitle = new Map<string, MusicSong | null>();
  for (const song of library) {
    const key = song.title.toLowerCase();
    byTitle.set(key, byTitle.has(key) ? null : song);
  }
  const items = new Map<string, MusicSong>();
  let skipped = 0;
  for (const raw of contents.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const file = line.split(/[\\/]/).pop() ?? '';
    const title = file.replace(/\.(mp3|wav|flac|ogg|oga|opus|m4a)$/i, '').toLowerCase();
    const song = byTitle.get(title);
    if (!song || /^https?:/i.test(line)) skipped++;
    else items.set(song.ref, song);
  }
  return { items: [...items.values()], skipped };
}
