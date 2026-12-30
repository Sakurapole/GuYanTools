import type { MediaService } from '../plugin-host/services/media_service';
import type { PlaybackService } from '../plugin-host/services/playback_service';
import type { AuthorizedAudio, PlaybackContext } from '../plugin-host/services/playback_source';
import type { PlaybackOutputFactory } from '../plugin-host/services/playback_output_factory';
import type {
  MusicAudioDescriptor,
  MusicAudioQuality,
  MusicReplayGain,
  MusicSong,
} from '@/contracts/music';
import type { PlaybackSource, PlaybackState } from '@/contracts/plugin_media';

export const MUSIC_HOST_ID = 'guyantools.music-host';

type ResolvedTrack = {
  source: PlaybackSource;
  grant?: string;
  preview: boolean;
  quality?: MusicAudioQuality;
  expiresAt?: number;
  replayGain?: MusicReplayGain;
};
type PreloadedTrack = ResolvedTrack & {
  ref: string;
  requestedQuality: MusicAudioQuality;
  audio: AuthorizedAudio;
};

const EXPIRY_LEAD_MS = 45_000;
const PRELOAD_MIN_TTL_MS = 60_000;
const RETRY_RESET_AFTER_PLAYING_MS = 30_000;

function replayGain(descriptor: MusicAudioDescriptor): MusicReplayGain | undefined {
  const input = descriptor.replayGain;
  if (!input) return;
  const output: MusicReplayGain = {};
  for (const key of ['trackGain', 'albumGain', 'trackPeak', 'albumPeak'] as const) {
    const value = input[key];
    if (typeof value === 'number' && Number.isFinite(value) && (!key.endsWith('Peak') || value > 0))
      output[key] = value;
  }
  return Object.keys(output).length ? output : undefined;
}

export class MusicPlaybackController {
  private playerId?: string;
  private currentSong?: MusicSong;
  private previewGrantId?: string;
  private revision = 0;
  private volume = 1;
  private muted = false;
  private preview = false;
  private requestedQuality: MusicAudioQuality = 'standard';
  private actualQuality?: MusicAudioQuality;
  private sourceExpiresAt?: number;
  private refreshRetryCount = 0;
  private playingSince?: number;
  private lastPositionSec = 0;
  private lastWasPlaying = false;
  private preloadRequest?: AbortController;
  private preloaded?: PreloadedTrack;
  private readonly context: PlaybackContext = {
    runtimeId: 0,
    workspaceId: 'music-host',
    pluginId: MUSIC_HOST_ID,
    pluginRoot: process.cwd(),
    assertPermission: () => undefined,
  };

  constructor(
    private readonly playback: Pick<PlaybackService, 'handle'> &
      Partial<Pick<PlaybackService, 'prepareAudio' | 'preloadNext'>>,
    private readonly media: Pick<MediaService, 'createPreview' | 'revokePreview'>,
    private readonly getAudio: (
      song: MusicSong,
      quality: MusicAudioQuality
    ) => Promise<MusicAudioDescriptor | null>,
    private readonly getLocal?: (song: MusicSong) => PlaybackSource,
    private readonly output?: Pick<PlaybackOutputFactory, 'clearPreload' | 'getStatus'>
  ) {}

  private revoke(grant?: string) {
    if (!grant) return;
    try {
      this.media.revokePreview(MUSIC_HOST_ID, grant);
    } catch {
      // Expired leases can already have been removed by the media service.
    }
  }

  get song() {
    return this.currentSong;
  }

  get quality() {
    return this.actualQuality;
  }

  get lastPosition() {
    return this.lastPositionSec;
  }

  get wasPlaying() {
    return this.lastWasPlaying;
  }

  get levels() {
    return { volume: this.volume, muted: this.muted };
  }

  setInitialLevels({ volume, muted }: Pick<PlaybackState, 'volume' | 'muted'>) {
    this.volume = volume;
    this.muted = muted;
  }

