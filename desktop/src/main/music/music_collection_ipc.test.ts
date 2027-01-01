import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import type { MusicHostApi, MusicSong } from '@/contracts/music';
import { MusicService } from './music_service';
import { MusicSourceRegistry } from './music_source_registry';

const handlers = new Map<string, (...args: unknown[]) => unknown>();
const sender = { id: 1, mainFrame: {} };
const event = { sender, senderFrame: sender.mainFrame };
let api: MusicHostApi;
const registry = new MusicSourceRegistry();
const service = new MusicService(registry);

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld(name: string, value: unknown) {
      if (name === 'musicApi') api = value as MusicHostApi;
    },
  },
  ipcMain: {
    handle: (key: string, fn: (...args: unknown[]) => unknown) => handlers.set(key, fn),
    on: vi.fn(),
  },
  ipcRenderer: Object.assign(new EventEmitter(), {
    invoke: async (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args),
  }),
  BrowserWindow: class {},
  webContents: {},
}));
vi.mock('../android-tools', () => ({
  androidAdbService: { onDevicesChanged: vi.fn() },
  androidScrcpyService: { onSessionEvent: vi.fn() },
}));
vi.mock('../plugin-host/knowledge_editor_sessions', () => ({ knowledgeEditorSessions: {} }));
vi.mock('../app-config/manager', () => ({ appConfigManager: {} }));
vi.mock('../plugin-host/index', () => ({
  pluginHost: {
    music: { service },
    listMusicSourceCollections: service.listCollections.bind(service),
    getMusicSourceCollectionDetail: service.getCollectionDetail.bind(service),
    getMusicSourceFavorite: service.getFavoriteState.bind(service),
    mutateMusicSourceCollection: service.mutateCollection.bind(service),
  },
}));

it('projects private history for the main frame only and checks the registered view', async () => {
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  try {
    const { registerPluginHostIpcHandlers } = await import('../plugin-host/ipc');
    registerPluginHostIpcHandlers(
      () => ({ webContents: sender }) as unknown as Electron.BrowserWindow
    );
    await import('../../preload');
    const song = {
      sourceId: 'test',
      sourceSongId: '10',
      title: 'Track',
      artists: [{ name: 'Solo' }],
    };
    const getHistory = vi.fn(async () => ({
      listenSeconds: 100,
      token: 'private',
      rows: [
        { song, playCount: 4 },
        { song: { ...song, sourceId: 'other' } },
        { title: 'Record', coverUrl: 'file:///secret', playedAt: -1 },
      ],
    }));
    registry.register({
      id: 'test',
      displayName: 'Test',
      capabilities: ['history.week'],
      getHistory,
    });
    const page = await api.getSourceHistory('test', 'week');
    expect(page.rows).toHaveLength(2);
    expect(page.rows[0].song?.ref).toBe('test:10');
    expect(page.rows[0].playCount).toBe(4);
    expect(page.rows[1].coverUrl).toBeUndefined();
    expect(page).not.toHaveProperty('token');
    await expect(api.getSourceHistory('test', 'year')).rejects.toThrow(
      'MUSIC_SOURCE_HISTORY_UNSUPPORTED'
    );
    const read = handlers.get('music:sources:history')!;
    expect(() => read({ sender, senderFrame: {} }, 'test', 'week')).toThrow('REMOTE_FRAME_DENIED');
    expect(() => read({ sender: { id: 2 } }, 'test', 'week')).toThrow('PLUGIN_HOST_ONLY');
    expect(getHistory).toHaveBeenCalledTimes(1);
  } finally {
    registry.clear();
    vi.unstubAllGlobals();
  }
});

it('allows declared daily, heart and cloud sections through preload with source-scoped songs', async () => {
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  try {
    const { registerPluginHostIpcHandlers } = await import('../plugin-host/ipc');
    registerPluginHostIpcHandlers(
      () => ({ webContents: sender }) as unknown as Electron.BrowserWindow
    );
    await import('../../preload');
    const base = { id: 'mix', title: 'Today', sourceId: 'test' };
    registry.register({
      id: 'test',
      displayName: 'Test',
      capabilities: [
        'library',
        'recommendations',
        'recommendations.heart',
        'recommendations.daily',
        'recommendations.daily-playlists',
      ],
      listCollections: async (section) => ({
        items: [
          {
            ...base,
            kind:
              section === 'daily-playlists' ? 'playlist' : section === 'heart' ? 'heart' : 'daily',
          },
        ],
        hasMore: false,
      }),
      getCollectionDetail: async (_, kind) => ({
        collection: { ...base, kind },
        items: [
          {
            sourceId: 'test',
            sourceSongId: '17',
            title: 'Example',
            artists: [],
            availability: 'unknown',
          },
        ],
        hasMore: kind === 'cloud',
        nextOffset: 2,
      }),
    });
    const page = { limit: 20, offset: 0 };
    for (const section of ['daily', 'heart', 'daily-playlists'] as const) {
      const list = await api.listSourceCollections('test', section, page);
      expect(list.items[0].kind).toBe(section === 'daily-playlists' ? 'playlist' : section);
    }
    for (const kind of ['heart', 'daily', 'cloud'] as const) {
      const detail = await api.getSourceCollectionDetail('test', 'mix', kind, page);
      expect(detail?.items[0].ref).toBe('test:17');
      expect(detail?.nextOffset).toBe(2);
    }
    const list = handlers.get('music:sources:collections')!;
    expect(() => list(event, 'test', 'unsupported', page)).toThrow(
      'MUSIC_SOURCE_COLLECTIONS_INVALID'
    );
    registry.register({
      id: 'legacy',
      displayName: 'Legacy',
      capabilities: ['recommendations'],
      listCollections: async () => ({ items: [], hasMore: false }),
    });
    await expect(api.listSourceCollections('legacy', 'heart', page)).rejects.toThrow(
      'MUSIC_SOURCE_COLLECTIONS_UNSUPPORTED'
    );
  } finally {
    registry.clear();
    vi.unstubAllGlobals();
  }
});

