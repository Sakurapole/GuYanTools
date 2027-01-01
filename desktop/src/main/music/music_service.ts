import type {
  MusicAudioDescriptor,
  MusicCommentMutation,
  MusicCommentQuery,
  MusicHistoryView,
  MusicAudioQuality,
  MusicLyrics,
  MusicPage,
  MusicPageRequest,
  MusicPlaybackReport,
  MusicRemoteCollection,
  MusicRemoteCollectionDetail,
  MusicSong,
  MusicSourceCollection,
  MusicSourceCollectionKind,
  MusicSourceMutation,
  MusicSourceSection,
  MusicSourceSong,
} from '@/contracts/music';
import { commentMutation, commentPage, commentQuery } from './music_comments';
import { normalizeHistory } from './music_history';
import { MusicQueue } from './music_queue';
import { MusicSourceRegistry, normalizeMusicSourceSong } from './music_source_registry';

/** Host-owned catalog and queue shared by main-window music surfaces. */
export class MusicService {
  readonly queue = new MusicQueue();

  constructor(readonly sources: MusicSourceRegistry) {}

  listSources() {
    return this.sources.list();
  }

  async search(
    sourceId: string,
    query: string,
    page: MusicPageRequest = { limit: 30, offset: 0 }
  ): Promise<MusicPage<MusicSong>> {
    const source = this.requireSource(sourceId);
    if (!source.search) throw new Error('MUSIC_SOURCE_SEARCH_UNSUPPORTED');
    const result = await source.search(query, page);
    if (!Array.isArray(result?.items) || result.items.length > page.limit)
      throw new Error('invalid-response');
    const items = result.items
      .filter((item) => item?.sourceId === sourceId)
      .map(normalizeMusicSourceSong);
    return {
      items,
      hasMore: result.hasMore === true,
      ...(Number.isSafeInteger(result.total) ? { total: result.total } : {}),
      ...(Number.isSafeInteger(result.nextOffset) ? { nextOffset: result.nextOffset } : {}),
    };
  }

  async getSong(sourceId: string, sourceSongId: string): Promise<MusicSong | null> {
    const source = this.requireSource(sourceId);
    if (!source.getSong) throw new Error('MUSIC_SOURCE_SONGS_UNSUPPORTED');
    const song = await source.getSong(sourceSongId);
    return song ? normalizeMusicSourceSong(song) : null;
  }

  async getAudioSource(
    song: MusicSong,
    quality: MusicAudioQuality = 'standard'
  ): Promise<MusicAudioDescriptor | null> {
    const source = this.requireSource(song.sourceId);
    if (!source.getAudioSource) throw new Error('MUSIC_SOURCE_AUDIO_UNSUPPORTED');
    const { ref: _ref, ...sourceSong } = song;
    return source.getAudioSource(sourceSong, quality);
  }

  async getLyrics(song: MusicSong): Promise<MusicLyrics | null> {
    const source = this.requireSource(song.sourceId);
    if (!source.getLyrics) throw new Error('MUSIC_SOURCE_LYRICS_UNSUPPORTED');
    const { ref: _ref, ...sourceSong } = song;
    return source.getLyrics(sourceSong);
  }

  async reportPlayback(song: MusicSong, report: Omit<MusicPlaybackReport, 'song'>) {
    const source = this.requireSource(song.sourceId);
    if (!source.reportPlayback) throw new Error('MUSIC_SOURCE_REPORTS_UNSUPPORTED');
    const { ref: _ref, ...sourceSong } = song;
    return source.reportPlayback({ ...report, song: sourceSong });
  }

  async getFavoriteState(sourceId: string, sourceSongId: string) {
    const source = this.requireSource(sourceId);
    if (!source.capabilities.includes('mutations') || !source.getFavoriteState)
      throw new Error('MUSIC_SOURCE_MUTATIONS_UNSUPPORTED');
    const liked = await source.getFavoriteState(sourceSongId);
    if (typeof liked !== 'boolean') throw new Error('invalid-response');
    return liked;
  }

  private sourceForTrack(song: MusicSong) {
    const { ref, ...sourceSong } = normalizeMusicSourceSong(song);
    if (song.ref !== ref || song.sourceId === 'local' || song.sourceId === 'guyan')
      throw new Error('MUSIC_SOURCE_SONG_INVALID');
    return { source: this.requireSource(song.sourceId), sourceSong };
  }

  async getHistory(sourceId: string, view: MusicHistoryView) {
    if (typeof sourceId !== 'string' || typeof view !== 'string')
      throw new Error('invalid-response');
    const source = this.requireSource(sourceId);
    if (!source.getHistory || !source.capabilities.includes(`history.${view}`))
      throw new Error('MUSIC_SOURCE_HISTORY_UNSUPPORTED');
    return normalizeHistory(sourceId, await source.getHistory(view));
  }

