import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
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
  it('restores heart continuation without requesting recommendations until playback resumes', async () => {
    const heart = { sourceId: 'test', collectionId: 'heart-1' };
    const next = { ...song, sourceSongId: '2', ref: 'test:2', title: 'Next' };
    const fetch = vi.fn(async () => ({
      collection: { id: 'heart-1', kind: 'heart' as const, title: 'Heart', sourceId: 'test' },
      items: [next],
    }));
    function register(instance: Awaited<ReturnType<typeof launch>>) {
      instance.session.service.sources.register({
        id: 'test',
        displayName: 'Test',
        capabilities: ['playback.audio', 'recommendations', 'recommendations.heart'],
        getAudioSource: instance.audio,
        listCollections: async () => ({ items: [], hasMore: false }),
        getCollectionDetail: fetch,
      });
    }
    const first = await launch();
    register(first);
    await first.session.updateQueue({ action: 'replace', items: [song], index: 0, heart });
    await first.session.dispose();
    const second = await launch();
    register(second);
    expect((await second.session.snapshot()).queue.heart).toEqual(heart);
    expect(fetch).not.toHaveBeenCalled();
    await second.session.command('play');
    second.playing(0);
    await vi.waitFor(() => expect(second.session.service.queue.peekNext()?.ref).toBe('test:2'));
    expect(fetch).toHaveBeenCalledTimes(1);
    await second.session.dispose();
  });

  it('controls the queue from global shortcuts, including before a restored player exists', async () => {
    const first = await launch();
    for (const action of ['toggle', 'previous', 'next'] as const) {
      await first.session.handleShortcut(action);
    }
    expect(first.start).not.toHaveBeenCalled();
    first.register();
    const second = { ...song, sourceSongId: '2', ref: 'test:2', title: 'Track Two' };
    await first.session.updateQueue({ action: 'replace', items: [song, second], index: 0 });
    first.playing(20);
    await first.session.handleShortcut('toggle');
    expect((await first.session.snapshot()).state?.status).toBe('paused');
    await first.session.seek(37);
    await first.session.dispose();

    const next = await launch();
    next.register();
    await next.session.handleShortcut('toggle');
    expect(next.start.mock.calls[0][1]).toBe(37);
    next.playing(38);
    await next.session.handleShortcut('next');
    expect((await next.session.snapshot()).song?.ref).toBe(second.ref);
    await next.session.handleShortcut('previous');
    expect((await next.session.snapshot()).song?.ref).toBe(song.ref);
    await next.session.dispose();
  });

  it('keeps unplayed imports, likes, playlist edits and recent tracks independently of the queue', async () => {
    const first = await launch();
    first.register();
    const a = path.join(directory, 'first.wav');
    const b = path.join(directory, 'unplayed.flac');
    await writeFile(a, 'RIFF1234WAVEfmt data');
    const [one, two] = first.session.importFiles([a, b, b]);
    await first.session.saveLibrary();
    expect(JSON.parse(await readFile(path.join(directory, 'library.json'), 'utf8'))).toHaveLength(
      2
    );

    const lists = first.session.collections;
    const details = { name: '夜航', description: '收藏', tags: ['纯音'] };
    const { id } = lists.update({ action: 'create', details, items: [two, song] }).playlists[0];
    const other = lists.update({ action: 'create', details }).playlists[0].id;
    lists.update({ action: 'move', id, direction: -1 });
    lists.update({ action: 'edit', id, details: { ...details, name: '夜航 II' } });
    lists.update({ action: 'add', id, items: [two, one] });
    lists.update({ action: 'add', id: 'favorites', items: [song, two] });
    await first.session.saveLibrary();
    await first.session.playSong(song);
    first.playing(10);
    await first.session.playSong(one);
    first.playing(3);
    first.playing(4);
    await first.session.updateQueue({ action: 'clear' });
    await first.session.dispose();

    const second = await launch();
    expect(second.session.listLocalSongs()).toEqual([one, two]);
    expect(second.session.importFiles([b])).toEqual([two]);
    expect(second.grant).not.toHaveBeenCalled();
    expect((await second.session.snapshot()).queue.items).toEqual([]);
    const restored = second.session.collections.snapshot();
    expect(restored.playlists.map((list) => list.id)).toEqual([id, other]);
    expect(restored.playlists[0]).toMatchObject({ ...details, name: '夜航 II' });
    expect(restored.playlists[0].items.map((item) => item.ref)).toEqual([
      two.ref,
      song.ref,
      one.ref,
    ]);
    expect(restored.favorites.items.map((item) => item.ref)).toEqual([song.ref, two.ref]);
    expect(restored.recent.map((item) => item.ref)).toEqual([one.ref, song.ref]);
    expect(JSON.stringify(restored)).not.toMatch(
      /music-restore-|not-for-disk|preview-lease|temporary-audio/
    );
    for (const file of ['collections.json', 'recent.json', 'queue.json']) {
      expect(await readFile(path.join(directory, file), 'utf8')).not.toMatch(
        /music-restore-|not-for-disk|preview-lease|temporary-audio/
      );
    }
    const changes = second.session.collections;
    changes.update({ action: 'delete', id: other });
    changes.update({ action: 'remove', id, ref: song.ref });
    changes.update({ action: 'remove', id: 'favorites', ref: two.ref });
    await second.session.dispose();
    const third = await launch();
    const final = third.session.collections.snapshot();
    expect(final.playlists).toHaveLength(1);
    expect(final.playlists[0].items).toEqual([two, one]);
    expect(final.favorites.items.map((item) => item.ref)).toEqual([song.ref]);
    await third.session.playSong(final.playlists[0].items[1]);
    expect(third.grant).toHaveBeenCalledOnce();
    await third.session.dispose();
  });

  it('imports the old queue path map once and retains songs after the queue is emptied', async () => {
    const file = path.join(directory, 'legacy.wav');
    const track = {
      ...song,
      ref: 'local:legacy',
      title: 'legacy',
      sourceId: 'local',
      sourceSongId: 'legacy',
    };
    await writeFile(
      path.join(directory, 'queue.json'),
      JSON.stringify({
        items: [track],
        currentIndex: 0,
        loopMode: 'one',
        order: [],
        localPaths: { [track.ref]: file, 'local:other': path.join(directory, 'other.mp3') },
      })
    );
    const first = await launch();
    expect(first.session.listLocalSongs()).toMatchObject([{ ref: track.ref, title: 'legacy' }]);
    await first.session.updateQueue({ action: 'clear' });
    await first.session.dispose();
    const second = await launch();
    expect(second.session.listLocalSongs()).toMatchObject([{ ref: track.ref, title: 'legacy' }]);
    expect(second.session.importFiles([file])[0].ref).toBe(track.ref);
    await second.session.dispose();
  });

  it('isolates malformed records and never restores paths supplied by a playlist', async () => {
    await writeFile(
      path.join(directory, 'library.json'),
      JSON.stringify([
        null,
        { id: 'invalid', path: 'relative.mp3' },
        { id: 'other', path: path.join(directory, 'other.txt') },
        { id: 'valid', path: path.join(directory, 'valid.ogg') },
      ])
    );
    const invalid = { ...song, sourceId: 'local', sourceSongId: 'unknown', path: 'forged.wav' };
    await writeFile(
      path.join(directory, 'collections.json'),
      JSON.stringify({
        favorites: { items: [invalid, null, song, song] },
        playlists: [
          null,
          { id: 'wrong' },
          { id: 'ok', name: 'Good', description: '', tags: [], items: [invalid, song] },
        ],
      })
    );
    const { session, grant } = await launch();
    expect(session.listLocalSongs().map(({ ref }) => ref)).toEqual(['local:valid']);
    const restored = session.collections.snapshot();
    expect(restored.playlists).toMatchObject([{ id: 'ok', items: [{ ref: song.ref }] }]);
    expect(restored.favorites.items).toMatchObject([{ ref: song.ref }]);
    expect(grant).not.toHaveBeenCalled();
    await session.dispose();
  });

  it('reports write failures and retries pending imports on shutdown', async () => {
    const { session } = await launch();
    const file = path.join(directory, 'library.json');
    await mkdir(file);
    const tracks = session.importFiles([path.join(directory, 'sample.wav')]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(session.saveLibrary()).rejects.toThrow('MUSIC_LIBRARY_SAVE_FAILED');
    } finally {
      warn.mockRestore();
      await rmdir(file);
    }
    await session.dispose();
    const next = await launch();
    expect(next.session.listLocalSongs()).toEqual(tracks);
    await next.session.dispose();
  });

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