it('routes account actions through the main preload and rejects foreign senders and invalid writes', async () => {
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  try {
    const { registerPluginHostIpcHandlers } = await import('../plugin-host/ipc');
    registerPluginHostIpcHandlers(
      () => ({ webContents: sender }) as unknown as Electron.BrowserWindow
    );
    await import('../../preload');
    const mutateCollection = vi.fn(async (): Promise<void> => {});
    const listComments = vi.fn(async () => ({
      items: [
        {
          id: 'c',
          author: '听众',
          content: '一条评论',
          avatarUrl: 'file:///private',
          token: 'private',
        },
      ],
      hasMore: true,
      nextCursor: 'later',
    }));
    const mutateComment = vi.fn(async (): Promise<void> => {});
    registry.register({
      id: 'demo',
      displayName: 'Demo',
      capabilities: ['mutations', 'comments', 'comments.write'],
      listComments,
      mutateComment,
      getFavoriteState: async (id) => id === '7',
      mutateCollection,
    });
    const track: MusicSong = {
      ref: 'demo:7',
      sourceId: 'demo',
      sourceSongId: '7',
      title: 'Song',
      artists: [],
      availability: 'unknown',
    };
    await expect(api.getSourceFavorite('demo', '7')).resolves.toBe(true);
    const change = { action: 'setFavorite', liked: false } as const;
    await api.mutateSourceCollection(track, change);
    expect(mutateCollection).toHaveBeenCalledWith(
      expect.objectContaining({ sourceSongId: '7' }),
      change
    );
    const write = handlers.get('music:sources:mutate')!;
    expect(() => write({ sender: { id: 2 } }, track, change)).toThrow('PLUGIN_HOST_ONLY');
    expect(() => write({ sender, senderFrame: {} }, track, change)).toThrow('REMOTE_FRAME_DENIED');
    expect(() => write(event, track, { action: 'setFavorite', liked: 'true' })).toThrow(
      'MUSIC_SOURCE_MUTATION_INVALID'
    );
    expect(() => write(event, track, { action: 'addToPlaylist', playlistId: ' ' })).toThrow(
      'MUSIC_SOURCE_MUTATION_INVALID'
    );
    expect(mutateCollection).toHaveBeenCalledTimes(1);
    const query = { sort: 'hot', limit: 20, offset: 0 } as const;
    await expect(api.listComments(track, query)).resolves.toEqual({
      items: [{ id: 'c', author: '听众', content: '一条评论' }],
      hasMore: true,
      nextOffset: 1,
      nextCursor: 'later',
    });
    expect(listComments).toHaveBeenCalledWith(
      expect.not.objectContaining({ ref: track.ref }),
      query
    );
    for (const channel of ['music:sources:comments', 'music:sources:comment-mutation']) {
      const handler = handlers.get(channel)!;
      expect(() => handler({ sender: { id: 2 } }, track, query)).toThrow('PLUGIN_HOST_ONLY');
      expect(() => handler({ sender, senderFrame: {} }, track, query)).toThrow(
        'REMOTE_FRAME_DENIED'
      );
    }
    await expect(api.listComments({ ...track, ref: 'other:7' }, query)).rejects.toThrow(
      'MUSIC_SOURCE_SONG_INVALID'
    );
    await expect(api.listComments(track, { ...query, limit: 51 })).rejects.toThrow(
      'MUSIC_COMMENT_QUERY_INVALID'
    );
    await expect(api.listComments(track, { ...query, parentId: 'x' })).rejects.toThrow(
      'MUSIC_SOURCE_COMMENTS_UNSUPPORTED'
    );
    expect(listComments).toHaveBeenCalledTimes(1);
    await api.mutateComment(track, { action: 'publish', replyToId: 'c', content: ' 好 ' });
    expect(mutateComment).toHaveBeenCalledWith(expect.objectContaining({ sourceSongId: '7' }), {
      action: 'publish',
      replyToId: 'c',
      content: '好',
    });
    await expect(
      api.mutateComment(track, { action: 'setLike', commentId: 'c', liked: true })
    ).rejects.toThrow('MUSIC_SOURCE_COMMENTS_UNSUPPORTED');
    await expect(api.mutateComment(track, { action: 'publish', content: ' ' })).rejects.toThrow(
      'MUSIC_COMMENT_MUTATION_INVALID'
    );
    await expect(
      api.mutateComment(track, { action: 'publish', content: 'x'.repeat(501) })
    ).rejects.toThrow('MUSIC_COMMENT_MUTATION_INVALID');
    expect(mutateComment).toHaveBeenCalledTimes(1);
  } finally {
    registry.clear();
    vi.unstubAllGlobals();
  }
});
