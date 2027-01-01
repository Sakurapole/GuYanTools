import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  MusicAudioQuality,
  MusicDspConfig,
  MusicHeartQueue,
  MusicPlaybackReport,
  MusicPlaybackSnapshot,
  MusicQueueRequest,
  MusicQueueSnapshot,
  MusicSong,
} from '@/contracts/music';
import type { AudioMediaMetadata } from '@guyantools/core';
import type { PlaybackSource, PlaybackState } from '@/contracts/plugin_media';
import type { FileGrantService } from '../plugin-host/services/file_grant_service';
import type { PlaybackService } from '../plugin-host/services/playback_service';
import type { MediaService } from '../plugin-host/services/media_service';
import type { PlaybackOutputFactory } from '../plugin-host/services/playback_output_factory';
import type { SmtcAction } from '../plugin-host/services/native_playback_output';
import { MUSIC_HOST_ID, MusicPlaybackController } from './music_playback_controller';
import { MusicService } from './music_service';
import { MusicSessionStore, songMetadata } from './music_session_store';
import { MusicCollectionsStore } from './music_collections';
import { MusicPlaybackReporter } from './music_playback_reporter';
import { normalizeMusicSourceSong, type MusicSourceRegistry } from './music_source_registry';

const fileTypes = ['mp3', 'flac', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac'];
const validQualities = new Set<MusicAudioQuality>(['standard', 'high', 'lossless', 'hires']);
const refreshableErrors = new Set([
  'MEDIA_SOURCE_EXPIRED',
  'PLAYBACK_OUTPUT_LOST',
  'PLAYBACK_SOURCE_DENIED',
]);
interface HeartRequest {
  revision: number;
  advance: boolean;
  failed: boolean;
  task?: Promise<void>;
}

type LocalTrack = { song: MusicSong; path: string; grant?: string };
type MusicSessionAudio = {
  output: PlaybackOutputFactory;
  getDspConfig(): MusicDspConfig;
  getPreferredQuality?(): MusicAudioQuality;
  setPreferredQuality?(quality: MusicAudioQuality): Promise<void>;
  onPendingState?(state: PlaybackState): void;
};

function elapsedPosition(state?: PlaybackState) {
  if (!state) return 0;
  const elapsed =
    state.status === 'playing'
      ? (Math.max(0, Date.now() - state.sampledAt) / 1000) * state.rate
      : 0;
  return Math.min(state.position + elapsed, state.duration ?? Infinity);
}

function coverDataUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 4 * 1024 * 1024) return undefined;
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return undefined;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.toString('base64') !== match[2]) return undefined;
  const magic =
    match[1] === 'png'
      ? Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
      : Buffer.from([255, 216, 255]);
  if (bytes.subarray(0, magic.length).equals(magic)) return value;
}

function mediaSeconds(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 31_536_000
    ? value
    : undefined;
}

export class MusicSession {
  readonly service: MusicService;
  readonly player: MusicPlaybackController;
  readonly collections = new MusicCollectionsStore(
    (song) => this.fromRequest(song),
    (snapshot) => this.store?.collectionsChanged(snapshot),
    (recent) => this.store?.recentChanged(recent)
  );
  private readonly library = new Map<string, LocalTrack>();
  private readonly paths = new Map<string, LocalTrack>();
  private readonly unsubscribe: () => void;
  private readonly reporter: MusicPlaybackReporter;
  private lastPlayback?: PlaybackState;
  private lastPlaybackRef?: string;
  private store?: MusicSessionStore;
  private pending?: PlaybackState;
  private preferredQuality: MusicAudioQuality = 'standard';
  private attemptedPreload = false;
  private heartRequest?: HeartRequest;
  private mediaSong?: MusicSong;
  private mediaDetails: Omit<AudioMediaMetadata, 'state'> = {};
  readonly fileTypes = fileTypes;

