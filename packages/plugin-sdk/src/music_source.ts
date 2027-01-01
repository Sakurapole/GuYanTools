import type { PluginRuntimeInvoke, PluginRuntimeSubscribe } from './runtime.js';

export type MusicJsonValue =
  | string
  | number
  | boolean
  | null
  | MusicJsonValue[]
  | { [key: string]: MusicJsonValue };

/** Shared song shape returned by a music source plugin. `ref` is filled by the host when omitted. */
export interface MusicSong {
  ref?: string;
  sourceId: string;
  sourceSongId: string;
  publicId?: string;
  title: string;
  artists: Array<{ id?: string; name: string }>;
  album?: { id?: string; name: string; coverUrl?: string };
  durationMs?: number;
  coverUrl?: string;
  lyricIds?: Record<string, string>;
  availability?: 'playable' | 'unavailable' | 'unknown';
  availabilityReason?: 'taken-down' | 'restricted';
  sourceData?: Record<string, MusicJsonValue>;
}

/** Source-plugin DTO before the host assigns its stable queue reference. */
export type MusicSourceSong = Omit<MusicSong, 'ref'>;

export type MusicAudioQuality = 'standard' | 'high' | 'lossless' | 'hires';

export interface MusicAudioDescriptor {
  url: string;
  quality?: MusicAudioQuality;
  expiresAt?: number;
  preview?: boolean;
  clipStartMs?: number;
  replayGain?: { trackGain?: number; albumGain?: number };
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
  format?: 'lrc' | 'yrc' | 'ttml' | 'plain';
}

export type MusicLyricsResult = MusicLyrics;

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

export type MusicHistoryView =
  | 'day'
  | 'week'
  | 'month'
  | 'year'
  | 'total'
  | 'song'
  | 'playlist'
  | 'album'
  | 'video'
  | 'voice'
  | 'dj'
  | 'radio'
  | 'mv';

export interface MusicSourceHistory<S = MusicSourceSong, C = MusicSourceCollection> {
  /** Counts and time belong to the selected report, never to the queue item. */
  listenSeconds?: number;
  durationText?: string;
  listenCount?: number;
  listenDays?: number;
  highlights?: string[];
  partial?: boolean;
  rows: Array<{
    song?: S;
    collection?: C;
    title?: string;
    subtitle?: string;
    coverUrl?: string;
    playedAt?: number;
    playCount?: number;
    listenSeconds?: number;
  }>;
}

export interface MusicComment {
  id: string;
  author: string;
  avatarUrl?: string;
  content: string;
  /** Epoch milliseconds. */
  createdAt?: number;
  likeCount?: number;
  liked?: boolean;
  replyCount?: number;
  replyTo?: { author: string; content: string };
}

export interface MusicCommentQuery extends MusicPageRequest {
  sort: 'hot' | 'latest';
  parentId?: string;
  cursor?: string;
}

export interface MusicCommentPage extends MusicPage<MusicComment> {
  nextCursor?: string;
}

export type MusicCommentMutation =
  | { action: 'publish'; content: string; replyToId?: string }
  | { action: 'setLike'; commentId: string; liked: boolean };

export type MusicSourceErrorCode =
  | 'auth-required'
  | 'not-playable'
  | 'preview-only'
  | 'subscription-required'
  | 'region-restricted'
  | 'network'
  | 'invalid-response'
  | 'unavailable';

export type MusicAvailability = 'playable' | 'unavailable' | 'unknown';
export type MusicAvailabilityReason = 'taken-down' | 'restricted';

export interface MusicAvailabilityRecord {
  state: MusicAvailability;
  reason?: MusicAvailabilityReason;
  label?: string;
}

export interface MusicSourceErrorDetails {
  httpStatus?: number;
  retryAfterMs?: number;
  cause?: unknown;
}

