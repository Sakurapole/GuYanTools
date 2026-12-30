import { computed, shallowRef, watch, type ComputedRef } from 'vue';
import type { MusicLyrics, MusicSong } from '@/contracts/music';
import { findActiveLineIndex } from '../../music/visualizers/shared/lyrics';

// Cards showing the same track can share a lookup without retaining a lyrics cache.
const pending = new Map<string, Promise<MusicLyrics | null>>();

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
      if (!track || track.sourceId === 'local' || !window.musicApi?.getLyrics) return;

      let canceled = false;
      onCleanup(() => {
        canceled = true;
      });
      try {
        let request = pending.get(track.ref);
        if (!request) {
          request = window.musicApi.getLyrics(track).finally(() => pending.delete(track.ref));
          pending.set(track.ref, request);
        }
        const result = await request;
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
