import { ref } from 'vue';
import type { PluginRuntimeApi, PluginRuntimeContext } from '@guyantools/plugin-sdk';
import type { Action, Snapshot } from './protocol';
import { tracks, type Track } from './ui/library';
import { restoreLibrary } from './ui/localPlayer';

type MediaPlayer = Awaited<ReturnType<PluginRuntimeApi['media']['createPlayer']>>;
type PlaybackState = Awaited<ReturnType<MediaPlayer['getState']>>;
const source = (track: Track) => ({ kind: 'asset' as const, id: track.src });
const permissionHint = '请在插件权限中允许媒体播放。';
const playbackError = '播放失败，请重试或换一首。';

export async function createPlayer(api: PluginRuntimeApi, context: PluginRuntimeContext, signal: AbortSignal) {
  const { permissions } = context;
  const library = await restoreLibrary(permissions.includes('storage.self') ? api.storage : undefined);
  const { state, current, nextTrack } = library;
  const available = ref(false);
  const seekable = ref(false);
  let handle: MediaPlayer | undefined;
  let unsubscribe: (() => void) | undefined;
  let sample: PlaybackState | undefined;
  let endedRevision = -1;
  let continuing = false;
  let disposed = false;
  let serial = Promise.resolve();

  function position() {
    if (!sample || !state.progressRate) return state.elapsed;
    const delta = Math.max(0, Date.now() - sample.sampledAt) / 1000;
    const seconds = sample.position + delta * state.progressRate;
    return state.duration ? Math.min(state.duration, seconds) : seconds;
  }
  function calibrate() {
    state.elapsed = position();
  }
  function snapshot(): Snapshot {
    return { ...state, elapsed: position(), favorites: state.favorites.slice() };
  }
  function release() {
    available.value = false;
    seekable.value = false;
    continuing = false;
    state.playing = false;
    state.progressRate = 0;
    unsubscribe?.();
    unsubscribe = undefined;
    const previous = handle;
    handle = undefined;
    if (previous) void previous.dispose().catch(() => {});
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    library.dispose();
    release();
  }

  // Serialize user commands and natural transitions across all surfaces. A queued
  // operation can never borrow a handle from a subsequent activation.
  function enqueue(run: () => Promise<void>) {
    const task = serial.then(async () => {
      if (disposed || signal.aborted) throw new Error('Music player is inactive');
      await run();
      if (disposed) throw new Error('Music player is inactive');
      return snapshot();
    });
    serial = task.then(() => {}, () => {});
    return task;
  }

  function receive(value: PlaybackState) {
    if (!handle || disposed || value.playerId !== handle.playerId) return;
    if (sample && (value.sourceRevision < sample.sourceRevision || value.sequence <= sample.sequence)) return;
    sample = value;
    if (value.status === 'disposed') {
      release();
      state.error = permissionHint;
      return;
    }
    state.duration = value.duration && Number.isFinite(value.duration) ? value.duration : 0;
    seekable.value = value.seekable && state.duration > 0;
    state.playing = value.status === 'playing' || (value.status === 'loading' && continuing);
    state.progressRate = value.status === 'playing' ? value.rate : 0;
    state.elapsed = value.position;
    calibrate();
    state.volume = Number((value.volume * 100).toFixed(6));
    state.muted = value.muted;
    state.error = value.status === 'error' ? playbackError : '';
    if (['paused', 'stopped', 'error'].includes(value.status)) continuing = false;
    if (value.status !== 'ended' || !continuing || endedRevision === value.sourceRevision) return;
    endedRevision = value.sourceRevision;
    void enqueue(async () => {
      if (!continuing || sample?.sourceRevision !== value.sourceRevision || sample.status !== 'ended') return;
      // Even repeat-one gets a fresh source revision; old terminal events cannot advance it.
      await controlMedia(player => start(player, state.repeatOne ? current.value : nextTrack(1)));
    }).catch(() => {});
  }

  async function controlMedia(operation: (player: MediaPlayer) => Promise<void>) {
    const player = handle;
    if (!player) return;
    try {
      const before = sample;
      await operation(player);
      if (handle === player && sample === before) receive(await player.getState());
    } catch (error) {
      if (handle !== player) return;
      if (/PLAYBACK_(AUTHORIZATION_LOST|HANDLE_DENIED|DISPOSED)/.test(String(error))) {
        release();
        state.error = permissionHint;
        return;
      }
      continuing = state.playing;
      state.error = playbackError;
    }
  }

  async function start(player: MediaPlayer, track?: Track) {
    if (track) {
      continuing = false;
      await player.setSource(source(track));
      if (handle !== player) return;
      state.track = track.id;
    }
    continuing = true;
    await player.play();
  }

  function dispatch(input: unknown) {
    const { action, value } = (input ?? { action: 'state' }) as Action;
    return enqueue(async () => {
      switch (action) {
        case 'state': return;
        case 'toggle': {
          const track = value === undefined ? current.value : tracks.find(t => t.id === value);
          if (!track) return;
          return controlMedia(async player => {
            if (track !== current.value || sample?.status === 'error' || sample?.status === 'ended') {
              await start(player, track);
            } else if (state.playing) {
              continuing = false;
              await player.pause();
            } else await start(player);
          });
        }
        case 'step':
          if (value === 1 || value === -1) return controlMedia(player => start(player, nextTrack(value)));
          return;
        case 'seek':
          if (!seekable.value || !Number.isFinite(value)) return;
          return controlMedia(player => player.seek(Math.max(0, Math.min(state.duration, value))));
        case 'volume':
          if (!Number.isFinite(value)) return;
          return controlMedia(player => player.setVolume(Math.max(0, Math.min(100, value)) / 100));
        case 'muted':
          if (typeof value !== 'boolean') return;
          return controlMedia(player => player.setMuted(value));
        case 'shuffle':
        case 'repeatOne':
        case 'onlyFavorites':
          if (typeof value === 'boolean') state[action] = value;
          return;
        case 'favorite':
          if (!tracks.some(track => track.id === value)) return;
          state.favorites = state.favorites.includes(value)
            ? state.favorites.filter(id => id !== value) : [...state.favorites, value];
          return;
        default: throw new Error('Unknown player action');
      }
    });
  }

  if (signal.aborted) dispose();
  else if (!permissions.includes('media.playback')) state.error = permissionHint;
  else {
    signal.addEventListener('abort', dispose, { once: true });
    try {
      handle = await api.media.createPlayer({
        source: source(current.value), volume: state.volume / 100, muted: state.muted,
      });
      if (disposed) release();
      else {
        available.value = true;
        unsubscribe = handle.onStateChanged(receive);
        receive(await handle.getState());
      }
    } catch {
      release();
      state.error = '媒体播放不可用，请检查插件权限后重新启用。';
    }
  }
  return { state, current, visibleTracks: library.visibleTracks, available, seekable, calibrate, dispatch, dispose };
}