export interface MusicSourceError extends Error {
  readonly code: MusicSourceErrorCode;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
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
  | 'playlist'
  | 'favorites'
  | 'album'
  | 'recent'
  | 'cloud'
  | 'daily'
  | 'heart';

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

export interface MusicSourceDefinition {
  id: string;
  displayName: string;
  shortName?: string;
  capabilities: ReadonlyArray<
    | 'search'
    | 'songs'
    | 'playback.audio'
    | 'lyrics'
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
    | 'auth'
    | 'library'
    | 'covers'
  >;
  search?: (query: string, page: MusicPageRequest) => Promise<MusicPage<MusicSourceSong>>;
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

export interface MusicSourceDescriptor {
  id: string;
  displayName: string;
  shortName?: string;
  capabilities: MusicSourceDefinition['capabilities'];
}

export interface MusicSourceHandle {
  readonly id: string;
  unregister(): Promise<void>;
  changed(): Promise<void>;
}

export interface MusicSourceRegistryApi {
  register(definition: MusicSourceDefinition): Promise<MusicSourceHandle>;
}

function assertDefinition(definition: MusicSourceDefinition) {
  if (!definition || !/^[a-z][a-z0-9-]{1,63}$/.test(definition.id))
    throw new Error('MUSIC_SOURCE_INVALID_ID');
  if (!definition.displayName || !Array.isArray(definition.capabilities) || definition.capabilities.length === 0)
    throw new Error('MUSIC_SOURCE_INVALID_DEFINITION');
  if (
    definition.capabilities.includes('mutations') &&
    (!definition.getFavoriteState || !definition.mutateCollection)
  )
    throw new Error('MUSIC_SOURCE_MUTATIONS_MISSING');
  const caps = definition.capabilities;
  if (caps.some((cap) => cap.startsWith('history.')) && typeof definition.getHistory !== 'function')
    throw new Error('MUSIC_SOURCE_HISTORY_MISSING');
  if (
    caps.some((cap) => cap.startsWith('recommendations.')) &&
    (!caps.includes('recommendations') ||
      typeof definition.listCollections !== 'function' ||
      typeof definition.getCollectionDetail !== 'function')
  )
    throw new Error('MUSIC_SOURCE_RECOMMENDATIONS_MISSING');
  if (
    (caps.includes('comments') && typeof definition.listComments !== 'function') ||
    (caps.some((cap) => cap.startsWith('comments.')) && !caps.includes('comments')) ||
    ((caps.includes('comments.write') || caps.includes('comments.like')) &&
      typeof definition.mutateComment !== 'function')
  )
    throw new Error('MUSIC_SOURCE_COMMENTS_MISSING');
}

/** Creates the source registry transport. Handler functions remain in the plugin worker. */
export function createMusicSourceApi(
  invoke: PluginRuntimeInvoke,
  subscribe?: PluginRuntimeSubscribe
): MusicSourceRegistryApi {
  const handlers = new Map<string, MusicSourceDefinition>();
  subscribe?.('plugin-runtime:music:sources:invoke', (payload) => {
    const input = payload as {
      requestId?: string;
      sourceId?: string;
      operation?: string;
      args?: unknown[];
    };
    if (!input?.requestId || !input.sourceId || !input.operation) return;
    const definition = handlers.get(input.sourceId);
    const handler = definition?.[input.operation as keyof MusicSourceDefinition];
    if (typeof handler !== 'function') {
      void invoke('plugin-runtime:music:sources:respond', input.requestId, {
        ok: false,
        error: { code: 'MUSIC_SOURCE_OPERATION_UNAVAILABLE', message: input.operation },
      });
      return;
    }
    Promise.resolve()
      .then(() => (handler as (...args: unknown[]) => unknown)(...(input.args ?? [])))
      .then((result) =>
        invoke('plugin-runtime:music:sources:respond', input.requestId, { ok: true, result })
      )
      .catch((error: unknown) =>
        invoke('plugin-runtime:music:sources:respond', input.requestId, {
          ok: false,
          error: {
            code: error instanceof Error && 'code' in error ? String((error as { code?: unknown }).code) : 'MUSIC_SOURCE_FAILED',
            message: error instanceof Error ? error.message : String(error),
          },
        })
      );
  });
  return {
    async register(definition) {
      assertDefinition(definition);
      if (handlers.has(definition.id)) throw new Error('MUSIC_SOURCE_ALREADY_REGISTERED');
      handlers.set(definition.id, definition);
      const descriptor: MusicSourceDescriptor = {
        id: definition.id,
        displayName: definition.displayName,
        ...(definition.shortName ? { shortName: definition.shortName } : {}),
        capabilities: [...definition.capabilities],
      };
      try {
        await invoke('plugin-runtime:music:sources:register', descriptor);
      } catch (error) {
        handlers.delete(definition.id);
        throw error;
      }
      return {
        id: definition.id,
        unregister: async () => {
          if (!handlers.delete(definition.id)) return;
          await invoke('plugin-runtime:music:sources:unregister', definition.id);
        },
        changed: async () => {
          await invoke('plugin-runtime:music:sources:changed', definition.id);
        },
      };
    },
  };
}
