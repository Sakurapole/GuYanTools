import { describe, expect, it, vi } from 'vitest';
import type { MusicSourceDescriptor } from '@guyantools/plugin-sdk';
import type { MusicSourceSong } from '@/contracts/music';
import { MusicSourceRuntime } from './music_source_runtime';

const descriptor: MusicSourceDescriptor = {
  id: 'netease',
  displayName: '网易云音乐',
  capabilities: ['search', 'songs', 'playback.audio', 'lyrics'],
};

describe('MusicSourceRuntime', () => {
  it('dispatches comment reads and writes to their owner and rejects incomplete declarations', async () => {
    const send = vi.fn();
    const runtime = new MusicSourceRuntime(() => ({ pluginId: 'source' }), send);
    expect(() => runtime.register(4, { ...descriptor, capabilities: ['comments.like'] })).toThrow(
      'MUSIC_SOURCE_COMMENTS_MISSING'
    );
    runtime.register(4, {
      ...descriptor,
      capabilities: ['comments', 'comments.write', 'comments.like'],
    });
    const source = runtime.registry.get(descriptor.id)!;
    const song: MusicSourceSong = {
      sourceId: descriptor.id,
      sourceSongId: '4',
      title: 'Song',
      artists: [],
      availability: 'unknown',
    };
    const query = { sort: 'latest', limit: 20, offset: 0 } as const;
    const read = source.listComments!(song, query);
    const first = send.mock.calls[0][2];
    expect(first).toMatchObject({ operation: 'listComments', args: [song, query] });
    expect(runtime.resolve(5, first.requestId, { ok: true, result: {} })).toBe(false);
    runtime.resolve(4, first.requestId, { ok: true, result: { items: [], hasMore: false } });
    await expect(read).resolves.toEqual({ items: [], hasMore: false });
    const mutation = { action: 'publish', content: '内容' } as const;
    const write = source.mutateComment!(song, mutation);
    expect(send.mock.calls[1][2]).toMatchObject({
      operation: 'mutateComment',
      args: [song, mutation],
    });
    runtime.clearRuntime(4);
    await expect(write).rejects.toThrow('MUSIC_SOURCE_RUNTIME_CLOSED');
  });

  it('routes personalized sections and heart batches through the collection transport', async () => {
    const send = vi.fn();
    const runtime = new MusicSourceRuntime(() => ({ pluginId: 'demo' }), send);
    expect(() =>
      runtime.register(2, { ...descriptor, capabilities: ['recommendations.heart'] })
    ).toThrow('MUSIC_SOURCE_RECOMMENDATIONS_MISSING');
    runtime.register(2, {
      ...descriptor,
      capabilities: [
        'recommendations',
        'recommendations.daily',
        'recommendations.daily-playlists',
        'recommendations.heart',
      ],
    });
    const source = runtime.registry.get(descriptor.id)!;
    const page = { limit: 10, offset: 0 };
    const daily = source.listCollections!('daily-playlists', page);
    const mix = source.getCollectionDetail!('my-heart', 'heart', page);
    expect(send.mock.calls[0][2]).toMatchObject({
      operation: 'listCollections',
      args: ['daily-playlists', page],
    });
    expect(send.mock.calls[1][2]).toMatchObject({
      operation: 'getCollectionDetail',
      args: ['my-heart', 'heart', page],
    });
    runtime.resolve(2, send.mock.calls[0][2].requestId, {
      ok: true,
      result: { items: [], hasMore: false },
    });
    runtime.resolve(2, send.mock.calls[1][2].requestId, { ok: true, result: null });
    await expect(daily).resolves.toEqual({ items: [], hasMore: false });
    await expect(mix).resolves.toBeNull();
  });

  it('forwards only declared history operations to the source worker', async () => {
    const send = vi.fn();
    const runtime = new MusicSourceRuntime(() => ({ pluginId: 'example' }), send);
    runtime.register(5, { ...descriptor, capabilities: ['history.day', 'history.song'] });
    const request = runtime.registry.get(descriptor.id)!.getHistory!('day');
    const call = send.mock.calls[0][2];
    expect(call).toMatchObject({ operation: 'getHistory', args: ['day'] });
    runtime.resolve(5, call.requestId, { ok: true, result: { rows: [], listenSeconds: 60 } });
    await expect(request).resolves.toEqual({ rows: [], listenSeconds: 60 });
  });

  it('registers a source and routes host calls to its runtime', async () => {
    const send = vi.fn();
    const runtime = new MusicSourceRuntime(
      (runtimeId) => (runtimeId === 7 ? { pluginId: 'source-netease' } : undefined),
      send
    );
    expect(runtime.register(7, descriptor)).toEqual({ id: 'netease' });
    const call = runtime.invoke('netease', 'search', ['blue', { limit: 10, offset: 0 }]);
    const payload = send.mock.calls[0][2] as { requestId: string };
    expect(send).toHaveBeenCalledWith(
      7,
      'plugin-runtime:music:sources:invoke',
      expect.objectContaining({ sourceId: 'netease', operation: 'search' })
    );
    expect(runtime.resolve(7, payload.requestId, { ok: true, result: { items: [] } })).toBe(true);
    await expect(call).resolves.toEqual({ items: [] });
  });

  it('rejects responses from another runtime and clears pending calls on runtime close', async () => {
    const send = vi.fn();
    const runtime = new MusicSourceRuntime(() => ({ pluginId: 'source-netease' }), send);
    runtime.register(7, descriptor);
    const call = runtime.invoke('netease', 'getSong', ['1']);
    const requestId = send.mock.calls[0][2].requestId as string;
    expect(runtime.resolve(8, requestId, { ok: true, result: 'wrong-owner' })).toBe(false);
    runtime.clearRuntime(7);
    await expect(call).rejects.toThrow('MUSIC_SOURCE_RUNTIME_CLOSED');
  });

  it('routes auth operations for sources that declare the auth capability', async () => {
    const send = vi.fn();
    const runtime = new MusicSourceRuntime(() => ({ pluginId: 'source-netease' }), send);
    runtime.register(7, {
      id: 'netease-auth',
      displayName: '网易云音乐',
      capabilities: ['auth'],
    });
    const call = runtime.invoke('netease-auth', 'getAuthState');
    const requestId = send.mock.calls[0][2].requestId as string;
    expect(send).toHaveBeenCalledWith(
      7,
      'plugin-runtime:music:sources:invoke',
      expect.objectContaining({ sourceId: 'netease-auth', operation: 'getAuthState' })
    );
    runtime.resolve(7, requestId, { ok: true, result: { status: 'signed-out' } });
    await expect(call).resolves.toEqual({ status: 'signed-out' });
  });

  it('exposes account writes only for a registered mutation capability', async () => {
    const send = vi.fn();
    const runtime = new MusicSourceRuntime(() => ({ pluginId: 'source-netease' }), send);
    runtime.register(7, descriptor);
    expect(runtime.registry.get('netease')?.mutateCollection).toBeUndefined();
    runtime.register(8, { ...descriptor, id: 'music-write', capabilities: ['mutations'] });
    const source = runtime.registry.get('music-write')!;
    const track: MusicSourceSong = {
      sourceId: 'music-write',
      sourceSongId: '7',
      title: 'Track',
      artists: [],
      availability: 'unknown',
    };
    const change = { action: 'setFavorite', liked: true } as const;
    const request = source.mutateCollection!(track, change);
    const payload = send.mock.calls[0][2];
    expect(payload).toMatchObject({ operation: 'mutateCollection', args: [track, change] });
    expect(runtime.resolve(7, payload.requestId, { ok: true })).toBe(false);
    runtime.resolve(8, payload.requestId, { ok: true });
    await expect(request).resolves.toBeUndefined();
    const state = source.getFavoriteState!('7');
    expect(send.mock.calls[1][2]).toMatchObject({ operation: 'getFavoriteState', args: ['7'] });
    runtime.resolve(8, send.mock.calls[1][2].requestId, { ok: true, result: true });
    await expect(state).resolves.toBe(true);
  });

  it('routes playback reports for sources that declare the reports capability', async () => {
    const send = vi.fn();
    const runtime = new MusicSourceRuntime(() => ({ pluginId: 'source-netease' }), send);
    runtime.register(7, {
      id: 'netease-report',
      displayName: '网易云音乐',
      capabilities: ['reports'],
    });
    const call = runtime.invoke('netease-report', 'reportPlayback', [{ progress: 12 }]);
    const requestId = send.mock.calls[0][2].requestId as string;
    expect(send.mock.calls[0][2]).toMatchObject({ operation: 'reportPlayback' });
    runtime.resolve(7, requestId, { ok: true });
    await expect(call).resolves.toBeUndefined();
  });

  it('routes collection list and detail operations when library capability is declared', async () => {
    const send = vi.fn();
    const runtime = new MusicSourceRuntime(() => ({ pluginId: 'source-netease' }), send);
    runtime.register(7, {
      id: 'netease-library',
      displayName: '网易云音乐',
      capabilities: ['library'],
    });
    const listCall = runtime.registry
      .get('netease-library')
      ?.listCollections?.('playlists', { limit: 20, offset: 0 });
    const listReqId = send.mock.calls[0][2].requestId as string;
    expect(send.mock.calls[0][2]).toMatchObject({
      sourceId: 'netease-library',
      operation: 'listCollections',
    });
    runtime.resolve(7, listReqId, { ok: true, result: { items: [], hasMore: false } });
    await expect(listCall).resolves.toEqual({ items: [], hasMore: false });

    const detailCall = runtime.registry
      .get('netease-library')
      ?.getCollectionDetail?.('42', 'playlist', { limit: 50, offset: 0 });
    const detailReqId = send.mock.calls[1][2].requestId as string;
    expect(send.mock.calls[1][2]).toMatchObject({
      sourceId: 'netease-library',
      operation: 'getCollectionDetail',
    });
    runtime.resolve(7, detailReqId, { ok: true, result: null });
    await expect(detailCall).resolves.toBeNull();
  });
});
