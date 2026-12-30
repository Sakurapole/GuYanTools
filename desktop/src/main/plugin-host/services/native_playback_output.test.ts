import { describe, expect, it, vi } from 'vitest';
import type {
  AudioChunkRequest,
  AudioEngineEvent,
  AudioTrackMeta,
  JsAudioEngineHost,
} from '@guyantools/core';
import { normalizeMusicDspConfig } from '@/contracts/music_audio_effects';
import { NativePlaybackOutput } from './native_playback_output';
import { PlaybackOutputFactory } from './playback_output_factory';
import { SharedPlaybackOutput } from './playback_output';
import type { AuthorizedAudio } from './playback_source';

vi.mock('electron', () => ({ session: {}, WebContentsView: vi.fn() }));

class MockHost implements JsAudioEngineHost {
  private events?: (json: string) => void;
  private reader?: (json: string) => void;
  registerEventSink = vi.fn((callback: (json: string) => void) => {
    this.events = callback;
  });
  unregisterEventSink = vi.fn();
  registerChunkReader = vi.fn((callback: (json: string) => void) => {
    this.reader = callback;
  });
  unregisterChunkReader = vi.fn();
  startTrack = vi.fn((_json: string) => {});
  preloadNext = vi.fn((_json: string) => {});
  clearPreload = vi.fn();
  resolveChunk = vi.fn();
  rejectChunk = vi.fn();
  activateTrack = vi.fn();
  seekTrack = vi.fn();
  closeTrack = vi.fn();
  listOutputDevices = vi.fn((): ReturnType<JsAudioEngineHost['listOutputDevices']> => []);
  setOutputDevice = vi.fn();
  getDspConfig = vi.fn(() => normalizeMusicDspConfig());
  setDspConfig = vi.fn();
  updateMediaMetadata = vi.fn();
  dispose = vi.fn();

  emit(event: AudioEngineEvent) {
    this.events?.(JSON.stringify(event));
  }

  request(input: AudioChunkRequest) {
    this.reader?.(JSON.stringify(input));
  }

  meta(preloaded = false) {
    const method = preloaded ? this.preloadNext : this.startTrack;
    return JSON.parse(method.mock.lastCall![0]) as AudioTrackMeta;
  }
}

function setup() {
  const host = new MockHost();
  const notify = vi.fn();
  const smtc = vi.fn();
  const device = vi.fn();
  const output = new NativePlaybackOutput(host, smtc, device);
  const audio = {
    mime: 'audio/flac',
    size: 128,
    check: vi.fn(),
    read: vi.fn<AuthorizedAudio['read']>().mockResolvedValue(Uint8Array.from([1, 2, 3])),
  };
  return { host, output, audio, notify, smtc, device };
}

