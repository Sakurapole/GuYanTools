import type { PluginRuntimeInvoke, PluginRuntimeSubscribe } from './runtime.js';

export type PlaybackSource =
  | { kind: 'asset'; id: string }
  | { kind: 'file'; grantId: string; path: string }
  | { kind: 'preview'; grantId: string };

export interface PlaybackOptions {
  source: PlaybackSource;
  volume?: number;
  muted?: boolean;
}

export interface PlaybackState {
  playerId: string;
  sourceRevision: number;
  sequence: number;
  status: 'ready' | 'loading' | 'playing' | 'paused' | 'ended' | 'stopped' | 'error' | 'disposed';
  /** Seconds, sampled at sampledAt (Unix milliseconds). */
  position: number;
  duration?: number;
  seekable: boolean;
  rate: number;
  volume: number;
  muted: boolean;
  sampledAt: number;
  reason?: 'focus-lost' | 'device-change';
  error?: { code: string; message: string };
}

export type PlaybackRequest =
  | { action: 'createPlayer'; options: PlaybackOptions }
  | { action: 'play' | 'pause' | 'stop' | 'dispose' | 'getState'; playerId: string }
  | { action: 'seek'; playerId: string; position: number }
  | { action: 'setSource'; playerId: string; source: PlaybackSource }
  | { action: 'setVolume'; playerId: string; volume: number }
  | { action: 'setMuted'; playerId: string; muted: boolean };

export interface MediaPlayer {
  readonly playerId: string;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(position: number): Promise<void>;
  setSource(source: PlaybackSource): Promise<void>;
  setVolume(volume: number): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  stop(): Promise<void>;
  getState(): Promise<PlaybackState>;
  dispose(): Promise<void>;
  onStateChanged(listener: (state: PlaybackState) => void): () => void;
}

export interface MediaPlaybackApi {
  createPlayer(options: PlaybackOptions): Promise<MediaPlayer>;
}

export function createPlaybackApi(
  invoke: PluginRuntimeInvoke,
  subscribe?: PluginRuntimeSubscribe
): MediaPlaybackApi {
  const call = (request: PlaybackRequest) =>
    invoke('plugin-runtime:media:playback', request) as Promise<PlaybackState>;
  return {
    async createPlayer(options) {
      const initial = await call({ action: 'createPlayer', options });
      const { playerId } = initial;
      let sequence = initial.sequence;
      let revision = initial.sourceRevision;
      let disposed = false;
      const listeners = new Set<(state: PlaybackState) => void>();
      const unsubscribe = subscribe?.('plugin-runtime:media:playback-state', (payload) => {
        const state = payload as PlaybackState;
        if (
          disposed ||
          state?.playerId !== playerId ||
          state.sequence <= sequence ||
          state.sourceRevision < revision
        )
          return;
        sequence = state.sequence;
        revision = state.sourceRevision;
        if (state.status === 'disposed') close();
        for (const listener of [...listeners]) listener(state);
        if (disposed) listeners.clear();
      });
      function close() {
        disposed = true;
        unsubscribe?.();
      }
      function check() {
        if (disposed) throw new Error('PLAYBACK_DISPOSED');
      }
      async function command(request: PlaybackRequest) {
        check();
        const result = await call(request);
        revision = Math.max(revision, result.sourceRevision);
      }
      return {
        playerId,
        play: () => command({ action: 'play', playerId }),
        pause: () => command({ action: 'pause', playerId }),
        seek: (position) => command({ action: 'seek', playerId, position }),
        setSource: (source) => command({ action: 'setSource', playerId, source }),
        setVolume: (volume) => command({ action: 'setVolume', playerId, volume }),
        setMuted: (muted) => command({ action: 'setMuted', playerId, muted }),
        stop: () => command({ action: 'stop', playerId }),
        async getState() {
          check();
          return call({ action: 'getState', playerId });
        },
        async dispose() {
          if (disposed) return;
          close();
          listeners.clear();
          await call({ action: 'dispose', playerId });
        },
        onStateChanged(listener) {
          check();
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      };
    },
  };
}
