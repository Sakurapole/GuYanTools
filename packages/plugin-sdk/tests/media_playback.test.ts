import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createPlaybackApi, type PlaybackRequest, type PlaybackState } from '../src/media_playback';
import type {
  PlaybackRequest as HostRequest,
  PlaybackState as HostState,
} from '../../../desktop/src/contracts/plugin_media';

const source = { kind: 'asset', id: 'asset:dist/assets/track.ogg' } as const;
function setup() {
  const state: PlaybackState = {
    playerId: 'short',
    sourceRevision: 1,
    sequence: 1,
    status: 'ready',
    position: 0,
    volume: 0.65,
    muted: false,
    rate: 1,
    seekable: false,
    sampledAt: 10,
  };
  const invoke = vi.fn(async (_channel: string, ...args: unknown[]) => {
    const request = args[0] as PlaybackRequest;
    if (request.action === 'setSource') state.sourceRevision++;
    return { ...state };
  });
  let emit!: (payload: unknown) => void;
  const off = vi.fn();
  const subscribe = vi.fn((_channel: string, handler: typeof emit) => {
    emit = handler;
    return off;
  });
  return {
    api: createPlaybackApi(invoke, subscribe),
    invoke,
    subscribe,
    off,
    state,
    send: (fields: Partial<PlaybackState>) => emit({ ...state, ...fields }),
  };
}

describe('media playback proxy', () => {
  it('keeps the packaged SDK wire types aligned with the desktop', () => {
    expectTypeOf<PlaybackRequest>().toEqualTypeOf<HostRequest>();
    expectTypeOf<PlaybackState>().toEqualTypeOf<HostState>();
  });
  it('only transports plain commands and disposes once', async () => {
    const { api, invoke, subscribe, off, state } = setup();
    const options = { source, volume: 0.65, muted: false };
    const p = await api.createPlayer(options);
    const playerId = p.playerId;
    expect(subscribe).toHaveBeenCalledWith(
      'plugin-runtime:media:playback-state',
      expect.any(Function)
    );
    expect(invoke).toHaveBeenCalledTimes(1);
    await p.play();
    await p.seek(30);
    await p.pause();
    await p.setVolume(0.8);
    await p.setMuted(true);
    await p.setSource(source);
    expect(await p.getState()).toEqual(state);
    await p.stop();
    await Promise.all([p.dispose(), p.dispose()]);
    expect(off).toHaveBeenCalledTimes(1);
    await expect(p.play()).rejects.toThrow('PLAYBACK_DISPOSED');
    expect(() => p.onStateChanged(vi.fn())).toThrow('PLAYBACK_DISPOSED');
    expect(invoke.mock.calls).toEqual(
      [
        { action: 'createPlayer', options },
        { action: 'play', playerId },
        { action: 'seek', playerId, position: 30 },
        { action: 'pause', playerId },
        { action: 'setVolume', playerId, volume: 0.8 },
        { action: 'setMuted', playerId, muted: true },
        { action: 'setSource', playerId, source },
        { action: 'getState', playerId },
        { action: 'stop', playerId },
        { action: 'dispose', playerId },
      ].map((request) => ['plugin-runtime:media:playback', request])
    );
  });
  it('filters wrong handles, old revisions and repeated events, including host disposal', async () => {
    const { api, send, off } = setup();
    const p = await api.createPlayer({ source });
    const listener = vi.fn();
    const other = vi.fn();
    const unsubscribe = p.onStateChanged(listener);
    p.onStateChanged(other);
    send({ playerId: 'other', sequence: 8 });
    send({ sequence: 2 });
    send({ sequence: 2 });
    await p.setSource(source);
    send({ sequence: 5, sourceRevision: 1 });
    send({ sequence: 4 });
    unsubscribe();
    send({ sequence: 5, status: 'disposed' });
    send({ sequence: 6 });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(other).toHaveBeenCalledTimes(3);
    expect(other).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'disposed' }));
    expect(off).toHaveBeenCalledOnce();
    await expect(p.getState()).rejects.toThrow('PLAYBACK_DISPOSED');
  });
});