  async listComments(song: MusicSong, input: MusicCommentQuery) {
    const { source, sourceSong } = this.sourceForTrack(song);
    const query = commentQuery(input);
    if (
      !source.listComments ||
      !source.capabilities.includes('comments') ||
      (query.parentId && !source.capabilities.includes('comments.replies'))
    )
      throw new Error('MUSIC_SOURCE_COMMENTS_UNSUPPORTED');
    return commentPage(await source.listComments(sourceSong, query), query);
  }

  async mutateComment(song: MusicSong, input: MusicCommentMutation) {
    const { source, sourceSong } = this.sourceForTrack(song);
    const change = commentMutation(input);
    const capability = change.action === 'publish' ? 'comments.write' : 'comments.like';
    if (!source.mutateComment || !source.capabilities.includes(capability))
      throw new Error('MUSIC_SOURCE_COMMENTS_UNSUPPORTED');
    await source.mutateComment(sourceSong, change);
  }

  async mutateCollection(song: MusicSong, change: MusicSourceMutation) {
    const { source, sourceSong } = this.sourceForTrack(song);
    if (!source.capabilities.includes('mutations') || !source.mutateCollection)
      throw new Error('MUSIC_SOURCE_MUTATIONS_UNSUPPORTED');
    await source.mutateCollection(sourceSong, change);
  }

  async listCollections(
    sourceId: string,
    section: MusicSourceSection,
    page: MusicPageRequest = { limit: 50, offset: 0 }
  ): Promise<MusicPage<MusicRemoteCollection>> {
    const source = this.requireSource(sourceId);
    if (!source.listCollections) throw new Error('MUSIC_SOURCE_COLLECTIONS_UNSUPPORTED');
    if (
      (section === 'daily' || section === 'daily-playlists' || section === 'heart') &&
      !source.capabilities.includes(`recommendations.${section}`)
    )
      throw new Error('MUSIC_SOURCE_COLLECTIONS_UNSUPPORTED');
    const result = await source.listCollections(section, page);
    if (!Array.isArray(result?.items)) throw new Error('invalid-response');
    const items = result.items
      .filter((entry) => entry && entry.sourceId === sourceId && typeof entry.id === 'string')
      .map((entry) => normalizeCollection(entry, sourceId));
    return {
      items,
      hasMore: result.hasMore === true,
      ...(Number.isSafeInteger(result.total) ? { total: result.total } : {}),
      ...(Number.isSafeInteger(result.nextOffset) ? { nextOffset: result.nextOffset } : {}),
    };
  }

  async getCollectionDetail(
    sourceId: string,
    collectionId: string,
    kind: MusicSourceCollectionKind,
    page: MusicPageRequest = { limit: 200, offset: 0 }
  ): Promise<MusicRemoteCollectionDetail | null> {
    const source = this.requireSource(sourceId);
    if (!source.getCollectionDetail) throw new Error('MUSIC_SOURCE_COLLECTION_DETAIL_UNSUPPORTED');
    if (kind === 'heart' && !source.capabilities.includes('recommendations.heart'))
      throw new Error('MUSIC_SOURCE_COLLECTION_DETAIL_UNSUPPORTED');
    const result = await source.getCollectionDetail(collectionId, kind, page);
    if (!result) return null;
    if (!result.collection || !Array.isArray(result.items)) throw new Error('invalid-response');
    const items = result.items
      .filter((item) => item?.sourceId === sourceId)
      .map(normalizeMusicSourceSong);
    return {
      collection: normalizeCollection(result.collection, sourceId),
      items,
      ...(typeof result.hasMore === 'boolean' ? { hasMore: result.hasMore } : {}),
      ...(Number.isSafeInteger(result.nextOffset) && { nextOffset: result.nextOffset }),
      ...(Number.isSafeInteger(result.total) ? { total: result.total } : {}),
    };
  }

  private requireSource(sourceId: string) {
    const source = this.sources.get(sourceId);
    if (!source) throw new Error('MUSIC_SOURCE_NOT_FOUND: ' + sourceId);
    return source;
  }
}

function normalizeCollection(
  entry: MusicSourceCollection,
  sourceId: string
): MusicRemoteCollection {
  const { items, ...rest } = entry;
  return {
    ...structuredClone(rest),
    sourceId,
    ...(Array.isArray(items)
      ? {
          items: items.filter((item) => item?.sourceId === sourceId).map(normalizeMusicSourceSong),
        }
      : {}),
  };
}

export type { MusicSourceSong };
