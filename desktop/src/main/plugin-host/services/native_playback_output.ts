import { randomUUID } from 'node:crypto';
import type {
  AudioChunkRequest,
  AudioEngineEvent,
  AudioMediaMetadata,
  AudioTrackMeta,
  JsAudioEngineHost,
} from '@guyantools/core';
import type { MusicDspConfig } from '@/contracts/music';
import type { PlaybackOutput, PlaybackSample, PlaybackStream } from './playback_output';
import { PLAYBACK_CHUNK_BYTES, type AuthorizedAudio } from './playback_source';

export type SmtcAction = Extract<AudioEngineEvent, { type: 'smtc' }>;
type Notify = (sample: PlaybackSample) => void;
type Playing = Extract<AudioEngineEvent, { trackId: string; position: number }>;
type Track = {
  id: string;
  audio: AuthorizedAudio;
  epoch: number;
  reads: AbortController;
  notify?: Notify;
  ended?: boolean;
  firstPlaying?: Playing;
  awaitingPromotion?: ReturnType<typeof setTimeout>;
  expiry?: ReturnType<typeof setTimeout>;
};

function parse<T>(json: string): T | undefined {
  try {
    return JSON.parse(json) as T;
  } catch {
    return undefined;
  }
}

function closeSafely(close: () => void) {
  try {
    close();
  } catch {
    // The native host may already be gone.
  }
}

export class NativePlaybackOutput implements PlaybackOutput {
  private active?: Track;
  private next?: Track;
  private disposed = false;
  private readonly inFlight = new Map<string, Track>();
  private readonly completed = new Set<string>();