  constructor(
    sources: MusicSourceRegistry,
    playback: Pick<PlaybackService, 'handle'> &
      Partial<Pick<PlaybackService, 'prepareAudio' | 'preloadNext'>>,
    media: Pick<MediaService, 'createPreview' | 'revokePreview'>,
    private readonly files: Pick<FileGrantService, 'create' | 'revoke'>,
    private readonly notifyQueue: (queue: MusicQueueSnapshot) => void,
    sourcesChanged: () => void,
    private readonly reportError: (code: string) => void,
    private readonly audio?: MusicSessionAudio
  ) {
    this.service = new MusicService(sources);
    this.reporter = new MusicPlaybackReporter((song, report) =>
      this.sendPlaybackReport(song, report)
    );
    this.player = new MusicPlaybackController(
      playback,
      media,
      (song, quality) => this.service.getAudioSource(song, quality),
      (song) => this.localSource(song),
      audio?.output
    );
    this.unsubscribe = sources.onAvailabilityChanged(({ sourceId, available }) => {
      if (!available) this.endHeart(sourceId);
      if (!available && this.service.queue.peekNext()?.sourceId === sourceId) this.clearPreload();
      if (!available && this.service.queue.current()?.sourceId === sourceId) {
        this.reporter.flushCurrent('stopped');
        void this.player.dispose();
        this.reportError('MUSIC_SOURCE_NOT_FOUND');
      }
      sourcesChanged();
    });
  }

  async initialize(directory: string) {
    if (this.store) return;
    this.store = new MusicSessionStore(directory, () => {
      const ref = this.service.queue.current()?.ref;
      const state =
        this.pending ?? (ref && this.lastPlaybackRef === ref ? this.lastPlayback : undefined);
      return {
        ref,
        ...this.player.levels,
        position: state?.status === 'ended' ? 0 : elapsedPosition(state),
        duration: state?.duration,
      };
    });
    const [{ queue, resume, levels }, { files, collections, recent }] = await Promise.all([
      this.store.load(),
      this.store.loadLibrary(),
    ]);
    this.player.setInitialLevels(levels);
    for (const entry of files) this.restoreFile(entry?.id, entry?.path);
    // Older versions only saved files present in the last playback queue.
    const previousSize = this.library.size;
    for (const song of queue?.items ?? []) {
      if (song.sourceId === 'local')
        this.restoreFile(song.sourceSongId, queue?.localPaths?.[song.ref]);
    }
    if (this.library.size !== previousSize) this.libraryChanged();
    this.collections.restore(collections, recent, (value) => {
      try {
        const song = songMetadata(value);
        return song.sourceId === 'local' ? this.library.get(song.ref)?.song : song;
      } catch {
        return undefined;
      }
    });
    if (!queue) return;
    this.service.queue.restore(queue, queue.order);
    const song = this.service.queue.current();
    const duration =
      mediaSeconds(resume?.duration) || mediaSeconds(song?.durationMs && song.durationMs / 1000);
    // This is a paused UI snapshot only. No player, network request or file
    // grant is created until the user asks to play.
    this.pending = {
      playerId: 'music-resume',
      sourceRevision: 0,
      sequence: 0,
      status: song ? 'paused' : 'stopped',
      position: Math.min(mediaSeconds(resume?.position) ?? 0, duration ?? Infinity),
      duration,
      seekable: !!duration,
      rate: 1,
      sampledAt: Date.now(),
      ...levels,
    };
  }

  private changed(queue: MusicQueueSnapshot) {
    if (this.store) {
      this.store.queueChanged({
        items: queue.items,
        currentIndex: queue.currentIndex,
        loopMode: queue.loopMode,
        ...(queue.heart && { heart: queue.heart }),
        order: this.service.queue.shuffleOrder,
      });
    }
    this.notifyQueue(queue);
  }

  private restoreFile(id: string, file?: string) {
    if (
      typeof id !== 'string' ||
      !id ||
      id.length > 256 ||
      typeof file !== 'string' ||
      !path.isAbsolute(file) ||
      file.includes('\0') ||
      this.library.has('local:' + id) ||
      this.paths.has(file)
    )
      return;
    this.addFile(file, id);
  }

  private addFile(file: string, id: string) {
    const { name, ext } = path.parse(file);
    if (!fileTypes.includes(ext.slice(1).toLowerCase()) || !name.trim() || name.length > 1024)
      return;
    const song = normalizeMusicSourceSong({
      sourceId: 'local',
      sourceSongId: id,
      title: name,
      artists: [],
      availability: 'playable',
    });
    const track = { song, path: file };
    this.library.set(song.ref, track);
    this.paths.set(file, track);
    return track;
  }

  private libraryChanged() {
    this.store?.libraryChanged(
      Array.from(this.library.values(), ({ song, path }) => ({
        id: song.sourceSongId,
        path,
      }))
    );
  }

  async saveLibrary() {
    await this.store?.flushLibrary();
  }