  canAutoRefresh() {
    return Boolean(
      this.currentSong && this.currentSong.sourceId !== 'local' && this.refreshRetryCount < 1
    );
  }

  isSourceExpiringSoon(leadMs = EXPIRY_LEAD_MS) {
    return Boolean(
      this.currentSong &&
      this.currentSong.sourceId !== 'local' &&
      (!this.playerId ||
        (this.sourceExpiresAt !== undefined && Date.now() >= this.sourceExpiresAt - leadMs))
    );
  }

  private async resolveTrack(
    song: MusicSong,
    quality: MusicAudioQuality,
    signal?: AbortSignal
  ): Promise<ResolvedTrack> {
    if (song.sourceId === 'local' && this.getLocal)
      return { source: this.getLocal(song), preview: false };
    const descriptor = await this.getAudio(song, quality);
    signal?.throwIfAborted();
    if (!descriptor?.url || (descriptor.expiresAt && descriptor.expiresAt <= Date.now()))
      throw new Error('MUSIC_AUDIO_UNAVAILABLE');
    const created =
      typeof descriptor.expiresAt === 'number' && Number.isFinite(descriptor.expiresAt)
        ? await this.media.createPreview(
            MUSIC_HOST_ID,
            descriptor.url,
            undefined,
            undefined,
            undefined,
            { expiresAt: descriptor.expiresAt }
          )
        : await this.media.createPreview(MUSIC_HOST_ID, descriptor.url);
    const grant = created.id;
    if (signal?.aborted) {
      this.revoke(grant);
      signal.throwIfAborted();
    }
    const grantExpiresAt = Date.parse(created.expiresAt);
    const expiresAt = Math.min(
      typeof descriptor.expiresAt === 'number' && Number.isFinite(descriptor.expiresAt)
        ? descriptor.expiresAt
        : Infinity,
      Number.isFinite(grantExpiresAt) ? grantExpiresAt : Infinity
    );
    return {
      source: { kind: 'preview', grantId: grant },
      grant,
      preview: !!descriptor.preview,
      quality: descriptor.quality ?? quality,
      expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined,
      replayGain: replayGain(descriptor),
    };
  }

  async preloadNext(song: MusicSong, quality: MusicAudioQuality = this.requestedQuality) {
    const playerId = this.playerId;
    if (
      !playerId ||
      !this.playback.prepareAudio ||
      !this.playback.preloadNext ||
      this.output?.getStatus().active !== 'native'
    )
      return;
    this.clearPreload();
    const request = new AbortController();
    this.preloadRequest = request;
    let resolved: ResolvedTrack | undefined;
    try {
      resolved = await this.resolveTrack(song, quality, request.signal);
      const audio = await this.playback.prepareAudio(
        this.context,
        resolved.source,
        resolved.replayGain,
        request.signal
      );
      request.signal.throwIfAborted();
      if (this.playback.preloadNext(this.context, playerId, audio))
        this.preloaded = { ...resolved, ref: song.ref, requestedQuality: quality, audio };
    } catch {
      // The regular play request can resolve a fresh source if preloading fails.
    } finally {
      if (this.preloadRequest === request) this.preloadRequest = undefined;
      if (resolved && this.preloaded?.source !== resolved.source) this.revoke(resolved.grant);
    }
  }

  clearPreload() {
    this.preloadRequest?.abort();
    this.preloadRequest = undefined;
    this.output?.clearPreload();
    this.revoke(this.preloaded?.grant);
    this.preloaded = undefined;
  }

  private takePreloaded(song: MusicSong, quality: MusicAudioQuality, usePrepared: boolean) {
    if (
      usePrepared &&
      this.preloaded?.ref === song.ref &&
      this.preloaded.requestedQuality === quality &&
      (!this.preloaded.expiresAt || this.preloaded.expiresAt - Date.now() > PRELOAD_MIN_TTL_MS)
    ) {
      try {
        this.preloaded.audio.check();
        const prepared = this.preloaded;
        this.preloaded = undefined;
        return prepared;
      } catch {
        // Expired grants are fetched again by the ordinary start path.
      }
    }
    this.clearPreload();
  }

