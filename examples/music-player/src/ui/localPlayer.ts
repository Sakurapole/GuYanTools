import { computed, reactive, watch } from 'vue';
import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';
import type { Snapshot } from '../protocol';
import { tracks } from './library';

const storageKey = 'player.v1';
type Preferences = Pick<Snapshot, 'track' | 'volume' | 'muted' | 'shuffle' | 'repeatOne' | 'favorites'>;

// Only library policy and preferences live here. The host owns the playback clock.
export async function restoreLibrary(storage?: PluginRuntimeApi['storage']) {
  const state = reactive<Snapshot>({
    track: tracks[0].id, volume: 65, muted: false, shuffle: false, repeatOne: false,
    favorites: [], onlyFavorites: false, playing: false, elapsed: 0, duration: 0,
    progressRate: 0, error: '', storageError: !storage,
  });
  const known = (id: unknown) => tracks.some(track => track.id === id);
  try {
    const saved = await storage?.get(storageKey) as Partial<Preferences> | undefined;
    if (saved) {
      if (saved.track && known(saved.track)) state.track = saved.track;
      if (typeof saved.volume === 'number' && saved.volume >= 0 && saved.volume <= 100) {
        state.volume = saved.volume;
      }
      state.muted = saved.muted === true;
      state.shuffle = saved.shuffle === true;
      state.repeatOne = saved.repeatOne === true;
      if (Array.isArray(saved.favorites)) state.favorites = [...new Set(saved.favorites.filter(known))];
    }
  } catch {
    state.storageError = true;
  }

  const current = computed(() => tracks.find(track => track.id === state.track)!);
  const visibleTracks = computed(() => state.onlyFavorites
    ? tracks.filter(track => state.favorites.includes(track.id)) : tracks);
  function nextTrack(direction: number) {
    const queue = visibleTracks.value.length ? visibleTracks.value : tracks;
    if (state.shuffle && queue.length > 1) {
      const choices = queue.filter(track => track !== current.value);
      return choices[Math.floor(Math.random() * choices.length)];
    }
    const index = queue.indexOf(current.value);
    if (index < 0 && direction < 0) return queue[queue.length - 1];
    return queue[(index + direction + queue.length) % queue.length];
  }

  const preferences = (): Preferences => ({
    track: state.track, volume: state.volume, muted: state.muted,
    shuffle: state.shuffle, repeatOne: state.repeatOne, favorites: state.favorites.slice(),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Preferences | undefined;
  let saving = false;
  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!storage || saving) return;
    saving = true;
    while (pending) {
      const value = pending;
      pending = undefined;
      try {
        await storage.batch([{ type: 'set', key: storageKey, value }]);
        state.storageError = false;
      } catch {
        state.storageError = true;
      }
    }
    saving = false;
  }
  const unwatch = watch(preferences, (value, previous) => {
    if (!storage) return;
    pending = value;
    if (value.volume !== previous.volume) {
      clearTimeout(timer);
      timer = setTimeout(flush, 150);
    } else void flush();
  }, { flush: 'sync' });

  function dispose() {
    unwatch();
    void flush();
  }
  return { state, current, visibleTracks, nextTrack, dispose };
}
