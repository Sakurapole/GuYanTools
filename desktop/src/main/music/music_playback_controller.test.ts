import { describe, expect, it, vi } from 'vitest';
import type { MusicSong } from '@/contracts/music';
import { MusicPlaybackController } from './music_playback_controller';

const song: MusicSong = {
  ref: 'netease:1',
  sourceId: 'netease',
  sourceSongId: '1',
  title: 'Song',
  artists: [{ name: 'Artist' }],
  availability: 'playable',
};

describe('MusicPlaybackController', () => {
  it('turns a source audio descriptor into a shared preview playback request', async () => {
    const playback = {
      handle: vi.fn()
        .mockResolvedValueOnce({ playerId: 'player-1', status: 'ready' })
        .mockResolvedValueOnce({ playerId: 'player-1', status: 'playing' }),
    };
    const media = {
      createPreview: vi.fn(async () => ({
        id: 'grant-1',
        pluginId: 'guyantools.music-host',
        url: 'app://plugin-media-preview/grant-1',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      })),
      revokePreview: vi.fn(async () => undefined),
    };
    const controller = new MusicPlaybackController(
      playback as never,
      media,
      async () => ({ url: 'https://cdn.example.test/song.mp3' })
    );

    await expect(controller.playSong(song)).resolves.toMatchObject({ status: 'playing' });
    expect(media.createPreview).toHaveBeenCalledWith('guyantools.music-host', 'https://cdn.example.test/song.mp3');
    expect(playback.handle).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        action: 'createPlayer',
        options: expect.objectContaining({ source: { kind: 'preview', grantId: 'grant-1' } }),
      })
    );
  });

  it('passes expiresAt to createPreview and refreshes expiring sources before play/seek', async () => {
    const now = Date.now();
    const playback = {
      handle: vi.fn(async (_ctx: unknown, req: { action: string; playerId?: string }) => ({
        playerId: req.playerId ?? 'player-1',
        status: req.action === 'play' ? 'playing' : req.action === 'seek' ? 'paused' : 'ready',
        position: 0,
        seekable: true,
        rate: 1,
        sampledAt: now,
        volume: 1,
        muted: false,
        sequence: 1,
        sourceRevision: 1,
      })),
    };
    const media = {
      createPreview: vi.fn(async (_pluginId: string, _url: string, _m?: string, _h?: unknown, _c?: unknown, opts?: { expiresAt?: number }) => ({
        id: `grant-${media.createPreview.mock.calls.length}`,
        pluginId: 'guyantools.music-host',
        url: 'app://plugin-media-preview/grant',
        expiresAt: new Date(opts?.expiresAt ?? now + 60_000).toISOString(),
      })),
      revokePreview: vi.fn(async () => undefined),
    };
    const getAudio = vi
      .fn()
      .mockResolvedValueOnce({
        url: 'https://cdn.example.test/old.mp3',
        quality: 'high',
        expiresAt: now + 20_000,
      })
      .mockResolvedValueOnce({
        url: 'https://cdn.example.test/new.mp3',
        quality: 'lossless',
        expiresAt: now + 900_000,
      });
    const controller = new MusicPlaybackController(playback as never, media, getAudio);

    await controller.playSong(song, 'high');
    expect(media.createPreview).toHaveBeenNthCalledWith(
      1,
      'guyantools.music-host',
      'https://cdn.example.test/old.mp3',
      undefined,
      undefined,
      undefined,
      { expiresAt: now + 20_000 }
    );
    controller.accept({
      playerId: 'player-1',
      status: 'paused',
      position: 42,
      seekable: true,
      rate: 1,
      sampledAt: now,
      volume: 1,
      muted: false,
      sequence: 2,
      sourceRevision: 1,
    });
    await controller.command('play');
    expect(getAudio).toHaveBeenCalledTimes(2);
    expect(playback.handle).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'setSource',
        source: { kind: 'preview', grantId: 'grant-2' },
      }),
      expect.objectContaining({ initialPosition: 42 })
    );
    expect((await controller.getState()).actualQuality).toBe('lossless');
  });

  it('drops preloaded tracks whose quality does not match or TTL is nearly expired', async () => {
    const now = Date.now();
    const audioObj = {
      mime: 'audio/mpeg',
      size: 1024,
      check: vi.fn(),
      read: vi.fn(),
    };
    const playback = {
      handle: vi.fn(async (_ctx: unknown, req: { action: string; playerId?: string }) => ({
        playerId: req.playerId ?? 'player-1',
        status: req.action === 'play' ? 'playing' : 'ready',
        position: 0,
        seekable: true,
        rate: 1,
        sampledAt: now,
        volume: 1,
        muted: false,
        sequence: 1,
        sourceRevision: 1,
      })),
      prepareAudio: vi.fn(async () => audioObj),
      preloadNext: vi.fn(() => true),
    };
    const media = {
      createPreview: vi.fn(async () => ({
        id: `grant-${media.createPreview.mock.calls.length}`,
        pluginId: 'guyantools.music-host',
        url: 'app://plugin-media-preview/grant',
        expiresAt: new Date(now + 600_000).toISOString(),
      })),
      revokePreview: vi.fn(),
    };
    const getAudio = vi.fn(async () => ({
      url: 'https://cdn.example.test/song.mp3',
      expiresAt: now + 600_000,
    }));
    const controller = new MusicPlaybackController(
      playback as never,
      media,
      getAudio,
      undefined,
      { clearPreload: vi.fn(), getStatus: () => ({ configured: 'native', active: 'native' }) }
    );
    await controller.playSong(song, 'standard');
    const nextSong = { ...song, ref: 'netease:2', sourceSongId: '2' };
    await controller.preloadNext(nextSong, 'standard');
    // Requesting a higher quality must discard the preloaded standard track.
    await controller.playSong(nextSong, 'lossless', true);
    expect(getAudio).toHaveBeenLastCalledWith(nextSong, 'lossless');
    expect(getAudio).toHaveBeenCalledTimes(3);
  });
});