  private async startResolvedTrack(options: {
    song: MusicSong;
    quality: MusicAudioQuality;
    naturalEnd: boolean;
    positionSec: number;
    autoPlay: boolean;
    resetRetry: boolean;
  }) {
    const { song, quality, naturalEnd, positionSec, autoPlay, resetRetry } = options;
    const revision = ++this.revision;
    const previous = this.playerId;
    const startPosition = Number.isFinite(positionSec) && positionSec > 0 ? positionSec : 0;
    const prepared =
      startPosition === 0 ? this.takePreloaded(song, quality, naturalEnd) : undefined;
    if (startPosition > 0) this.clearPreload();
    if (resetRetry) this.refreshRetryCount = 0;
    let oldGrant: string | undefined;
    try {
      if (previous && !naturalEnd)
        await this.playback.handle(this.context, { action: 'stop', playerId: previous });
      const track = prepared ?? (await this.resolveTrack(song, quality));
      if (revision !== this.revision) {
        this.revoke(track.grant);
        throw new Error('MUSIC_CANCELLED');
      }
      const { source, grant, replayGain } = track;
      oldGrant = this.previewGrantId;
      this.previewGrantId = grant;
      this.currentSong = structuredClone(song);
      this.preview = track.preview;
      this.requestedQuality = quality;
      this.actualQuality = track.quality;
      this.sourceExpiresAt = track.expiresAt;
      this.lastPositionSec = startPosition;
      this.lastWasPlaying = autoPlay;
      this.playingSince = undefined;
      const request = previous
        ? { action: 'setSource' as const, playerId: previous, source }
        : {
            action: 'createPlayer' as const,
            options: { source, volume: this.volume, muted: this.muted },
          };
      const hostSource =
        replayGain || prepared || startPosition > 0
          ? {
              ...(replayGain ? { replayGain } : {}),
              ...(prepared ? { prepared: prepared.audio } : {}),
              ...(startPosition > 0 ? { initialPosition: startPosition } : {}),
            }
          : undefined;
      const state = hostSource
        ? await this.playback.handle(this.context, request, hostSource)
        : await this.playback.handle(this.context, request);
      if (revision !== this.revision) {
        if (!previous)
          await this.playback.handle(this.context, { action: 'dispose', playerId: state.playerId });
        throw new Error('MUSIC_CANCELLED');
      }
      this.playerId = state.playerId;
      if (!autoPlay) return state;
      return await this.playback.handle(this.context, { action: 'play', playerId: state.playerId });
    } catch (error) {
      if (revision === this.revision) await this.dispose();
      throw error;
    } finally {
      // The old grant must outlive setSource, which checks it before switching.
      this.revoke(oldGrant);
    }
  }

  async playSong(
    song: MusicSong,
    quality: MusicAudioQuality = 'standard',
    naturalEnd = false,
    positionSec = 0
  ) {
    return this.startResolvedTrack({
      song,
      quality,
      naturalEnd,
      positionSec,
      autoPlay: true,
      resetRetry: true,
    });
  }

  async refreshCurrentSource(options: {
    quality?: MusicAudioQuality;
    positionSec?: number;
    autoPlay: boolean;
    isExpiryRetry?: boolean;
  }): Promise<PlaybackState> {
    const song = this.currentSong;
    if (!song) throw new Error('MUSIC_PLAYER_NOT_READY');
    if (song.sourceId === 'local') {
      if (options.autoPlay && this.playerId) return this.command('play');
      return this.command('getState');
    }
    if (options.isExpiryRetry) this.refreshRetryCount += 1;
    const positionSec =
      typeof options.positionSec === 'number' && Number.isFinite(options.positionSec)
        ? Math.max(0, options.positionSec)
        : this.lastPositionSec;
    return this.startResolvedTrack({
      song: structuredClone(song),
      quality: options.quality ?? this.requestedQuality,
      naturalEnd: false,
      positionSec,
      autoPlay: options.autoPlay,
      resetRetry: !options.isExpiryRetry,
    });
  }

