import type {
  MusicPage,
  MusicPageRequest,
  MusicSourceCollection,
  MusicSourceCollectionDetail,
  MusicSourceCollectionKind,
  MusicSourceDefinition,
  MusicSourceSong,
} from '@guyantools/plugin-sdk';
import {
  array,
  count,
  cover,
  mid,
  normalizeCollection,
  normalizeSong,
  record,
  songs,
  sourceId,
  SourceError,
  text,
  type Raw,
} from './metadata.ts';
import type { Request } from './qq.ts';

type Collection = MusicSourceCollection;
const quick = {
  favorites: '我喜欢的音乐',
  recent: '最近播放',
  cloud: '音乐云盘',
  daily: '日推歌曲',
  heart: '心动模式',
};

function quickCollection(kind: keyof typeof quick): Collection {
  return {
    id: 'qqmusic-' + kind,
    sourceId,
    kind,
    title: quick[kind],
    ...(kind === 'heart' && { subtitle: 'QQ 音乐 · 喜欢歌曲智能续播' }),
    ...(kind === 'daily' && { subtitle: 'QQ 音乐 · 每日推荐' }),
  };
}

function collections(rows: unknown[], kind: 'album' | 'playlist') {
  return rows
    .map((item) => normalizeCollection(item, kind))
    .filter((item): item is Collection => item !== null);
}

function pageOf(items: Collection[], { offset, limit }: MusicPageRequest): MusicPage<Collection> {
  const result = items.slice(offset, offset + limit);
  const nextOffset = offset + result.length;
  return { items: result, nextOffset, hasMore: nextOffset < items.length };
}

function detail(
  collection: Collection,
  rows: unknown[],
  page: MusicPageRequest
): MusicSourceCollectionDetail {
  const items = songs(rows.slice(page.offset, page.offset + page.limit));
  return {
    collection: { ...collection, trackCount: rows.length },
    items,
    total: rows.length,
    hasMore: page.offset + page.limit < rows.length,
  };
}

function remoteDetail(collection: Collection, body: Raw, page: MusicPageRequest) {
  const rows = array(body.songs);
  const total = count(body.total) ?? page.offset + rows.length;
  const items = songs(rows);
  return {
    collection: { ...collection, trackCount: total },
    items,
    total,
    hasMore: items.length > 0 && (body.more === true || page.offset + rows.length < total),
  };
}