  importFiles(paths: string[]) {
    const songs: MusicSong[] = [];
    const previousSize = this.library.size;
    for (const file of new Set(paths)) {
      const track = this.paths.get(file) ?? this.addFile(file, randomUUID());
      if (track) songs.push(track.song);
    }
    if (this.library.size !== previousSize) this.libraryChanged();
    return structuredClone(songs);
  }

  listLocalSongs() {
    return structuredClone(Array.from(this.library.values(), ({ song }) => song));
  }

  private localSource(song: MusicSong): PlaybackSource {
    const track = this.library.get(song.ref);
    if (!track) throw new Error('MUSIC_LOCAL_NOT_FOUND');
    if (!track.grant) {
      track.grant = this.files.create(MUSIC_HOST_ID, {
        purpose: 'plugin-input',
        rootPath: path.dirname(track.path),
        accessMode: 'read',
        maxBytes: 256 * 1024 * 1024,
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      }).id;
    }
    return { kind: 'file', grantId: track.grant, path: path.basename(track.path) };
  }

  private fromRequest(song: MusicSong) {
    const normalized = normalizeMusicSourceSong(song);
    if (normalized.sourceId === 'local') {
      const track = this.library.get(normalized.ref);
      if (!track) throw new Error('MUSIC_LOCAL_NOT_FOUND');
      return track.song;
    }
    if (!this.service.sources.get(normalized.sourceId)) throw new Error('MUSIC_SOURCE_NOT_FOUND');
    return normalized;
  }

  getPreferredQuality(): MusicAudioQuality {
    const quality = this.audio?.getPreferredQuality?.() ?? this.preferredQuality;
    return validQualities.has(quality) ? quality : 'standard';
  }

  async snapshot(): Promise<MusicPlaybackSnapshot> {
    return {
      ...(this.pending
        ? { song: this.service.queue.current(), state: this.pending, preview: false }
        : await this.player.getState()),
      queue: this.service.queue.snapshot(),
      preferredQuality: this.getPreferredQuality(),
    };
  }

  private updatePending(patch: Partial<PlaybackState>) {
    const state = this.pending;
    if (!state) throw new Error('MUSIC_PLAYER_NOT_READY');
    this.pending = { ...state, ...patch, sequence: state.sequence + 1, sampledAt: Date.now() };
    this.player.setInitialLevels(this.pending);
    this.store?.schedule();
    this.audio?.onPendingState?.(this.pending);
    return this.pending;
  }

  async command(action: 'play' | 'pause' | 'stop' | 'dispose' | 'getState') {
    if (
      action === 'dispose' ||
      action === 'stop' ||
      (action === 'pause' && this.heartRequest?.advance)
    )
      this.heartRequest = undefined;
    if (!this.pending) return this.player.command(action);
    if (action === 'play') {
      const song = this.service.queue.current();
      if (!song) throw new Error('MUSIC_PLAYER_NOT_READY');
      const pending = this.pending;
      const state = await this.player.playSong(
        song,
        this.getPreferredQuality(),
        false,
        pending.position
      );
      if (this.pending === pending) this.pending = undefined;
      return state;
    }
    if (action === 'stop' || action === 'dispose')
      return this.updatePending({ status: 'stopped', position: 0 });
    return this.pending;
  }

  async seek(position: number) {
    if (!this.pending) {
      const state = await this.player.seek(position);
      this.store?.schedule();
      return state;
    }
    if (
      !this.pending.seekable ||
      !Number.isFinite(position) ||
      position < 0 ||
      position > (this.pending.duration ?? 0)
    )
      throw new Error('MUSIC_PLAYBACK_POSITION_INVALID');
    return this.updatePending({ position });
  }

  async setVolume(volume: number) {
    return this.pending ? this.updatePending({ volume }) : this.player.setVolume(volume);
  }

  async setMuted(muted: boolean) {
    return this.pending ? this.updatePending({ muted }) : this.player.setMuted(muted);
  }

  playSong(input: MusicSong, quality?: MusicAudioQuality) {
    const targetQuality = quality ?? this.getPreferredQuality();
    if (!validQualities.has(targetQuality)) throw new Error('MUSIC_QUALITY_INVALID');
    const song = this.fromRequest(input);
    this.pending = undefined;
    this.reporter.flushCurrent('switched');
    this.clearPreload();
    this.changed(this.service.queue.replace([song]));
    return this.player.playSong(song, targetQuality);
  }

