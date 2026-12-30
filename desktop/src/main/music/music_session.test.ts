import { describe, expect, it, vi } from 'vitest';
import type { PlaybackRequest, PlaybackState } from '@/contracts/plugin_media';
import { MusicSession } from './music_session';
import { MusicSourceRegistry } from './music_source_registry';

function setup() {
  const state: PlaybackState = {
    playerId: 'player',
    sequence: 1,
    sourceRevision: 1,
    status: 'playing',
    position: 0,
    seekable: true,
    rate: 1,
    sampledAt: 10,
    volume: 1,
    muted: false,
  };
  const handle = vi.fn(async (_ctx: unknown, _request: PlaybackRequest) => state);
  const revoke = vi.fn();
  const sources = new MusicSourceRegistry();
  const session = new MusicSession(
    sources,
    { handle },
    {
      createPreview: vi.fn(),
      revokePreview: vi.fn(),
    },
    {
      create: vi.fn((_id, input) => ({ ...input, id: 'grant', pluginId: _id, revoked: false })),
      revoke,
    },
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  return { session, handle, state, revoke };
}

describe('MusicSession', () => {
  it('keeps local paths in the host, advances on end and releases selected files', async () => {
    const { session, handle, state, revoke } = setup();
    const items = session.importFiles(['folder/a.wav', 'folder/b.flac', 'folder/a.wav']);
    expect(items).toHaveLength(2);
    expect(JSON.stringify(items)).not.toContain('folder');
    await session.updateQueue({ action: 'replace', items, index: 0 });
    expect(handle).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'createPlayer',
        options: expect.objectContaining({
          source: { kind: 'file', grantId: 'grant', path: 'a.wav' },
        }),
      })
    );
    session.onPlayback({ ...state, status: 'ended' });
    await vi.waitFor(() =>
      expect(handle).toHaveBeenCalledWith(expect.anything(), {
        action: 'setSource',
        playerId: 'player',
        source: { kind: 'file', grantId: 'grant', path: 'b.flac' },
      })
    );
    expect((await session.snapshot()).queue.currentIndex).toBe(1);
    await session.dispose();
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it('applies random playback to natural ends without changing the displayed queue', async () => {
    const { session, state } = setup();
    const items = session.importFiles(['a.mp3', 'b.mp3']);
    await session.updateQueue({ action: 'replace', items, index: 1 });
    const queue = await session.updateQueue({ action: 'loop', mode: 'shuffle' });
    expect(queue).toMatchObject({ currentIndex: 1, loopMode: 'shuffle', items });
    session.onPlayback({ ...state, status: 'ended' });
    await vi.waitFor(async () => expect((await session.snapshot()).queue.currentIndex).toBe(0));
    await session.dispose();
  });

  it('rejects forged local references and allows manual advance in single repeat mode', async () => {
    const { session } = setup();
    const items = session.importFiles(['a.mp3', 'b.mp3']);
    await expect(
      session.updateQueue({
        action: 'enqueue',
        song: { ...items[0], sourceSongId: 'unselected' },
      })
    ).rejects.toThrow('MUSIC_LOCAL_NOT_FOUND');
    await session.updateQueue({ action: 'replace', items, index: 0 });
    await session.updateQueue({ action: 'loop', mode: 'one' });
    expect((await session.updateQueue({ action: 'next' })).currentIndex).toBe(1);
    expect((await session.updateQueue({ action: 'clear' })).items).toEqual([]);
    await session.dispose();
  });

  it('reports source playback at start and end while throttling repeated progress states', async () => {
    const reportPlayback = vi.fn(async () => undefined);
    const sources = new MusicSourceRegistry();
    sources.register({
      id: 'netease',
      displayName: '网易云音乐',
      capabilities: ['reports'],
      reportPlayback,
    });
    const session = new MusicSession(
      sources,
      { handle: vi.fn(async (_ctx: unknown, _request: PlaybackRequest) => ({}) as never) },
      { createPreview: vi.fn(), revokePreview: vi.fn() },
      { create: vi.fn(), revoke: vi.fn() },
      vi.fn(),
      vi.fn(),
      vi.fn()
    );
    const song = {
      ref: 'netease:7',
      sourceId: 'netease',
      sourceSongId: '7',
      title: 'Test',
      artists: [] as Array<{ name: string }>,
      availability: 'playable' as const,
    };
    session.service.queue.replace([song]);
    const state: PlaybackState = {
      playerId: 'player',
      sequence: 1,
      sourceRevision: 1,
      status: 'playing',
      position: 4,
      duration: 180,
      seekable: true,
      rate: 1,
      sampledAt: Date.now(),
      volume: 1,
      muted: false,
    };
    session.onPlayback(state);
    session.onPlayback({ ...state, position: 8, sequence: 2 });
    session.onPlayback({ ...state, status: 'ended', position: 180, sequence: 3 });
    await vi.waitFor(() => expect(reportPlayback).toHaveBeenCalledTimes(2));
    expect(reportPlayback).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ sessionId: expect.any(String), progress: 4, state: 'started' })
    );
    expect(reportPlayback).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ progress: 180, state: 'ended', endReason: 'completed' })
    );
    // Switching to another online song flushes previous session as switched.
    const song2 = { ...song, ref: 'netease:8', sourceSongId: '8', title: 'Next' };
    session.service.queue.replace([song2]);
    session.onPlayback({ ...state, sequence: 4, position: 1 });
    await vi.waitFor(() => expect(reportPlayback).toHaveBeenCalledTimes(3));
    expect(reportPlayback).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ state: 'started', progress: 1 })
    );
    const local = session.importFiles(['local.mp3']);
    session.service.queue.replace([local[0]]);
    session.onPlayback({ ...state, sequence: 5 });
    await vi.waitFor(() => expect(reportPlayback).toHaveBeenCalledTimes(4));
    expect(reportPlayback).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({ state: 'ended', endReason: 'switched' })
    );
    await session.dispose();
  });

  it('auto-refreshes once on MEDIA_SOURCE_EXPIRED at the current position and persists quality changes', async () => {
    const getAudioSource = vi.fn(async (_song: unknown, quality: string) => ({
      url: `https://cdn.example.test/${quality}.mp3`,
      quality: quality as 'standard' | 'high' | 'lossless' | 'hires',
      expiresAt: Date.now() + 900_000,
    }));
    let preferredQuality: 'standard' | 'high' | 'lossless' | 'hires' = 'high';
    const sources = new MusicSourceRegistry();
    sources.register({
      id: 'netease',
      displayName: '网易云音乐',
      capabilities: ['playback.audio'],
      getAudioSource,
    });
    const state: PlaybackState = {
      playerId: 'player-1',
      sequence: 1,
      sourceRevision: 1,
      status: 'playing',
      position: 55,
      duration: 240,
      seekable: true,
      rate: 1,
      sampledAt: Date.now(),
      volume: 1,
      muted: false,
    };
    const handle = vi.fn(async (_ctx: unknown, request: PlaybackRequest) => ({
      ...state,
      playerId: 'player-id' in request ? (request as { playerId: string }).playerId : 'player-1',
      status: request.action === 'play' ? 'playing' : 'ready',
    })) as unknown as ReturnType<typeof vi.fn>;
    const reportError = vi.fn();
    const session = new MusicSession(
      sources,
      { handle: handle as never },
      {
        createPreview: vi.fn(async () => ({
          id: 'grant',
          pluginId: 'guyantools.music-host',
          url: 'app://plugin-media-preview/grant',
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
        })),
        revokePreview: vi.fn(),
      },
      { create: vi.fn(), revoke: vi.fn() },
      vi.fn(),
      vi.fn(),
      reportError,
      {
        output: {
          clearPreload: vi.fn(),
          getStatus: () => ({ configured: 'chromium', active: 'chromium' }),
          updateMediaMetadata: vi.fn(),
        } as never,
        getDspConfig: () => ({
          outputDeviceId: null,
          replayGainMode: 'off',
          preampDb: 0,
          gapless: false,
          crossfadeSec: 0,
          effectsConfig: {} as never,
        }),
        getPreferredQuality: () => preferredQuality,
        setPreferredQuality: async (q) => {
          preferredQuality = q;
        },
      }
    );
    const song = {
      ref: 'netease:7',
      sourceId: 'netease',
      sourceSongId: '7',
      title: 'Test',
      artists: [] as Array<{ name: string }>,
      availability: 'playable' as const,
    };
    await session.playSong(song);
    expect(getAudioSource).toHaveBeenCalledWith(expect.anything(), 'high');
    session.onPlayback(state);

    // First expiry event must be swallowed and trigger an in-place refresh.
    const forwarded = session.onPlayback({
      ...state,
      sequence: 2,
      status: 'disposed',
      error: { code: 'MEDIA_SOURCE_EXPIRED', message: 'MEDIA_SOURCE_EXPIRED' },
    });
    expect(forwarded).toBe(false);
    await vi.waitFor(() => {
      expect(getAudioSource).toHaveBeenCalledTimes(2);
      expect(handle).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ action: 'createPlayer' }),
        expect.objectContaining({ initialPosition: expect.any(Number) })
      );
    });

    // Second consecutive expiry within the retry guard surfaces the error instead of looping.
    const secondForwarded = session.onPlayback({
      ...state,
      sequence: 3,
      status: 'disposed',
      error: { code: 'MEDIA_SOURCE_EXPIRED', message: 'MEDIA_SOURCE_EXPIRED' },
    });
    expect(secondForwarded).toBe(true);

    // Switching quality persists preference and resolves a fresh stream for the current song.
    const snapshot = await session.setQuality('lossless');
    expect(preferredQuality).toBe('lossless');
    expect(snapshot.preferredQuality).toBe('lossless');
    expect(snapshot.actualQuality).toBe('lossless');
    expect(getAudioSource).toHaveBeenLastCalledWith(expect.anything(), 'lossless');
    await session.dispose();
  });
});