export function createCollections(
  request: Request
): Pick<MusicSourceDefinition, 'listCollections' | 'getCollectionDetail'> {
  // A library detail request can span several of QQ's 100-song pages.
  async function readTracks(path: string, params: Record<string, string>, page: MusicPageRequest) {
    const rows: unknown[] = [];
    let more = false;
    let total: number | undefined;
    do {
      const body = await request(path, {
        ...params,
        offset: page.offset + rows.length,
        limit: Math.min(100, page.limit - rows.length),
      });
      const batch = array(body.songs);
      rows.push(...batch);
      total = count(body.total);
      more = batch.length > 0 && body.more === true;
    } while (more && rows.length < page.limit);
    return { songs: rows, total, more };
  }

  let nextSeed = 0;
  async function heartTracks(limit: number) {
    const liked = await request('/user/liked-songs', { offset: 0, limit: 50 });
    const ids = [
      ...new Set(
        songs(array(liked.songs)).flatMap((song) =>
          song.publicId && song.availability !== 'unavailable' ? [song.publicId] : []
        )
      ),
    ];
    if (!ids.length) throw new SourceError('MUSIC_HEART_NO_FAVORITES');
    const start = nextSeed++ % ids.length;
    const seeds = [...ids.slice(start), ...ids.slice(0, start)].slice(0, 5);
    const body = await request('/recommend/autoplay', {
      songids: seeds.join(','),
      limit: Math.min(50, limit),
    });
    const batch = songs(array(body.songs));
    return [...new Map(batch.map((song) => [song.sourceSongId, song])).values()];
  }

  return {
    async listCollections(section, page = { offset: 0, limit: 50 }) {
      if (
        section === 'favorites' ||
        section === 'recent' ||
        section === 'cloud' ||
        section === 'daily' ||
        section === 'heart'
      ) {
        return pageOf([quickCollection(section)], page);
      }
      if (section === 'playlists') {
        const body = await request('/user/playlist');
        const items = collections(array(body.playlist), 'playlist');
        const next = count(body.nextFavoriteOffset);
        if (next && items.length < page.offset + page.limit) {
          const extra = await request('/user/playlist', { favoriteOffset: next });
          items.push(...collections(array(extra.playlist), 'playlist'));
        }
        return pageOf(items, page);
      }
      if (section === 'daily-playlists') {
        const feed = await request('/recommend/feed');
        const playlists = new Map<string, Collection>();
        for (const shelf of array(feed.shelves)) {
          for (const item of array(record(shelf).items).map(record)) {
            if (item.type !== 'playlist') continue;
            const raw = record(item.playlist);
            const list = normalizeCollection(
              { ...raw, coverUrl: raw.cover, desc: raw.subtitle },
              'playlist'
            );
            if (list && !playlists.has(list.id))
              playlists.set(list.id, {
                ...list,
                subtitle: text(raw.subtitle) || 'QQ 音乐 · 个性推荐',
              });
          }
        }
        return pageOf([...playlists.values()], page);
      }
      if (section === 'recommend') {
        const body = await request('/recommend/playlists', {
          limit: Math.min(100, page.limit + page.offset),
        });
        return pageOf(
          [quickCollection('daily'), ...collections(array(body.playlists), 'playlist')],
          page
        );
      }
      if (section === 'explore') {
        const body = await request('/recommend/toplists');
        const charts = array(body.groups)
          .flatMap((group) => array(record(group).toplists))
          .map(record);
        const items = charts.flatMap((chart): Collection[] => {
          const id = count(chart.id);
          const title = text(chart.title);
          if (!id || !title) return [];
          return [
            {
              id: 'chart-' + id,
              sourceId,
              kind: 'playlist',
              title,
              coverUrl: cover(chart.cover),
              description: text(chart.intro),
              trackCount: count(chart.total),
            },
          ];
        });
        return pageOf(items, page);
      }
      const body = await request('/user/albums', { ...page }).catch((error: unknown) => {
        if (error instanceof Error && error.message === 'auth-required') {
          return request('/recommend/new-albums', { ...page });
        }
        throw error;
      });
      const rows = array(body.albums);
      return {
        items: collections(rows, 'album'),
        total: count(body.total),
        nextOffset: page.offset + rows.length,
        hasMore: body.more === true && rows.length > 0,
      };
    },

    async getCollectionDetail(
      id: string,
      kind: MusicSourceCollectionKind,
      page = { offset: 0, limit: 200 }
    ) {
      const params = { offset: page.offset, limit: Math.min(100, page.limit) };
      if (kind === 'favorites') {
        return remoteDetail(
          quickCollection(kind),
          await readTracks('/user/liked-songs', {}, page),
          page
        );
      }
      if (kind === 'recent') {
        const body = await request('/user/recent-plays', { type: 'song' });
        return detail(
          quickCollection(kind),
          array(body.items).map((row) => record(row).song),
          page
        );
      }
      if (kind === 'cloud') {
        const body = await request('/user/cloud', {
          offset: page.offset,
          limit: Math.min(1000, page.limit),
        });
        const rows = array(body.data).map(record);
        const items: MusicSourceSong[] = [];
        for (const [index, row] of rows.entries()) {
          const song = normalizeSong(row.song);
          if (song) {
            if (row.playable === false) {
              song.availability = 'unavailable';
              song.availabilityReason = 'restricted';
            }
            items.push(song);
          } else if (text(row.fileName)) {
            // An unmatched upload only has a display name. Never treat its row key as a QQ MID.
            items.push({
              sourceId,
              sourceSongId: 'cloud-file:' + (page.offset + index),
              title: text(row.fileName).slice(0, 1024),
              artists: [],
              availability: 'unavailable',
              availabilityReason: 'restricted',
            });
          }
        }
        const nextOffset = page.offset + rows.length;
        const total = count(body.count);
        return {
          collection: { ...quickCollection(kind), trackCount: total },
          items,
          total,
          nextOffset,
          hasMore:
            rows.length > 0 &&
            (body.hasMore === true || (total !== undefined && nextOffset < total)),
        };
      }
      if (kind === 'heart') {
        const items = page.offset ? [] : await heartTracks(page.limit);
        return {
          collection: { ...quickCollection(kind), trackCount: items.length },
          items,
          total: items.length,
          hasMore: false,
        };
      }
      if (kind === 'daily') {
        const body = await request('/user/daily-songs');
        return detail(quickCollection(kind), array(body.songs), page);
      }
      if (kind === 'album') {
        if (!mid(id)) return null;
        const body = await request('/getAlbumInfo', { albummid: id });
        const album = record(record(body.response).data);
        const collection = normalizeCollection({ ...album, mid: id }, 'album');
        return collection ? detail(collection, array(album.list), page) : null;
      }
      const chart = /^chart-(\d+)$/.exec(id);
      if (chart) {
        const body = await request('/recommend/toplist', { id: chart[1], ...params });
        const info = record(body.toplist);
        return remoteDetail(
          { id, kind, sourceId, title: text(info.title), coverUrl: cover(info.cover) },
          body,
          page
        );
      }
      const owned = /^owned-(\d+)-(\d+)$/.exec(id);
      if (owned) {
        const body = await readTracks(
          '/user/playlist-detail',
          { dirid: owned[1], tid: owned[2] },
          page
        );
        const title = '我的歌单';
        return remoteDetail({ id, kind, sourceId, title }, body, page);
      }
      if (!/^\d+$/.test(id)) return null;
      const body = await request('/getSongListDetail', { disstid: id });
      const list = record(array(record(body.response).cdlist)[0]);
      const collection = normalizeCollection({ ...list, tid: id }, 'playlist');
      return collection ? detail(collection, array(list.songlist), page) : null;
    },
  };
}