  accept(state: PlaybackState) {
    if (this.playerId && this.playerId !== state.playerId) return false;
    if (['ready', 'playing', 'paused', 'loading'].includes(state.status) || state.position > 0) {
      this.lastPositionSec = Math.max(0, state.position);
    }
    if (state.status === 'playing') {
      this.lastWasPlaying = true;
      const now = Date.now();
      if (!this.playingSince) this.playingSince = now;
      else if (now - this.playingSince >= RETRY_RESET_AFTER_PLAYING_MS) this.refreshRetryCount = 0;
    } else if (['paused', 'stopped', 'ended'].includes(state.status)) {
      this.lastWasPlaying = false;
      this.playingSince = undefined;
    } else if (state.status === 'error' || state.status === 'disposed') {
      this.playingSince = undefined;
    }
    if (state.status === 'disposed' && this.playerId === state.playerId) this.playerId = undefined;
    return true;
  }

  command(action: 'play' | 'pause' | 'stop' | 'dispose' | 'getState'): Promise<PlaybackState> {
    if (action === 'play' && this.isSourceExpiringSoon()) {
      return this.refreshCurrentSource({
        positionSec: this.lastPositionSec,
        autoPlay: true,
        isExpiryRetry: true,
      });
    }
    if (!this.playerId) throw new Error('MUSIC_PLAYER_NOT_READY');
    if (action === 'dispose') return this.disposePlayer(this.playerId);
    if (action === 'pause' || action === 'stop') {
      this.lastWasPlaying = false;
      this.playingSince = undefined;
      this.clearPreload();
    }
    return this.playback.handle(this.context, { action, playerId: this.playerId });
  }

  async seek(position: number) {
    if (this.isSourceExpiringSoon()) {
      return this.refreshCurrentSource({
        positionSec: position,
        autoPlay: this.lastWasPlaying,
        isExpiryRetry: true,
      });
    }
    if (!this.playerId) throw new Error('MUSIC_PLAYER_NOT_READY');
    if (Number.isFinite(position) && position >= 0) this.lastPositionSec = position;
    return this.playback.handle(this.context, {
      action: 'seek',
      playerId: this.playerId,
      position,
    });
  }

  async setVolume(volume: number) {
    if (!this.playerId) throw new Error('MUSIC_PLAYER_NOT_READY');
    const state = await this.playback.handle(this.context, {
      action: 'setVolume',
      playerId: this.playerId,
      volume,
    });
    this.volume = state.volume;
    return state;
  }

  async setMuted(muted: boolean) {
    if (!this.playerId) throw new Error('MUSIC_PLAYER_NOT_READY');
    const state = await this.playback.handle(this.context, {
      action: 'setMuted',
      playerId: this.playerId,
      muted,
    });
    this.muted = state.muted;
    return state;
  }

  async getState() {
    const state = this.playerId ? await this.command('getState') : null;
    return {
      song: this.currentSong ? structuredClone(this.currentSong) : null,
      state,
      preview: this.preview,
      actualQuality: this.actualQuality,
    };
  }

  private async disposePlayer(playerId: string) {
    const grant = this.previewGrantId;
    this.reset();
    try {
      return await this.playback.handle(this.context, { action: 'dispose', playerId });
    } finally {
      this.revoke(grant);
    }
  }

  private reset() {
    this.clearPreload();
    this.revision++;
    this.playerId = undefined;
    this.currentSong = undefined;
    this.previewGrantId = undefined;
    this.preview = false;
    this.actualQuality = undefined;
    this.sourceExpiresAt = undefined;
    this.refreshRetryCount = 0;
    this.playingSince = undefined;
    this.lastPositionSec = 0;
    this.lastWasPlaying = false;
  }

  async dispose() {
    if (this.playerId) await this.disposePlayer(this.playerId);
    else {
      this.revoke(this.previewGrantId);
      this.reset();
    }
  }
}
