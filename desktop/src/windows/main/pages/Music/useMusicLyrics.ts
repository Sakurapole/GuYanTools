import { computed, shallowRef, watch, type ComputedRef } from 'vue';
import type { MusicLyrics, MusicSong } from '@/contracts/music';
import { findActiveLineIndex } from '../../music/visualizers/shared/lyrics';

// The stage, playlist and cards can request the same song on one queue change.
const pending = new Map<string, Promise<MusicLyrics | null>>();

export function requestMusicLyrics(track: MusicSong): Promise<MusicLyrics | null> {
  if (track.sourceId === 'local' || !window.musicApi?.getLyrics) return Promise.resolve(null);
  let request = pending.get(track.ref);
  if (!request) {
    request = window.musicApi.getLyrics(track).finally(() => pending.delete(track.ref));
    pending.set(track.ref, request);
  }
  return request;
}

export function useMusicLyrics(
  song: ComputedRef<MusicSong | null | undefined>,
  position: ComputedRef<number>
) {
  const lyrics = shallowRef<MusicLyrics | null>(null);
  watch(
    () => song.value?.ref,
    async (_, __, onCleanup) => {
      lyrics.value = null;
      const track = song.value;
      if (!track) return;

      let canceled = false;
      onCleanup(() => {
        canceled = true;
      });
      try {
        const result = await requestMusicLyrics(track);
        if (!canceled) lyrics.value = result;
      } catch {
        // Missing or unavailable lyrics leave the track metadata visible.
      }
    },
    { immediate: true }
  );

  const lines = computed(() => (lyrics.value?.isPureMusic ? [] : (lyrics.value?.lines ?? [])));
  const activeIndex = computed(() => findActiveLineIndex(lines.value, position.value));
  return { lines, activeIndex };
}
