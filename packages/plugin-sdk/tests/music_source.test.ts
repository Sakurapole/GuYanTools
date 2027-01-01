import { describe, expect, it, vi } from 'vitest';
import { createMusicSourceApi, type MusicSourceDefinition } from '../src/music_source';

const definition: MusicSourceDefinition = {
  id: 'netease',
  displayName: '网易云音乐',
  capabilities: ['search', 'songs', 'playback.audio', 'lyrics'],
};

describe('music source registry transport', () => {
  it('registers a descriptor and keeps the worker definition local', async () => {
    const invoke = vi.fn(async () => undefined);
    const api = createMusicSourceApi(invoke);

    const handle = await api.register(definition);

    expect(handle.id).toBe('netease');
    expect(invoke).toHaveBeenCalledWith('plugin-runtime:music:sources:register', {
      id: 'netease',
      displayName: '网易云音乐',
      capabilities: ['search', 'songs', 'playback.audio', 'lyrics'],
    });
  });

  it('requires collection handlers for optional recommendation features', async () => {
    const api = createMusicSourceApi(vi.fn(async () => undefined));
    const handlers = {
      listCollections: async () => ({ items: [], hasMore: false }),
      getCollectionDetail: async () => null,
    };
    await expect(
      api.register({ ...definition, ...handlers, capabilities: ['recommendations.heart'] })
    ).rejects.toThrow('MUSIC_SOURCE_RECOMMENDATIONS_MISSING');
    await expect(
      api.register({ ...definition, capabilities: ['recommendations', 'recommendations.daily'] })
    ).rejects.toThrow('MUSIC_SOURCE_RECOMMENDATIONS_MISSING');
    await api.register({
      ...definition,
      ...handlers,
      capabilities: [
        'recommendations',
        'recommendations.daily',
        'recommendations.daily-playlists',
        'recommendations.heart',
      ],
    });
  });

  it('requires a handler for the declared listening history views', async () => {
    const api = createMusicSourceApi(vi.fn(async () => undefined));
    await expect(api.register({ ...definition, capabilities: ['history.song'] })).rejects.toThrow(
      'MUSIC_SOURCE_HISTORY_MISSING'
    );
    await api.register({
      ...definition,
      capabilities: ['history.song', 'history.day'],
      getHistory: async () => ({ rows: [] }),
    });
  });

  it('requires comment capabilities to have matching handlers', async () => {
    const api = createMusicSourceApi(vi.fn(async () => undefined));
    for (const capabilities of [
      ['comments'],
      ['comments.write'],
      ['comments', 'comments.like'],
      ['comments.replies'],
    ] as const) {
      await expect(api.register({ ...definition, capabilities })).rejects.toThrow(
        'MUSIC_SOURCE_COMMENTS_MISSING'
      );
    }
    await api.register({
      ...definition,
      capabilities: ['comments'],
      listComments: async () => ({ items: [], hasMore: false }),
    });
  });

  it('rejects mutation capabilities without account handlers', async () => {
    const api = createMusicSourceApi(vi.fn(async () => undefined));
    await expect(api.register({ ...definition, capabilities: ['mutations'] })).rejects.toThrow(
      'MUSIC_SOURCE_MUTATIONS_MISSING'
    );
  });

  it('rejects duplicate ids and unregisters once', async () => {
    const invoke = vi.fn(async () => undefined);
    const api = createMusicSourceApi(invoke);
    const handle = await api.register(definition);

    await expect(api.register(definition)).rejects.toThrow('MUSIC_SOURCE_ALREADY_REGISTERED');
    await handle.unregister();
    await handle.unregister();

    expect(invoke).toHaveBeenCalledWith('plugin-runtime:music:sources:unregister', 'netease');
    expect(invoke.mock.calls.filter(([channel]) => channel === 'plugin-runtime:music:sources:unregister')).toHaveLength(1);
  });

  it('dispatches host source calls to the registered worker handler', async () => {
    const invoke = vi.fn(async () => undefined);
    const listeners = new Map<string, (payload: unknown) => void>();
    const api = createMusicSourceApi(invoke, (channel, listener) => {
      listeners.set(channel, listener);
      return () => listeners.delete(channel);
    });
    await api.register({
      ...definition,
      search: async () => ({ items: [], hasMore: false }),
    });
    listeners.get('plugin-runtime:music:sources:invoke')?.({
      requestId: 'request-1',
      sourceId: 'netease',
      operation: 'search',
      args: ['test', { limit: 10, offset: 0 }],
    });
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('plugin-runtime:music:sources:respond', 'request-1', {
        ok: true,
        result: { items: [], hasMore: false },
      })
    );
  });
});