  async setQuality(quality: MusicAudioQuality) {
    if (!validQualities.has(quality)) throw new Error('MUSIC_QUALITY_INVALID');
    this.preferredQuality = quality;
    if (this.audio?.setPreferredQuality) await this.audio.setPreferredQuality(quality);
    this.clearPreload();
    const current = this.player.song;
    if (current && !this.pending && current.sourceId !== 'local') {
      const wasPlaying = this.lastPlayback?.status === 'playing' || this.player.wasPlaying;
      const positionSec =
        this.lastPlayback &&
        ['playing', 'paused', 'ready', 'loading'].includes(this.lastPlayback.status)
          ? elapsedPosition(this.lastPlayback)
          : this.player.lastPosition;
      await this.player.refreshCurrentSource({
        quality,
        positionSec,
        autoPlay: wasPlaying,
      });
      if (wasPlaying) this.preloadNext();
    }
    return this.snapshot();
  }

  endHeart(sourceId: string) {
    if (!this.service.queue.endHeart(sourceId)) return;
    this.heartRequest = undefined;
    this.changed(this.service.queue.snapshot());
  }

  // A final track can end while the source is still answering. Both the native
  // player and the manual next command wait on the same request in that case.
  private extendHeart(heart: MusicHeartQueue, advance: boolean) {
    const queue = this.service.queue;
    const previous = this.heartRequest;
    if (previous?.revision === queue.revision && !(advance && previous.failed)) {
      if (advance) previous.advance = true;
      return previous.task;
    }
    const request: HeartRequest = { revision: queue.revision, advance, failed: false };
    this.heartRequest = request;
    request.task = this.fetchHeartBatch(heart, request);
    return request.task;
  }

  private async fetchHeartBatch(heart: MusicHeartQueue, request: HeartRequest) {
    const queue = this.service.queue;
    const current = () => request === this.heartRequest && queue.revision === request.revision;
    const existing = queue.snapshot();
    const recent = new Set(existing.items.slice(-50).map((item) => item.ref));
    const playing = existing.items[existing.currentIndex]?.ref;
    try {
      const page = await this.service.getCollectionDetail(
        heart.sourceId,
        heart.collectionId,
        'heart',
        { limit: 50, offset: 0 }
      );
      if (!current()) return;
      const unique = new Map<string, MusicSong>();
      for (const song of page?.items ?? []) {
        if (song.ref !== playing && song.availability !== 'unavailable') unique.set(song.ref, song);
        if (unique.size === 50) break;
      }
      const batch = [...unique.values()];
      if (!batch.length) throw new Error('MUSIC_HEART_EMPTY');
      const fresh = batch.filter((song) => !recent.has(song.ref));
      this.heartRequest = undefined;
      this.changed(queue.appendHeartBatch(fresh.length ? fresh : batch));
      if (request.advance) {
        await this.updateQueue({ action: 'next' }).catch((cause: unknown) => {
          if (cause instanceof Error && cause.message === 'MUSIC_CANCELLED') return;
          this.reportError(cause instanceof Error ? cause.message : 'MUSIC_AUDIO_UNAVAILABLE');
        });
      } else {
        this.preloadNext();
      }
    } catch (cause) {
      if (!current()) return;
      // Do not retry on every position sample. Allow one new attempt at the boundary.
      request.failed = true;
      if (request.advance) {
        this.reportError(cause instanceof Error ? cause.message : 'MUSIC_HEART_EMPTY');
      }
    }
  }

