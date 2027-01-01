import type {
  MusicHistoryView,
  MusicSourceHistory,
  MusicCommentMutation,
  MusicCommentPage,
  MusicCommentQuery,
} from '@guyantools/plugin-sdk';
export type {
  MusicHistoryView,
  MusicSourceHistory,
  MusicComment,
  MusicCommentMutation,
  MusicCommentPage,
  MusicCommentQuery,
} from '@guyantools/plugin-sdk';
import type { PlaybackState } from './plugin_media';
import type {
  MusicAudioDevice,
  MusicAudioEngineMode,
  MusicAudioEngineStatus,
  MusicDspConfig,
} from './music_audio_effects';

export type {
  MusicAudioDevice,
  MusicAudioEffectPresetId,
  MusicAudioEffectsChain,
  MusicAudioEffectsConfig,
  MusicAudioEffectSnapshot,
  MusicAudioEngineMode,
  MusicAudioEngineStatus,
  MusicDspConfig,
} from './music_audio_effects';

/** Host-owned music contracts shared by the playback domain, source plugins and renderer. */

export type MusicJsonValue =
  string | number | boolean | null | MusicJsonValue[] | { [key: string]: MusicJsonValue };

export interface MusicArtist {
  id?: string;
  name: string;
}

export interface MusicAlbum {
  id?: string;
  name: string;
  coverUrl?: string;
}

export type MusicAvailability = 'playable' | 'unavailable' | 'unknown';
export type MusicAvailabilityReason = 'taken-down' | 'restricted';

export interface MusicSong {
  /** Stable host reference used by queues and persisted preferences. */
  ref: string;
  sourceId: string;
  sourceSongId: string;
  publicId?: string;
  title: string;
  artists: MusicArtist[];
  album?: MusicAlbum;
  durationMs?: number;
  coverUrl?: string;
  lyricIds?: Record<string, string>;
  availability: MusicAvailability;
  availabilityReason?: MusicAvailabilityReason;
  sourceData?: Record<string, MusicJsonValue>;
}

/** Source-plugin DTO before the host assigns a stable queue reference. */
export type MusicSourceSong = Omit<MusicSong, 'ref'>;

export interface MusicLyricWord {
  text: string;
  startTime: number;
  endTime: number;
}

export interface MusicLyricLine {
  startTime: number;
  endTime?: number;
  fullText: string;
  words?: MusicLyricWord[];
  translation?: string;
  romanization?: string;
  background?: boolean;
}

export interface MusicLyrics {
  lines: MusicLyricLine[];
  sourceId?: string;
  matchedSongRef?: string;
  isPureMusic?: boolean;
}

export type MusicAudioQuality = 'standard' | 'high' | 'lossless' | 'hires';

export interface MusicReplayGain {
  trackGain?: number;
  albumGain?: number;
  trackPeak?: number;
  albumPeak?: number;
}

export interface MusicAudioDescriptor {
  url: string;
  expiresAt?: number;
  quality?: MusicAudioQuality;
  preview?: boolean;
  clipStartMs?: number;
  replayGain?: MusicReplayGain;
}

export type MusicPlaybackReportState = 'started' | 'playing' | 'paused' | 'ended';
export type MusicPlaybackEndReason = 'completed' | 'switched' | 'stopped';

export interface MusicPlaybackReport {
  song: MusicSourceSong;
  sessionId: string;
  progress: number;
  duration?: number;
  playedSec?: number;
  state: MusicPlaybackReportState;
  endReason?: MusicPlaybackEndReason;
  quality?: MusicAudioQuality;
  sourceContextId?: string;
}

export interface MusicPageRequest {
  limit: number;
  offset: number;
}

export interface MusicPage<T> {
  items: T[];
  hasMore: boolean;
  total?: number;
  nextOffset?: number;
}

export type MusicSourceCapability =
  | 'search'
  | 'songs'
  | 'playback.audio'
  | 'lyrics'
  | 'auth'
  | 'library'
  | 'catalog'
  | 'recommendations'
  | 'recommendations.daily'
  | 'recommendations.daily-playlists'
  | 'recommendations.heart'
  | `history.${MusicHistoryView}`
  | 'comments'
  | 'comments.replies'
  | 'comments.write'
  | 'comments.like'
  | 'mutations'
  | 'reports'
  | 'covers';

export interface MusicSourceSearchContext {
  session?: string;
}

export interface MusicSourceAuthState {
  status: 'signed-out' | 'checking' | 'signed-in' | 'error';
  accountId?: string;
  nickname?: string;
  avatarUrl?: string;
  message?: string;
  sessionId?: string;
  qrUrl?: string;
  qrImage?: string;
  pollAfterMs?: number;
  expiresAt?: number;
}

