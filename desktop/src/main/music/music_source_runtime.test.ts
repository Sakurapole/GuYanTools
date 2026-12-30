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