  async updateQueue(request: MusicQueueRequest) {
    const queue = this.service.queue;
    let start: MusicSong | null = null;
    let stop = false;
    switch (request?.action) {
      case 'replace': {
        if (!Array.isArray(request.items) || request.items.length > 5000 || request.index < 0)
          throw new Error('MUSIC_QUEUE_ITEMS_INVALID');
        if (
          request.heart &&
          !this.service.sources
            .get(request.heart.sourceId)
            ?.capabilities.includes('recommendations.heart')
        )
          throw new Error('MUSIC_SOURCE_COLLECTIONS_UNSUPPORTED');
        queue.replace(
          request.items.map((item) => this.fromRequest(item)),
          request.index,
          request.heart
        );
        start = queue.current();
        break;
      }
      case 'enqueue':
        if (queue.snapshot().items.length >= 5000) throw new Error('MUSIC_QUEUE_ITEMS_INVALID');
        queue.enqueue(this.fromRequest(request.song), request.placement);
        break;
      case 'play':
        start = queue.play(request.index);
        break;
      case 'previous':
        start = queue.previous();
        break;
      case 'next': {
        const heart = queue.heartBoundary(true);
        if (heart) {
          await this.extendHeart(heart, true);
          return queue.snapshot();
        }
        start = queue.next(true);
        break;
      }
      case 'remove': {
        const removedCurrent = request.index === queue.snapshot().currentIndex;
        queue.remove(request.index);
        if (removedCurrent) {
          start = queue.current();
          stop = !start;
        }
        break;
      }
      case 'loop':
        queue.setLoopMode(request.mode);
        break;
      case 'shuffle':
        queue.shuffle();
        break;
      case 'clear':
        queue.replace([]);
        stop = true;
        break;
      default:
        throw new Error('MUSIC_QUEUE_ACTION_INVALID');
    }
    this.clearPreload();
    if (stop || start) this.pending = undefined;
    if (stop || start) this.reporter.flushCurrent(stop ? 'stopped' : 'switched');
    this.changed(queue.snapshot());
    if (stop) await this.player.dispose();
    if (start) await this.player.playSong(start, this.getPreferredQuality());
    else if (!stop) this.preloadNext();
    return queue.snapshot();
  }

  async handleShortcut(action: 'toggle' | 'previous' | 'next') {
    if (!this.service.queue.current()) return;
    try {
      await this.controlPlayback(action);
    } catch (error) {
      if (error instanceof Error && error.message === 'MUSIC_CANCELLED') return;
      this.reportError(error instanceof Error ? error.message : 'MUSIC_PLAYBACK_FAILED');
    }
  }

  private async controlPlayback(
    action: 'toggle' | 'previous' | 'next' | 'play' | 'pause' | 'stop'
  ) {
    if (action === 'next' || action === 'previous') {
      await this.updateQueue({ action });
      return;
    }
    const state = this.pending ?? (await this.player.getState()).state;
    const command = action === 'toggle' ? (state?.status === 'playing' ? 'pause' : 'play') : action;
    if (!state || (command === 'play' && state.status === 'error')) {
      if (command === 'play') {
        const song = this.service.queue.current();
        if (song) await this.player.playSong(song, this.getPreferredQuality());
      }
      return;
    }
    await this.command(command);
  }

  async onSmtcAction(event: SmtcAction) {
    if (event.action !== 'seek') return this.controlPlayback(event.action);
    const state = this.pending ?? (await this.player.getState()).state;
    if (!state?.seekable || state.duration === undefined) return;
    const elapsed =
      state.status === 'playing' ? Math.max(0, Date.now() - state.sampledAt) / 1000 : 0;
    const position =
      'positionSec' in event
        ? event.positionSec
        : state.position + elapsed * state.rate + event.offsetSec;
    if (Number.isFinite(position)) await this.seek(Math.min(state.duration, Math.max(0, position)));
  }

  onDspChanged(previous: MusicDspConfig, current: MusicDspConfig) {
    const enabled = current.gapless || current.crossfadeSec > 0;
    if (enabled === (previous.gapless || previous.crossfadeSec > 0)) return;
    this.clearPreload();
    if (enabled) this.preloadNext();
  }

  private clearPreload() {
    this.attemptedPreload = false;
    this.player.clearPreload();
  }

  private preloadNext() {
    if (this.lastPlayback?.status !== 'playing') return;
    const heart = this.service.queue.heartBoundary();
    if (heart) {
      void this.extendHeart(heart, false);
      return;
    }
    if (!this.audio || this.attemptedPreload) return;
    const { gapless, crossfadeSec } = this.audio.getDspConfig();
    if (!gapless && crossfadeSec <= 0) return;
    const next = this.service.queue.peekNext();
    if (!next) return;
    this.attemptedPreload = true;
    void this.player.preloadNext(next, this.getPreferredQuality());
  }

  private syncMediaMetadata(state: PlaybackState) {
    if (!this.audio) return;
    const song = this.player.song;
    if (song !== this.mediaSong) {
      this.mediaSong = song;
      this.mediaDetails = song
        ? {
            title: song.title,
            artist: song.artists.map(({ name }) => name).join(', '),
            album: typeof song.album?.name === 'string' ? song.album.name : undefined,
            coverDataUrl: coverDataUrl(song.coverUrl) ?? coverDataUrl(song.album?.coverUrl),
          }
        : {};
    }
    this.audio.output.updateMediaMetadata({
      ...this.mediaDetails,
      state:
        state.status === 'playing'
          ? 'playing'
          : ['paused', 'loading', 'ready'].includes(state.status)
            ? 'paused'
            : 'stopped',
      durationSec:
        mediaSeconds(state.duration) ?? mediaSeconds(song?.durationMs && song.durationMs / 1000),
      positionSec: mediaSeconds(state.position),
    });
  }

