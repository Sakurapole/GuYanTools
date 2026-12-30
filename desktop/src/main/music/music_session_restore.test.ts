import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicAudioQuality, MusicSong } from '@/contracts/music';
import { AppConfigManager } from '../app-config/manager';
import { FileGrantService } from '../plugin-host/services/file_grant_service';
import { PlaybackService } from '../plugin-host/services/playback_service';
import type { PlaybackOutput } from '../plugin-host/services/playback_output';
import { MusicSession } from './music_session';
import { MusicSourceRegistry } from './music_source_registry';

const paths = vi.hoisted(() => ({ APP_CONFIG_FILE: '' }));
vi.mock('../constants/paths', () => paths);
vi.mock('@/core/database', () => ({ dbManager: { isInitialized: () => false } }));

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'music-restore-'));
  paths.APP_CONFIG_FILE = path.join(directory, 'config.json');
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(directory, { recursive: true, force: true });
});

const song: MusicSong = {
  sourceId: 'test',
  sourceSongId: '1',
  ref: 'test:1',
  title: 'Track One',
  artists: [{ name: 'Artist' }],
  availability: 'playable',
  durationMs: 120000,
  coverUrl: 'https://example.test/cover.png',
  sourceData: { transient: 'not-for-disk' },
};

async function launch() {
  const config = new AppConfigManager();
  await config.initialize();
  const sources = new MusicSourceRegistry();
  const files = new FileGrantService();
  const grant = vi.spyOn(files, 'create');
  const start = vi.fn<PlaybackOutput['start']>(() => ({
    activate: vi.fn(),
    seek: vi.fn(),
    close: vi.fn(),
  }));
  const audio = vi.fn(async (_track: unknown, quality: MusicAudioQuality) => ({
    url: 'https://example.test/temporary-audio',
    quality,
  }));
  const register = () =>
    sources.register({
      id: 'test',
      displayName: 'Test',
      capabilities: ['playback.audio'],
      getAudioSource: audio,
    });
  const preview = {
    id: 'preview-lease',
    pluginId: 'guyantools.music-host',
    url: 'app://plugin-media-preview/preview-lease',
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  };
  const media = {
    createPreview: vi.fn(async () => preview),
    revokePreview: vi.fn(),
    getPlaybackPreview: () => ({
      grant: preview,
      sourceUrl: 'https://example.test/temporary-audio',
      headers: new Headers(),
    }),
  };
  const pending = vi.fn();
  const playback = new PlaybackService({
    files,
    media,
    network: {
      fetch: vi.fn(async (request) => ({
        status: 206,
        headers: { 'content-type': 'audio/wav', 'content-range': 'bytes 0-19/20' },
        finalUrl: request.url,
        body: Buffer.from('RIFF1234WAVEfmt data').toString('base64'),
      })),
    },
    output: { start, dispose: vi.fn() },
    send: (_runtime, _channel, state) => {
      session.onPlayback(state);
    },
  });
  const session = new MusicSession(sources, playback, media, files, vi.fn(), vi.fn(), vi.fn(), {
    output: {
      clearPreload: vi.fn(),
      updateMediaMetadata: vi.fn(),
      getStatus: () => ({ configured: 'chromium', active: 'chromium' }),
    } as never,
    getDspConfig: () => config.getMusicConfig().dsp,
    getPreferredQuality: () => config.getMusicConfig().preferredQuality,
    setPreferredQuality: async (preferredQuality) => {
      await config.updateMusicConfig({ preferredQuality });
    },
    onPendingState: pending,
  });
  await session.initialize(directory);
  const playing = (position: number) =>
    start.mock.calls.at(-1)![2]({
      type: 'playing',
      position,
      duration: 120,
      seekable: true,
    });
  return { session, config, grant, start, playing, register, audio, pending };
}