export type MusicSourceCollectionKind =
  'playlist' | 'favorites' | 'album' | 'recent' | 'cloud' | 'daily' | 'heart';

export type MusicSourceSection =
  | 'playlists'
  | 'recommend'
  | 'explore'
  | 'albums'
  | 'favorites'
  | 'recent'
  | 'cloud'
  | 'daily'
  | 'daily-playlists'
  | 'heart';

export type MusicSourceMutation =
  { action: 'addToPlaylist'; playlistId: string } | { action: 'setFavorite'; liked: boolean };

export interface MusicSourceCollection {
  /** True only for playlists the current account can add tracks to. */
  writable?: boolean;
  id: string;
  sourceId: string;
  kind: MusicSourceCollectionKind;
  title: string;
  subtitle?: string;
  description?: string;
  coverUrl?: string;
  trackCount?: number;
  creator?: string;
  tags?: string[];
  items?: MusicSourceSong[];
  /** Next raw offset for an embedded first page, null if complete. Omit for a preview only. */
  itemsNextOffset?: number | null;
}

export interface MusicSourceCollectionDetail {
  collection: MusicSourceCollection;
  items: MusicSourceSong[];
  hasMore?: boolean;
  nextOffset?: number;
  total?: number;
}

export interface MusicRemoteCollection extends Omit<MusicSourceCollection, 'items'> {
  items?: MusicSong[];
}

export interface MusicRemoteCollectionDetail {
  collection: MusicRemoteCollection;
  items: MusicSong[];
  hasMore?: boolean;
  nextOffset?: number;
  total?: number;
}

export interface MusicSourceDefinition {
  id: string;
  displayName: string;
  shortName?: string;
  capabilities: readonly MusicSourceCapability[];
  search?: (
    query: string,
    page: MusicPageRequest,
    context?: MusicSourceSearchContext
  ) => Promise<MusicPage<MusicSourceSong>>;
  getSong?: (sourceSongId: string) => Promise<MusicSourceSong | null>;
  getAudioSource?: (
    song: MusicSourceSong,
    quality: MusicAudioQuality
  ) => Promise<MusicAudioDescriptor | null>;
  getLyrics?: (song: MusicSourceSong) => Promise<MusicLyrics | null>;
  reportPlayback?: (report: MusicPlaybackReport) => Promise<void>;
  getHistory?: (view: MusicHistoryView) => Promise<MusicSourceHistory>;
  listComments?: (song: MusicSourceSong, query: MusicCommentQuery) => Promise<MusicCommentPage>;
  mutateComment?: (song: MusicSourceSong, change: MusicCommentMutation) => Promise<void>;
  getFavoriteState?: (sourceSongId: string) => Promise<boolean>;
  mutateCollection?: (song: MusicSourceSong, change: MusicSourceMutation) => Promise<void>;
  getAvailability?: (song: MusicSourceSong) => MusicAvailabilityRecord;
  getAuthState?: () => Promise<MusicSourceAuthState>;
  login?: (method?: string) => Promise<MusicSourceAuthState>;
  logout?: () => Promise<void>;
  listCollections?: (
    section: MusicSourceSection,
    page?: MusicPageRequest
  ) => Promise<MusicPage<MusicSourceCollection>>;
  getCollectionDetail?: (
    collectionId: string,
    kind: MusicSourceCollectionKind,
    page?: MusicPageRequest
  ) => Promise<MusicSourceCollectionDetail | null>;
}

export interface MusicAvailabilityRecord {
  state: MusicAvailability;
  reason?: MusicAvailabilityReason;
  label?: string;
}

export interface MusicSourceAvailabilityChanged {
  sourceId: string;
  available: boolean;
}

export type MusicLoopMode = 'off' | 'one' | 'all' | 'shuffle';

export type MusicHistory = MusicSourceHistory<MusicSong, MusicRemoteCollection>;

export interface MusicHeartQueue {
  sourceId: string;
  collectionId: string;
}

export interface MusicQueueSnapshot {
  heart?: MusicHeartQueue;
  items: MusicSong[];
  currentIndex: number;
  version: number;
  loopMode: MusicLoopMode;
}

export interface MusicAnalysisFrame {
  sampledAt: number;
  power: number;
  bands: {
    bass: number;
    lowMid: number;
    mid: number;
    vocal: number;
    treble: number;
  };
  spectrum?: Uint8Array;
}

export type MusicQueueRequest =
  | { action: 'replace'; items: MusicSong[]; index: number; heart?: MusicHeartQueue }
  | { action: 'enqueue'; song: MusicSong; placement?: 'next' | 'last' }
  | { action: 'play' | 'remove'; index: number }
  | { action: 'loop'; mode: MusicLoopMode }
  | { action: 'next' | 'previous' | 'clear' | 'shuffle' };