  private async sendPlaybackReport(
    song: MusicSong,
    report: Omit<MusicPlaybackReport, 'song'>
  ): Promise<void> {
    if (song.sourceId === 'local') return;
    const source = this.service.sources.get(song.sourceId);
    if (!source?.reportPlayback) return;
    await this.service.reportPlayback(song, report);
  }

  onPlayback(state: PlaybackState) {
    const code = state.error?.code ?? '';
    const expiredOrLost =
      (state.status === 'disposed' && code === 'MEDIA_SOURCE_EXPIRED') ||
      (state.status === 'error' && refreshableErrors.has(code));
    if (expiredOrLost && this.player.canAutoRefresh()) {
      const wasPlaying = this.lastPlayback?.status === 'playing' || this.player.wasPlaying;
      const positionSec =
        this.lastPlayback &&
        ['playing', 'paused', 'ready', 'loading'].includes(this.lastPlayback.status)
          ? elapsedPosition(this.lastPlayback)
          : this.player.lastPosition;
      this.player.accept(state);
      this.clearPreload();
      void this.player
        .refreshCurrentSource({
          quality: this.getPreferredQuality(),
          positionSec,
          autoPlay: wasPlaying,
          isExpiryRetry: true,
        })
        .catch((error: unknown) => {
          if (error instanceof Error && error.message === 'MUSIC_CANCELLED') return;
          this.reportError(
            error instanceof Error ? error.message : code || 'MUSIC_AUDIO_UNAVAILABLE'
          );
        });
      return false;
    }
    if (!this.player.accept(state)) return false;
    const progressOnly =
      state.status === 'playing' &&
      this.lastPlayback?.status === 'playing' &&
      this.lastPlayback.volume === state.volume &&
      this.lastPlayback.muted === state.muted;
    if (state.status !== 'disposed' && state.status !== 'error') this.pending = undefined;
    // Disposal can arrive after the controller has released its song. Freeze
    // its final position instead of extrapolating a playing clock until quit.
    this.lastPlaybackRef = this.player.song?.ref ?? this.lastPlaybackRef;
    this.lastPlayback = state;
    this.store?.schedule(progressOnly);
    this.syncMediaMetadata(state);
    this.reporter.onPlaybackState(this.service.queue.current(), state, this.player.quality);
    if (state.status === 'playing') {
      this.preloadNext();
      this.collections.recordPlayback(this.service.queue.current());
    }
    if (state.status === 'ended') {
      this.attemptedPreload = false;
      const heart = this.service.queue.heartBoundary();
      if (heart) {
        void this.extendHeart(heart, true);
        return true;
      }
      const song = this.service.queue.next();
      if (song) {
        this.changed(this.service.queue.snapshot());
        void this.player
          .playSong(song, this.getPreferredQuality(), true)
          .catch((error: unknown) => {
            if (error instanceof Error && error.message === 'MUSIC_CANCELLED') return;
            this.reportError(error instanceof Error ? error.message : 'MUSIC_AUDIO_UNAVAILABLE');
          });
        // The queue now belongs to the next song. With a prepared source its
        // loading event can already have fired inside playSong().
        return false;
      }
      this.clearPreload();
    }
    if (['stopped', 'disposed', 'error'].includes(state.status)) this.heartRequest = undefined;
    if (['paused', 'stopped', 'disposed', 'error'].includes(state.status)) this.clearPreload();
    return true;
  }

  async dispose() {
    this.heartRequest = undefined;
    this.unsubscribe();
    const saving = this.store?.flush();
    this.store = undefined;
    this.reporter.flushCurrent('stopped');
    this.clearPreload();
    await this.player.dispose();
    for (const track of this.library.values()) {
      if (track.grant) {
        try {
          this.files.revoke(MUSIC_HOST_ID, track.grant);
        } catch {
          /* Already expired. */
        }
      }
    }
    this.library.clear();
    this.paths.clear();
    this.collections.clear();
    await saving;
  }
}