  constructor(
    private readonly host: JsAudioEngineHost,
    private readonly onSmtcAction: (action: SmtcAction) => void,
    private readonly onDeviceChange: () => void
  ) {
    try {
      host.registerEventSink((json) => queueMicrotask(() => this.event(json)));
      host.registerChunkReader((json) => void this.read(json));
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  get hasActiveTrack() {
    return Boolean(this.active);
  }

  start(audio: AuthorizedAudio, position: number, notify: Notify): PlaybackStream {
    if (this.disposed || this.active) throw new Error('PLAYBACK_OUTPUT_LOST');
    audio.check();
    const prepared = position === 0 && this.next?.audio === audio ? this.next : undefined;
    const track = prepared ?? this.track(audio);
    this.active = track;
    track.notify = notify;
    try {
      if (prepared) {
        this.next = undefined;
        if (track.firstPlaying) {
          const sample = track.firstPlaying;
          queueMicrotask(() => {
            if (this.active === track && track.epoch === sample.epoch)
              this.notifyClock(track, sample);
          });
        } else {
          // Rust sends playing for a promoted track directly after the previous ended event.
          // If preloading missed that boundary, start a fresh decoder from the same grant.
          track.awaitingPromotion = setTimeout(() => this.restartPreparedTrack(track), 50);
        }
      } else {
        this.clearPreload();
        this.host.startTrack(this.metadata(track, position));
      }
    } catch (error) {
      this.closeTrack(track);
      throw error;
    }
    return {
      engine: 'native',
      preloadNext: (next) => this.active === track && this.preloadNext(next),
      activate: (volume, muted) =>
        this.control(track, () => this.host.activateTrack(track.id, volume, muted)),
      seek: (position) =>
        this.control(track, () => {
          this.host.seekTrack(track.id, position, ++track.epoch);
          this.cancelReads(track);
          track.reads = new AbortController();
        }),
      close: () => {
        if (this.active !== track) return;
        this.closeTrack(track);
        if (!track.ended) this.clearPreload();
      },
    };
  }

  preloadNext(audio: AuthorizedAudio) {
    this.clearPreload();
    if (!this.active || this.disposed) return false;
    audio.check();
    const track = this.track(audio);
    this.next = track;
    try {
      this.host.preloadNext(this.metadata(track, 0));
      return true;
    } catch (error) {
      this.closeTrack(track);
      throw error;
    }
  }

  clearPreload() {
    if (!this.next) return;
    // Close by ID too, in case Rust promoted the track before the JS event arrived.
    this.closeTrack(this.next);
    closeSafely(() => this.host.clearPreload());
  }

  listOutputDevices() {
    return this.host.listOutputDevices();
  }

  setOutputDevice(id: string | null) {
    this.host.setOutputDevice(id);
  }

  getDspConfig() {
    return this.host.getDspConfig();
  }

  setDspConfig(config: MusicDspConfig) {
    this.host.setDspConfig(JSON.stringify(config));
  }

  updateMediaMetadata(metadata: AudioMediaMetadata) {
    this.host.updateMediaMetadata(JSON.stringify(metadata));
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const track of [this.active, this.next]) {
      if (!track) continue;
      clearTimeout(track.awaitingPromotion);
      clearTimeout(track.expiry);
      this.cancelReads(track);
    }
    this.active = undefined;
    this.next = undefined;
    this.completed.clear();
    closeSafely(() => this.host.unregisterEventSink());
    closeSafely(() => this.host.unregisterChunkReader());
    closeSafely(() => this.host.dispose());
  }

  private track(audio: AuthorizedAudio): Track {
    const track: Track = { id: randomUUID(), audio, epoch: 0, reads: new AbortController() };
    if (audio.expiresAt) {
      const expire = () => {
        const delay = audio.expiresAt! - Date.now();
        if (delay <= 0) this.fail(track, 'PLAYBACK_OUTPUT_LOST');
        else {
          track.expiry = setTimeout(expire, Math.min(delay, 2_147_483_647));
          track.expiry.unref?.();
        }
      };
      expire();
    }
    return track;
  }

  private metadata(track: Track, initialPosition: number) {
    const { mime, size, replayGain } = track.audio;
    const meta: AudioTrackMeta = {
      trackId: track.id,
      mime,
      size,
      seekable: true,
      initialPosition,
      replayGain,
    };
    return JSON.stringify(meta);
  }

  private restartPreparedTrack(track: Track) {
    if (this.active !== track) return;
    this.control(track, () => {
      track.audio.check();
      this.cancelReads(track);
      this.host.closeTrack(track.id);
      track.id = randomUUID();
      track.reads = new AbortController();
      this.host.startTrack(this.metadata(track, 0));
    });
  }

  private control(track: Track, command: () => void) {
    if (this.active !== track) return;
    try {
      command();
    } catch {
      queueMicrotask(() => this.fail(track, 'PLAYBACK_OUTPUT_LOST'));
    }
  }

  private closeTrack(track: Track) {
    if (this.active === track) this.active = undefined;
    if (this.next === track) this.next = undefined;
    clearTimeout(track.awaitingPromotion);
    clearTimeout(track.expiry);
    this.cancelReads(track);
    if (!track.ended) closeSafely(() => this.host.closeTrack(track.id));
  }

  private cancelReads(track: Track) {
    track.reads.abort();
    for (const [id, owner] of this.inFlight) {
      if (owner === track)
        this.finishRequest(id, () => this.host.rejectChunk(id, 'PERMISSION_DENIED'));
    }
  }

  private fail(track: Track, code: Extract<PlaybackSample, { type: 'error' }>['code']) {
    if (this.active !== track && this.next !== track) return;
    const wasActive = this.active === track;
    this.closeTrack(track);
    if (wasActive) this.clearPreload();
    track.notify?.({ type: 'error', code });
  }

  private findTrack(trackId: string) {
    if (this.active?.id === trackId) return this.active;
    if (this.next?.id === trackId) return this.next;
  }

  private finishRequest(id: string, reply: () => void) {
    this.inFlight.delete(id);
    this.completed.add(id);
    if (this.completed.size > 1024) this.completed.delete(this.completed.values().next().value!);
    closeSafely(reply);
  }

  private async read(json: string) {
    if (this.disposed) return;
    const request = parse<AudioChunkRequest>(json);
    if (!request || typeof request.requestId !== 'string') return;
    const { requestId, trackId, start, end } = request;
    if (this.inFlight.has(requestId) || this.completed.has(requestId)) return;
    const track = this.findTrack(trackId);
    if (!track || track.ended) {
      this.finishRequest(requestId, () => this.host.rejectChunk(requestId, 'PERMISSION_DENIED'));
      return;
    }
    const { signal } = track.reads;
    const epoch = track.epoch;
    const current = () =>
      !signal.aborted && this.findTrack(trackId) === track && track.epoch === epoch;
    this.inFlight.set(requestId, track);
    try {
      track.audio.check();
      const length = end - start + 1;
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end >= track.audio.size ||
        length < 1 ||
        length > PLAYBACK_CHUNK_BYTES
      )
        throw new Error('PLAYBACK_RANGE_INVALID');
      const bytes = await track.audio.read(start, end, signal);
      if (!current()) return;
      track.audio.check();
      if (bytes.length > length || bytes.length > PLAYBACK_CHUNK_BYTES)
        throw new Error('PLAYBACK_RANGE_INVALID');
      this.host.resolveChunk(requestId, Buffer.from(bytes));
      this.finishRequest(requestId, () => undefined);
    } catch {
      if (!current()) return;
      this.finishRequest(requestId, () => this.host.rejectChunk(requestId, 'PERMISSION_DENIED'));
      this.fail(track, 'PLAYBACK_OUTPUT_LOST');
    }
  }

  private event(json: string) {
    if (this.disposed) return;
    const event = parse<AudioEngineEvent>(json);
    if (!event || typeof event !== 'object') return;
    if (event.type === 'device-change') {
      this.clearPreload();
      this.active?.notify?.({ type: 'device-change' });
      this.onDeviceChange();
    } else if (event.type === 'smtc') {
      this.onSmtcAction(event);
    } else {
      const track = this.findTrack(event.trackId);
      if (!track || track.epoch !== event.epoch || track.ended) return;
      if (event.type === 'error') {
        this.fail(
          track,
          event.code === 'PLAYBACK_DECODE_ERROR' ? event.code : 'PLAYBACK_OUTPUT_LOST'
        );
      } else if (this.active === track) {
        if (event.type === 'ended') track.ended = true;
        if (event.type === 'playing') clearTimeout(track.awaitingPromotion);
        this.notifyClock(track, event);
      } else if (!this.active && event.type === 'playing') {
        track.firstPlaying = event;
      }
    }
  }

  private notifyClock(track: Track, { type, position, duration, seekable }: Playing) {
    // A future visualizer can subscribe to a native PCM tap after the limiter.
    track.notify?.({ type, position, duration, seekable });
  }
}