describe('music across application restarts', () => {
  it('restores the exact queue, shuffle order and paused position before any source is registered', async () => {
    const first = await launch();
    first.register();
    await first.session.setQuality('lossless');
    await first.config.updateConfig({ appearance: { theme: 'dark' } });
    await first.session.updateQueue({
      action: 'replace',
      items: [song, { ...song, sourceSongId: '2' }, song, { ...song, sourceSongId: '3' }],
      index: 2,
    });
    await first.session.updateQueue({ action: 'loop', mode: 'shuffle' });
    const order = first.session.service.queue.shuffleOrder;
    first.playing(31);
    await first.session.setVolume(0.37);
    await first.session.setMuted(true);
    await first.session.command('pause');
    await first.session.seek(35.25);
    await first.session.dispose();

    for (const file of ['queue.json', 'playback.json']) {
      expect(await readFile(path.join(directory, file), 'utf8')).not.toMatch(
        /preview-lease|temporary-audio|not-for-disk|playerId|sourceRevision/
      );
    }
    const next = await launch();
    expect(await next.session.snapshot()).toMatchObject({
      song: { ref: song.ref, title: song.title, coverUrl: song.coverUrl },
      preferredQuality: 'lossless',
      queue: { currentIndex: 2, loopMode: 'shuffle' },
      state: { status: 'paused', position: 35.25, duration: 120, volume: 0.37, muted: true },
    });
    expect(next.session.service.queue.shuffleOrder).toEqual(order);
    expect(next.start).not.toHaveBeenCalled();
    await expect(next.session.command('play')).rejects.toThrow('MUSIC_SOURCE_NOT_FOUND');
    next.register();
    await next.session.seek(48);
    await next.session.setMuted(false);
    await next.session.setVolume(0);
    expect(next.pending).toHaveBeenLastCalledWith(
      expect.objectContaining({ volume: 0, muted: false })
    );
    expect(next.audio).not.toHaveBeenCalled();
    await next.session.command('play');
    expect(next.audio).toHaveBeenCalledWith(expect.anything(), 'lossless');
    expect(next.start.mock.calls[0][1]).toBe(48);
    next.playing(48);
    expect(next.start.mock.results[0].value.activate).toHaveBeenCalledWith(0, false);
    await next.session.updateQueue({ action: 'clear' });
    await next.session.dispose();
    const empty = await launch();
    expect(await empty.session.snapshot()).toMatchObject({
      song: null,
      queue: { currentIndex: -1, items: [], loopMode: 'shuffle' },
      state: { volume: 0, muted: false },
    });
    await empty.session.dispose();
  });

  it('restores local references without exposing paths or reusing file grants', async () => {
    const file = path.join(directory, 'local.wav');
    await writeFile(file, 'RIFF1234WAVEfmt data');
    const first = await launch();
    const [track] = first.session.importFiles([file]);
    await first.session.playSong(track);
    first.playing(60);
    await first.session.dispose();
    const next = await launch();
    expect(next.session.listLocalSongs()).toEqual([track]);
    expect(JSON.stringify(await next.session.snapshot())).not.toContain('music-restore-');
    expect(next.grant).not.toHaveBeenCalled();
    await next.session.onSmtcAction({ type: 'smtc', action: 'play' });
    expect(next.grant.mock.results[0].value.id).not.toEqual(first.grant.mock.results[0].value.id);
    expect(next.start.mock.calls[0][1]).toBeCloseTo(60, 0);
    await next.session.dispose();
  });

  it('checkpoints during uninterrupted playback and freezes the clock when a source goes away', async () => {
    const first = await launch();
    const source = first.register();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    await first.session.playSong(song);
    first.playing(20);
    await vi.advanceTimersByTimeAsync(400);
    for (let seconds = 1; seconds <= 11; seconds++) {
      first.playing(20 + seconds);
      await vi.advanceTimersByTimeAsync(1000);
    }
    // A checkpoint must be readable even if the shutdown path never runs.
    await vi.waitFor(async () => {
      const bookmark = JSON.parse(await readFile(path.join(directory, 'playback.json'), 'utf8'));
      expect(bookmark.position).toBeGreaterThanOrEqual(30);
    });
    source.unregister();
    await vi.advanceTimersByTimeAsync(30_000);
    await first.session.dispose();
    vi.useRealTimers();
    const next = await launch();
    expect((await next.session.snapshot()).state?.position).toBeCloseTo(32, 0);
    await next.session.dispose();
  });

  it('keeps mode and levels when clearing a restored queue before pressing play', async () => {
    const first = await launch();
    first.register();
    await first.session.playSong(song);
    await first.session.setVolume(0.23);
    await first.session.updateQueue({ action: 'loop', mode: 'one' });
    await first.session.dispose();
    const restored = await launch();
    await restored.session.updateQueue({ action: 'clear' });
    await restored.session.dispose();
    const next = await launch();
    expect(await next.session.snapshot()).toMatchObject({
      song: null,
      queue: { currentIndex: -1, items: [], loopMode: 'one' },
      state: { volume: 0.23, position: 0 },
    });
    await next.session.dispose();
  });

  it('does not reuse a previous position on a different track or trust malformed preferences', async () => {
    const first = await launch();
    first.register();
    await first.session.playSong(song);
    first.playing(75);
    await first.session.dispose();
    await writeFile(
      path.join(directory, 'playback.json'),
      JSON.stringify({
        ref: 'test:99',
        volume: -1,
        muted: 'false',
        position: 75,
        duration: 80,
      })
    );
    const next = await launch();
    expect((await next.session.snapshot()).state).toMatchObject({
      volume: 1,
      muted: false,
      position: 0,
      duration: 120,
    });
    await next.session.dispose();
  });
});