describe('NativePlaybackOutput', () => {
  it('passes opaque metadata, checks both sides of a bounded read, and activates after playing', async () => {
    const { host, output, audio, notify } = setup();
    const stream = output.start({ ...audio, replayGain: { trackGain: -3 } }, 1, notify);
    const trackId = host.meta().trackId;
    expect(host.meta()).toEqual({
      trackId,
      mime: 'audio/flac',
      size: 128,
      seekable: true,
      initialPosition: 1,
      replayGain: { trackGain: -3 },
    });
    host.request({ requestId: '1', trackId, start: 0, end: 2 });
    await Promise.resolve();
    expect(audio.check.mock.invocationCallOrder[1]).toBeLessThan(
      audio.read.mock.invocationCallOrder[0]
    );
    expect(audio.check.mock.invocationCallOrder[2]).toBeGreaterThan(
      audio.read.mock.invocationCallOrder[0]
    );
    expect(host.resolveChunk).toHaveBeenCalledWith('1', Buffer.from([1, 2, 3]));
    expect(host.activateTrack).not.toHaveBeenCalled();
    host.emit({ type: 'playing', trackId, epoch: 0, position: 1, seekable: true });
    await Promise.resolve();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'playing', position: 1 }));
    stream.activate(0.4, false);
    expect(host.activateTrack).toHaveBeenCalledWith(trackId, 0.4, false);
    output.dispose();
  });

  it.each(['revoked', 'oversized'] as const)(
    'rejects %s audio and closes the track with an output error',
    async (kind) => {
      const { host, output, audio, notify } = setup();
      output.start(audio, 0, notify);
      const trackId = host.meta().trackId;
      if (kind === 'revoked')
        audio.check.mockImplementation(() => {
          throw new Error('revoked');
        });
      host.request({ requestId: '1', trackId, start: 1, end: 2 });
      await Promise.resolve();
      if (kind === 'revoked') expect(audio.read).not.toHaveBeenCalled();
      expect(host.resolveChunk).not.toHaveBeenCalled();
      expect(host.rejectChunk).toHaveBeenCalledWith('1', 'PERMISSION_DENIED');
      expect(host.closeTrack).toHaveBeenCalledWith(trackId);
      expect(notify).toHaveBeenCalledWith({ type: 'error', code: 'PLAYBACK_OUTPUT_LOST' });
      output.dispose();
    }
  );

  it('aborts an in-flight old epoch and discards duplicate requests and stale events', async () => {
    const { host, output, audio, notify } = setup();
    let resolve!: (bytes: Uint8Array) => void;
    audio.read.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    const stream = output.start(audio, 0, notify);
    const trackId = host.meta().trackId;
    const request = { requestId: 'old', trackId, start: 0, end: 3 };
    host.request(request);
    stream.seek(17);
    const signal = audio.read.mock.lastCall?.[2];
    expect(signal?.aborted).toBe(true);
    expect(host.seekTrack).toHaveBeenCalledWith(trackId, 17, 1);
    resolve(Uint8Array.of(1));
    host.request(request);
    host.emit({ type: 'playing', trackId, epoch: 0, position: 0, seekable: true });
    host.emit({ type: 'time', trackId, epoch: 1, position: 17, seekable: true });
    await Promise.resolve();
    expect(audio.read).toHaveBeenCalledTimes(1);
    expect(host.resolveChunk).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'time', position: 17 }));
    output.dispose();
  });

  it('follows the native gapless handoff with the same preloaded track ID', async () => {
    const { host, output, audio, notify } = setup();
    const next = { ...audio };
    const first = output.start(audio, 0, (sample) => {
      if (sample.type === 'ended') first.close();
    });
    expect(output.preloadNext(next)).toBe(true);
    const nextId = host.meta(true).trackId;
    host.emit({
      type: 'ended',
      trackId: host.meta().trackId,
      epoch: 0,
      position: 10,
      seekable: true,
    });
    host.emit({ type: 'playing', trackId: nextId, epoch: 0, position: 0.4, seekable: true });
    await Promise.resolve();
    const stream = output.start(next, 0, notify);
    await Promise.resolve();
    stream.activate(1, false);
    expect(host.startTrack).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'playing', position: 0.4 })
    );
    expect(host.activateTrack).toHaveBeenCalledWith(nextId, 1, false);
    output.dispose();
  });

  it('broadcasts device changes and SMTC actions and releases registrations idempotently', async () => {
    const { host, output, audio, notify, smtc, device } = setup();
    audio.read.mockReturnValue(new Promise(() => {}));
    output.start(audio, 0, notify);
    host.request({ requestId: '1', trackId: host.meta().trackId, start: 0, end: 3 });
    const action = { type: 'smtc', action: 'seek', offsetSec: -5 } as const;
    host.emit(action);
    host.emit({ type: 'device-change' });
    await Promise.resolve();
    expect(notify).toHaveBeenCalledWith({ type: 'device-change' });
    expect(device).toHaveBeenCalledOnce();
    expect(smtc).toHaveBeenCalledWith(action);
    output.dispose();
    output.dispose();
    expect(audio.read.mock.lastCall?.[2]?.aborted).toBe(true);
    expect(host.unregisterEventSink).toHaveBeenCalledOnce();
    expect(host.unregisterChunkReader).toHaveBeenCalledOnce();
    expect(host.dispose).toHaveBeenCalledOnce();
  });
});

