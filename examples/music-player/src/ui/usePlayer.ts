import { toRefs, watch } from 'vue';
import { useWidget } from '@guyantools/plugin-sdk/vue';
import { getPlayer } from '../workerPlayer';
import type { Track } from './library';

// The host commits a final change even when the last coalesced input was dropped.
function range(send: (value: number) => Promise<unknown>) {
  let lastInput: number | undefined;
  return (event: Event) => {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    if (!Number.isFinite(value)) return;
    const duplicate = event.type === 'change' && value === lastInput;
    lastInput = event.type === 'input' ? value : undefined;
    if (!duplicate) return send(value);
  };
}

export function usePlayer() {
  const widget = useWidget();
  const { state, current, visibleTracks, seekable, available, calibrate, dispatch } = getPlayer();
  watch(() => widget.visible, visible => {
    if (visible) calibrate();
  }, { immediate: true });

  async function adjustLevel(value: number) {
    const result = await dispatch({ action: 'volume', value });
    if (result.muted && !result.error) await dispatch({ action: 'muted', value: false });
  }
  const adjustVolume = range(adjustLevel);
  const seek = range(value => dispatch({ action: 'seek', value }));
  function toggleMute() {
    if (!state.volume) return adjustLevel(65);
    return dispatch({ action: 'muted', value: !state.muted });
  }

  return {
    ...toRefs(state), widget, current, visibleTracks, seekable, available, adjustVolume, toggleMute, seek,
    toggleFavorite: (value: string) => dispatch({ action: 'favorite', value }),
    toggle: (track?: Track) => dispatch({ action: 'toggle', value: track?.id }),
    step: (value: 1 | -1) => dispatch({ action: 'step', value }),
    flip: (action: 'onlyFavorites' | 'shuffle' | 'repeatOne') => dispatch({ action, value: !state[action] }),
  };
}
