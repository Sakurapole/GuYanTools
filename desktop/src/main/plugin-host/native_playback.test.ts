import { describe, expect, it, vi } from 'vitest';
import { NativePlayback, normalizePlayback, type PlaybackState } from './native_playback';

const sample = {
  title: '歌',
  artist: '乐队',
  positionMs: 3000,
  status: 'Playing',
  rate: 1.5,
  updatedMs: 2000,
  endMs: 6000,
};
const playing = { title: '歌', artist: '乐队', positionMs: 4500, playing: true };
const paused = { ...playing, playing: false };

describe('Windows playback normalization', () => {
  it('uses the reported update time and rate only during playback, capped at the end', () => {
    expect(normalizePlayback(sample, 3000)).toEqual(playing);
    expect(normalizePlayback(sample, 6000)?.positionMs).toBe(6000);
    expect(normalizePlayback({ ...sample, status: 'Paused' }, 6000)).toEqual({
      ...paused,
      positionMs: 3000,
    });
    expect(normalizePlayback({ ...sample, updatedMs: -11644473600000 }, 6000)?.positionMs).toBe(
      3000
    );
    expect(normalizePlayback({ ...sample, positionMs: -12.1 }, 1000)?.positionMs).toBe(0);
  });
  it('does not manufacture unavailable or invalid sessions', () => {
    for (const input of [
      null,
      {},
      { ...sample, status: 'Closed' },
      { ...sample, positionMs: NaN },
    ]) {
      expect(normalizePlayback(input)).toBeNull();
    }
  });
});

function setup() {
  let publish: (state: PlaybackState | null) => void;
  const close = vi.fn();
  const emit = vi.fn();
  const watch = vi.fn((handler: typeof publish) => {
    publish = handler;
    return close;
  });
  const playback = new NativePlayback(emit, watch);
  return {
    playback,
    emit,
    close,
    watch,
    get publish() {
      return publish;
    },
  };
}

describe('NativePlayback subscriptions', () => {
  it('shares one reader, de-duplicates samples, routes changes only to current generations and closes on last exit', async () => {
    const h = setup();
    const first = h.playback.subscribe('a', 1);
    const again = h.playback.subscribe('a', 1);
    h.publish(playing);
    expect(await Promise.all([first, again])).toEqual([playing, playing]);
    expect(await h.playback.subscribe('b', 5)).toEqual(playing);
    h.publish({ ...playing });
    expect(h.emit).not.toHaveBeenCalled();
    h.publish(paused);
    expect(h.emit).toHaveBeenCalledTimes(2);
    expect(h.emit).toHaveBeenCalledWith('b', 5, 'media.playback.changed', paused);
    h.playback.disposePlugin('b');
    expect(h.close).not.toHaveBeenCalled();
    await h.playback.subscribe('a', 2);
    const next = { ...playing, title: '下一首', positionMs: 0 };
    h.publish(next);
    expect(h.emit).toHaveBeenLastCalledWith('a', 2, 'media.playback.changed', next);
    h.publish(null);
    expect(await h.playback.subscribe('a', 2)).toBeNull();
    expect(h.watch).toHaveBeenCalledTimes(1);
    h.playback.disposePlugin('a');
    h.playback.dispose();
    expect(h.close).toHaveBeenCalledTimes(1);
  });
  it('isolates a closing runtime when dispatch throws', async () => {
    const h = setup();
    const pending = h.playback.subscribe('closing', 1);
    h.publish(null);
    await pending;
    await h.playback.subscribe('active', 2);
    h.emit.mockImplementationOnce(() => {
      throw Error('NATIVE_RUNTIME_UNAVAILABLE');
    });
    h.publish(playing);
    expect(h.emit).toHaveBeenLastCalledWith('active', 2, 'media.playback.changed', playing);
    h.playback.disposePlugin('active');
    expect(h.close).toHaveBeenCalledOnce();
  });
  it('resolves pending queries on teardown and ignores late samples from a stopped reader', async () => {
    const h = setup();
    const pending = h.playback.subscribe('a', 1);
    const stale = h.publish;
    h.playback.dispose();
    await expect(pending).resolves.toBeNull();
    const restarted = h.playback.subscribe('a', 2);
    stale(playing);
    h.publish(null);
    await expect(restarted).resolves.toBeNull();
    h.publish(playing);
    expect(h.emit).toHaveBeenCalledExactlyOnceWith('a', 2, 'media.playback.changed', playing);
    h.playback.dispose();
  });
});