describe('PlaybackOutputFactory', () => {
  function factory(loadHost: () => typeof JsAudioEngineHost | undefined) {
    const shared = new SharedPlaybackOutput();
    const start = vi.spyOn(shared, 'start').mockReturnValue({
      engine: 'chromium',
      close: vi.fn(),
      activate: vi.fn(),
      seek: vi.fn(),
    });
    const close = vi.spyOn(shared, 'dispose');
    const beforeSwitch = vi.fn();
    const dsp = normalizeMusicDspConfig();
    const output = new PlaybackOutputFactory({
      getConfig: () => ({ audioEngine: 'native', preferredQuality: 'standard', dsp }),
      beforeSwitch,
      loadHost,
      createShared: () => shared,
      onSmtcAction: vi.fn(),
      onDeviceChange: vi.fn(),
    });
    return { output, start, close, beforeSwitch, dsp };
  }

  it.each([
    ['native-unavailable', (): undefined => undefined],
    [
      'native-unavailable',
      () => {
        throw new Error('module missing');
      },
    ],
    [
      'native-initialization-failed',
      () =>
        class extends MockHost {
          constructor() {
            super();
            throw new Error('constructor failed');
          }
        },
    ],
    [
      'native-initialization-failed',
      () =>
        class extends MockHost {
          constructor() {
            super();
            this.listOutputDevices.mockImplementation(() => {
              throw new Error('device failed');
            });
          }
        },
    ],
    [
      'native-initialization-failed',
      () =>
        class extends MockHost {
          constructor() {
            super();
            this.startTrack.mockImplementation(() => {
              throw new Error('stream failed');
            });
          }
        },
    ],
  ] as const)('uses SharedPlaybackOutput after %s', (fallbackReason, loadHost) => {
    const { output, start } = factory(loadHost);
    const { audio, notify } = setup();
    output.start(audio, 0, notify);
    expect(start).toHaveBeenCalledWith(audio, 0, notify);
    expect(output.getStatus()).toEqual({
      configured: 'native',
      active: 'chromium',
      fallbackReason,
    });
    output.dispose();
  });

  it('switches engines, tears down the old backend and applies stored DSP to the new host', () => {
    const host = new MockHost();
    const Host = vi.fn(function () {
      return host;
    }) as unknown as typeof JsAudioEngineHost;
    const { output, close, start, beforeSwitch, dsp } = factory(() => Host);
    const { audio, notify } = setup();
    output.start(audio, 0, notify);
    expect(host.setDspConfig).toHaveBeenCalledWith(JSON.stringify(dsp));
    expect(output.setEngineMode('chromium')).toEqual({
      configured: 'chromium',
      active: 'chromium',
    });
    expect(host.dispose).toHaveBeenCalledOnce();
    output.start(audio, 1, notify);
    expect(start).toHaveBeenCalledWith(audio, 1, notify);
    expect(output.setEngineMode('native')).toEqual({ configured: 'native', active: 'native' });
    expect(beforeSwitch).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledOnce();
    output.dispose();
  });

  it('uses a silent Chromium candidate while native output is occupied', () => {
    const { output, start } = factory(() => MockHost);
    const { audio, notify } = setup();
    const incumbent = output.start(audio, 0, notify);
    const candidate = output.start(audio, 0, notify);
    expect(incumbent.engine).toBe('native');
    expect(candidate.engine).toBe('chromium');
    expect(start).toHaveBeenCalledOnce();
    incumbent.close();
    output.dispose();
  });
});