export interface MusicPlaybackSnapshot {
  song: MusicSong | null;
  state: PlaybackState | null;
  queue: MusicQueueSnapshot;
  preview: boolean;
  preferredQuality: MusicAudioQuality;
  actualQuality?: MusicAudioQuality;
}

export type MusicSourceInfo = Pick<
  MusicSourceDefinition,
  'id' | 'displayName' | 'shortName' | 'capabilities'
>;

export interface MusicPlaylistDetails {
  name: string;
  description: string;
  tags: string[];
}

export interface MusicPlaylist extends MusicPlaylistDetails {
  id: string;
  items: MusicSong[];
}

export interface MusicCollections {
  version: number;
  favorites: MusicPlaylist;
  playlists: MusicPlaylist[];
  recent: MusicSong[];
}

export type MusicCollectionRequest =
  | { action: 'create'; details: MusicPlaylistDetails; items?: MusicSong[] }
  | { action: 'edit'; id: string; details: MusicPlaylistDetails }
  | { action: 'delete'; id: string }
  | { action: 'move'; id: string; direction: -1 | 1 }
  | { action: 'add'; id: string; items: MusicSong[] }
  | { action: 'remove'; id: string; ref: string };

export interface MusicHostApi {
  listAudioDevices: () => Promise<MusicAudioDevice[]>;
  setAudioDevice: (deviceId: string | null) => Promise<MusicDspConfig>;
  getDspConfig: () => Promise<MusicDspConfig>;
  setDspConfig: (config: MusicDspConfig) => Promise<MusicDspConfig>;
  getAudioEngineStatus: () => Promise<MusicAudioEngineStatus>;
  setAudioEngineMode: (mode: MusicAudioEngineMode) => Promise<MusicAudioEngineStatus>;
  onAudioDevicesChanged: (listener: () => void) => () => void;
  listSources: () => Promise<readonly MusicSourceInfo[]>;
  onSourcesChanged: (listener: () => void) => () => void;
  getSourceAuthState: (sourceId: string) => Promise<MusicSourceAuthState>;
  loginSource: (sourceId: string, method?: string) => Promise<MusicSourceAuthState>;
  logoutSource: (sourceId: string) => Promise<void>;
  search: (
    sourceId: string,
    query: string,
    page?: MusicPageRequest
  ) => Promise<MusicPage<MusicSong>>;
  listSourceCollections: (
    sourceId: string,
    section: MusicSourceSection,
    page?: MusicPageRequest
  ) => Promise<MusicPage<MusicRemoteCollection>>;
  getSourceHistory: (sourceId: string, view: MusicHistoryView) => Promise<MusicHistory>;
  listComments: (song: MusicSong, query: MusicCommentQuery) => Promise<MusicCommentPage>;
  mutateComment: (song: MusicSong, change: MusicCommentMutation) => Promise<void>;
  getSourceFavorite: (sourceId: string, sourceSongId: string) => Promise<boolean>;
  mutateSourceCollection: (song: MusicSong, change: MusicSourceMutation) => Promise<void>;
  getSourceCollectionDetail: (
    sourceId: string,
    collectionId: string,
    kind: MusicSourceCollectionKind,
    page?: MusicPageRequest
  ) => Promise<MusicRemoteCollectionDetail | null>;
  getLyrics: (song: MusicSong) => Promise<MusicLyrics | null>;
  readCoverDataUrl?: (url: string) => Promise<string | null>;
  importFiles: () => Promise<MusicSong[]>;
  listLocalSongs: () => Promise<MusicSong[]>;
  getCollections: () => Promise<MusicCollections>;
  updateCollections: (request: MusicCollectionRequest) => Promise<MusicCollections>;
  queue: (request: MusicQueueRequest) => Promise<MusicQueueSnapshot>;
  onQueueChange: (listener: (queue: MusicQueueSnapshot) => void) => () => void;
  playSong: (song: MusicSong, quality?: MusicAudioQuality) => Promise<PlaybackState>;
  command: (action: 'play' | 'pause' | 'stop' | 'dispose' | 'getState') => Promise<PlaybackState>;
  seek: (position: number) => Promise<PlaybackState>;
  setVolume: (volume: number) => Promise<PlaybackState>;
  setMuted: (muted: boolean) => Promise<PlaybackState>;
  setQuality: (quality: MusicAudioQuality) => Promise<MusicPlaybackSnapshot>;
  getPlaybackState: () => Promise<MusicPlaybackSnapshot>;
  onPlaybackState: (listener: (state: PlaybackState) => void) => () => void;
  onPlaybackError: (listener: (code: string) => void) => () => void;
  onAnalysis: (listener: (frame: MusicAnalysisFrame) => void) => () => void;
}
