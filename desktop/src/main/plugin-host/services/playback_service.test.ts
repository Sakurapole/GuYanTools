import { createPluginApi } from '../../../../../packages/plugin-sdk/src/runtime';
import { NetworkService } from './network_service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, link } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type {
  FileGrant,
  NetworkRequest,
  PlaybackRequest,
  PlaybackSource,
  PlaybackState,
} from '@/contracts/plugin_media';
import {
  PlaybackService,
  PLAYBACK_STATE_CHANNEL,
  type PlaybackContext,
  type PlaybackHooks,
} from './playback_service';
import type { PlaybackSample, PlaybackStream } from './playback_output';
import { audioResponse, resolvePlaybackSource } from './playback_source';

const source = { kind: 'asset', id: 'asset:dist/assets/chime.wav' } as const;
const file = { kind: 'file', grantId: 'grant', path: 'chime.wav' } as const;
const preview = { kind: 'preview', grantId: 'preview' } as const;
const wave = Buffer.from('RIFF1234WAVEfmt data');
const sample = { type: 'playing', position: 2, duration: 90, seekable: true } as const;
let root: string;
let service: PlaybackService;
let hooks: PlaybackHooks;
let owner: PlaybackContext;
let grant: FileGrant;
const send = vi.fn<PlaybackHooks['send']>();
const lease = vi.fn<NonNullable<PlaybackHooks['lease']>>();
const streams: Array<PlaybackStream & { notify: (sample: PlaybackSample) => void }> = [];
const create = (ctx = owner, src: PlaybackSource = source) =>
  service.handle(ctx, { action: 'createPlayer', options: { source: src, volume: 0.6 } });
const get = (playerId: string, ctx = owner) =>
  service.handle(ctx, { action: 'getState', playerId });
const play = (playerId: string, ctx = owner) => service.handle(ctx, { action: 'play', playerId });
const states = () => send.mock.calls.map((call) => call[2]);

beforeEach(async () => {
  vi.clearAllMocks();
  streams.length = 0;
  root = await mkdtemp(path.join(tmpdir(), 'playback-'));
  const dir = path.join(root, 'dist', 'assets');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'chime.wav'), wave);
  owner = {
    runtimeId: -42,
    pluginId: 'fixture',
    workspaceId: 'space',
    pluginRoot: root,
    assertPermission: vi.fn(),
  };
  grant = {
    id: 'grant',
    pluginId: owner.pluginId,
    rootPath: dir,
    accessMode: 'read',
    purpose: 'plugin-input',
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    maxBytes: 1024,
    revoked: false,
  };
  hooks = {
    send,
    lease,
    files: {
      getPlaybackGrant: () => grant,
      resolve: (_p, _g, target) => path.resolve(dir, target),
    },
    media: {
      getPlaybackPreview: () => ({
        grant: {
          id: 'preview',
          pluginId: grant.pluginId,
          url: 'app://plugin-media-preview/preview',
          expiresAt: grant.expiresAt,
        },
        sourceUrl: 'https://example.org/private',
        headers: new Headers(),
        credential: { secretKey: 'private', allowedOrigins: ['https://example.org'] },
      }),
    },
    network: {
      fetch: vi.fn(async (request: NetworkRequest) => ({
        status: 206,
        headers: { 'content-type': 'audio/wav', 'content-range': 'bytes 0-19/20' },
        finalUrl: request.url,
        body: wave.toString('base64'),
      })),
    },
    output: {
      start: (_audio, _position, notify) => {
        const stream = { notify, activate: vi.fn(), seek: vi.fn(), close: vi.fn() };
        streams.push(stream);
        return stream;
      },
      dispose: vi.fn(),
    },
  };
  service = new PlaybackService(hooks);
});
afterEach(async () => {
  service.dispose();
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});

describe('platform playback', () => {
  it('runs an offline timer chime and a separate player through two unmodified SDKs', async () => {
    const listeners = new Map<number, Set<(value: unknown) => void>>();
    hooks.send = (id, channel, state) => {
      expect(channel).toBe(PLAYBACK_STATE_CHANNEL);
      for (const listener of listeners.get(id) ?? []) listener(structuredClone(state));
    };
    function sdk(ctx: PlaybackContext) {
      const set = new Set<(value: unknown) => void>();
      listeners.set(ctx.runtimeId, set);
      return createPluginApi(
        async (channel, request) => {
          expect(channel).toBe('plugin-runtime:media:playback');
          return structuredClone(
            await service.handle(ctx, structuredClone(request) as PlaybackRequest)
          );
        },
        (channel, fn) => {
          if (channel === PLAYBACK_STATE_CHANNEL) set.add(fn);
          return () => {
            set.delete(fn);
          };
        }
      );
    }
    // An independent, permission-minimal plugin; no playlist, UI, URL, or grant.
    const timer: PlaybackContext = {
      ...owner,
      pluginId: 'fixture.timer',
      runtimeId: -99,
      pluginRoot: path.join(root, 'timer'),
      assertPermission: (permission) => {
        if (permission !== 'media.playback') throw new Error('undeclared');
      },
    };
    const assets = path.join(timer.pluginRoot, 'dist', 'assets');
    await mkdir(assets, { recursive: true });
    const tone = Buffer.alloc(44 + 800);
    tone.write('RIFF');
    tone.writeUInt32LE(tone.length - 8, 4);
    tone.write('WAVEfmt ', 8);
    tone.writeUInt32LE(16, 16);
    tone.writeUInt16LE(1, 20);
    tone.writeUInt16LE(1, 22);
    tone.writeUInt32LE(8000, 24);
    tone.writeUInt32LE(8000, 28);
    tone.writeUInt16LE(1, 32);
    tone.writeUInt16LE(8, 34);
    tone.write('data', 36);
    tone.writeUInt32LE(800, 40);
    for (let i = 0; i < 800; i++)
      tone[44 + i] = 128 + Math.round(50 * Math.sin((2 * Math.PI * 660 * i) / 8000));
    await writeFile(path.join(assets, 'done.wav'), tone);
    const original = await sdk(owner).media.createPlayer({ source });
    const chime = await sdk(timer).media.createPlayer({
      source: { kind: 'asset', id: 'asset:dist/assets/done.wav' },
      volume: 0.65,
      muted: false,
    });
    const originalEvents: PlaybackState[] = [];
    const timerEvents: PlaybackState[] = [];
    original.onStateChanged((s) => originalEvents.push(s));
    chime.onStateChanged((s) => timerEvents.push(s));
    await original.play();
    streams[0].notify(sample);
    await chime.play();
    expect(service.hasActivePlayback(timer.pluginId)).toBe(true);
    streams[1].notify({ ...sample, position: 0, duration: 0.1 });
    expect(originalEvents.at(-1)?.reason).toBe('focus-lost');
    expect(service.hasActivePlayback(owner.pluginId)).toBe(false);
    expect(timerEvents.every((s) => s.playerId === chime.playerId)).toBe(true);
    expect(streams[1].activate).toHaveBeenCalledWith(0.65, false);
    service.stopPlugin(timer.pluginId);
    expect((await chime.getState()).status).toBe('stopped');
    expect(service.hasActivePlayback(timer.pluginId)).toBe(false);
    await chime.play();
    streams[2].notify({ ...sample, type: 'ended', position: 0.1, duration: 0.1 });
    expect(timerEvents.at(-1)?.status).toBe('ended');
    expect(hooks.network.fetch).not.toHaveBeenCalled();
    await Promise.all([chime.dispose(), original.dispose()]);
    expect([...listeners.values()].every((set) => !set.size)).toBe(true);
  });
  it('does not autoplay and keeps command state, clocks, revision and terminal events ordered', async () => {
    const { playerId, status } = await create();
    expect(status).toBe('ready');
    expect(streams).toHaveLength(0);
    expect(owner.assertPermission).toHaveBeenCalledWith('media.playback');
    expect(owner.assertPermission).not.toHaveBeenCalledWith('files.read');
    await expect(
      service.handle(owner, { action: 'seek', playerId, position: 2 })
    ).rejects.toThrow();
    await play(playerId);
    expect(lease).toHaveBeenCalledWith(-42, true);
    const first = streams[0];
    first.notify(sample);
    expect(first.activate).toHaveBeenCalledWith(0.6, false);
    await service.handle(owner, { action: 'setMuted', playerId, muted: true });
    await service.handle(owner, { action: 'setVolume', playerId, volume: 0.3 });
    expect(first.activate).toHaveBeenLastCalledWith(0.3, true);
    await expect(
      service.handle(owner, { action: 'setVolume', playerId, volume: NaN })
    ).rejects.toThrow();
    await expect(
      service.handle(owner, { action: 'seek', playerId, position: 91 })
    ).rejects.toThrow();
    await service.handle(owner, { action: 'seek', playerId, position: 20 });
    expect(first.seek).toHaveBeenCalledWith(20);
    await service.handle(owner, { action: 'pause', playerId });
    expect(lease).toHaveBeenLastCalledWith(-42, false);
    expect(first.close).toHaveBeenCalledOnce();
    await service.handle(owner, { action: 'setSource', playerId, source });
    first.notify({ ...sample, type: 'ended' });
    expect(await get(playerId)).toMatchObject({
      status: 'ready',
      sourceRevision: 2,
      position: 0,
      seekable: false,
      muted: true,
    });
    await play(playerId);
    streams[1].notify(sample);
    streams[1].notify({ ...sample, type: 'ended' });
    streams[1].notify({ ...sample, type: 'ended' });
    expect(states().filter((s) => s.status === 'ended')).toHaveLength(1);
    expect(lease).toHaveBeenLastCalledWith(-42, false);
    expect(await service.handle(owner, { action: 'stop', playerId })).toMatchObject({
      status: 'stopped',
      position: 0,
    });
    await play(playerId);
    const disposed = await service.handle(owner, { action: 'dispose', playerId });
    expect(await service.handle(owner, { action: 'dispose', playerId })).toEqual(disposed);
    await expect(
      service.handle({ ...owner, runtimeId: 12 }, { action: 'dispose', playerId })
    ).rejects.toThrow('HANDLE_DENIED');
    await expect(get(playerId)).rejects.toThrow('HANDLE_DENIED');
    expect(
      send.mock.calls.every(
        ([id, ch, state], i) =>
          id === -42 && ch === PLAYBACK_STATE_CHANNEL && state.sequence === i + 1
      )
    ).toBe(true);
  });
  it('isolates handles and transfers focus only when another principal really starts', async () => {
    const second = { ...owner, runtimeId: 101, pluginId: 'alarm' };
    const a = (await create()).playerId;
    const b = (await create(second)).playerId;
    for (const other of [
      second,
      { ...owner, runtimeId: 4 },
      { ...owner, workspaceId: 'other' },
      { ...owner, pluginId: 'other' },
    ])
      await expect(play(a, other)).rejects.toThrow('HANDLE_DENIED');
    await play(a);
    streams[0].notify(sample);
    await play(b, second);
    streams[1].notify({ type: 'error', code: 'PLAYBACK_DECODE_ERROR' });
    expect((await get(a)).status).toBe('playing');
    await play(b, second);
    expect(streams[2].activate).not.toHaveBeenCalled();
    streams[2].notify(sample);
    expect(await get(a)).toMatchObject({ status: 'paused', reason: 'focus-lost' });
    expect(streams[0].close).toHaveBeenCalledOnce();
    expect(send).toHaveBeenLastCalledWith(
      101,
      PLAYBACK_STATE_CHANNEL,
      expect.objectContaining({ playerId: b, status: 'playing' })
    );
    service.disposePlugin(second.pluginId);
    expect(lease).toHaveBeenLastCalledWith(101, false);
    expect((await get(a)).status).toBe('paused');
  });
  it('aggregates leases, fails closed on loss, times out stalled buffers and stops on device change', async () => {
    const a = (await create()).playerId;
    const b = (await create()).playerId;
    vi.useFakeTimers();
    await play(a);
    streams[0].notify(sample);
    await play(b);
    streams[1].notify(sample);
    expect(lease.mock.calls).toEqual([[-42, true]]);
    streams[1].notify({ type: 'device-change' });
    expect(await get(b)).toMatchObject({ status: 'paused', reason: 'device-change' });
    await play(a);
    streams[2].notify({ type: 'error', code: 'PLAYBACK_OUTPUT_LOST' });
    expect((await get(a)).error?.code).toBe('PLAYBACK_OUTPUT_LOST');
    await play(b);
    streams[3].notify({ ...sample, type: 'waiting' });
    vi.advanceTimersByTime(15001);
    expect((await get(b)).error?.code).toBe('PLAYBACK_TIMEOUT');
    expect(lease).toHaveBeenLastCalledWith(-42, false);
  });
  it('cancels late loads on replacement and runtime teardown', async () => {
    const { playerId } = await create();
    const first = service.handle(owner, { action: 'setSource', playerId, source });
    const next = service.handle(owner, { action: 'setSource', playerId, source });
    await expect(first).rejects.toThrow('CANCELLED');
    expect((await next).sourceRevision).toBe(3);
    const last = service.handle(owner, { action: 'setSource', playerId, source });
    service.disposeRuntime(-42);
    await expect(last).rejects.toThrow('CANCELLED');
    expect(states().at(-1)?.status).toBe('disposed');
    await expect(play(playerId)).rejects.toThrow();
  });
});

describe('authorized playback sources', () => {
  it('rejects paths, raw network data, links, non-audio bytes and invalid FileGrants', async () => {
    const dir = grant.rootPath;
    await writeFile(path.join(dir, 'fake.wav'), 'not audio content');
    await link(path.join(dir, 'fake.wav'), path.join(dir, 'linked.wav'));
    for (const id of [
      'https://example.org/a.wav',
      'asset:dist/assets/../chime.wav',
      'asset:dist/assets/C:/x.wav',
      'asset:dist/assets/linked.wav',
      'asset:dist/assets/chime.wav:ads',
    ])
      await expect(create(owner, { kind: 'asset', id })).rejects.toThrow();
    await writeFile(path.join(dir, 'invalid.wav'), 'not audio content');
    await expect(create(owner, { ...file, path: 'invalid.wav' })).rejects.toThrow();
    await expect(create(owner, { ...file, path: '../chime.wav' })).rejects.toThrow();
    await expect(
      create(owner, { ...preview, url: 'https://example.org' } as PlaybackSource)
    ).rejects.toThrow();
    for (const change of [
      { accessMode: 'read-write' },
      { pluginId: 'other' },
      { expiresAt: 'invalid' },
      { revoked: true },
      { maxBytes: 5 },
    ]) {
      const original = grant;
      grant = { ...grant, ...change } as FileGrant;
      await expect(create(owner, file)).rejects.toThrow();
      grant = original;
    }
    expect(streams).toHaveLength(0);
  });
  it('checks read permissions and tears down immediately on revocation, expiry, or lost permissions', async () => {
    vi.useFakeTimers();
    const { playerId } = await create(owner, file);
    await play(playerId);
    expect(owner.assertPermission).toHaveBeenCalledWith('files.read');
    service.revokeGrant(owner.pluginId, file.grantId);
    expect(streams[0].close).toHaveBeenCalledOnce();
    await expect(get(playerId)).rejects.toThrow();
    grant.expiresAt = new Date(Date.now() + 200).toISOString();
    const another = (await create(owner, file)).playerId;
    await play(another);
    vi.advanceTimersByTime(200);
    expect(states().at(-1)?.error?.code).toBe('MEDIA_SOURCE_EXPIRED');
    expect(streams[1].close).toHaveBeenCalledOnce();
    const third = (await create()).playerId;
    await play(third);
    vi.mocked(owner.assertPermission).mockImplementation(() => {
      throw new Error('revoked');
    });
    streams[2].notify(sample);
    expect(streams[2].close).toHaveBeenCalledOnce();
    expect(states().at(-1)?.status).toBe('disposed');
  });
  it('uses the approved network transport and serves only bounded ranges without exposing upstream details', async () => {
    const audio = await resolvePlaybackSource(hooks, owner, preview);
    expect(hooks.network.fetch).toHaveBeenCalledWith(
      expect.objectContaining({ followRedirects: true, headers: { range: 'bytes=0-524287' } }),
      owner.pluginId
    );
    for (const permission of ['network.fetch', 'media.preview', 'secrets.self'])
      expect(owner.assertPermission).toHaveBeenCalledWith(permission);
    const read = (range: string) =>
      audioResponse(
        audio,
        new Request('https://platform-audio.invalid/audio/x', { headers: { range } }),
        new AbortController().signal
      );
    const response = read('bytes=4-7');
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 4-7/20');
    expect(await response.text()).toBe('1234');
    expect(read('bytes=5-4').status).toBe(416);
    expect(read('bytes=1-2,3-4').status).toBe(416);
    await create(owner, preview);
    expect(JSON.stringify(states())).not.toContain('private');
    grant.pluginId = 'other';
    expect(() => audio.check()).toThrow();
  });
  it('stops the entire workspace, including a pending network authorization', async () => {
    const a = (await create()).playerId;
    await play(a);
    streams[0].notify(sample);
    vi.mocked(hooks.network.fetch).mockImplementationOnce(() => new Promise(() => {}));
    const pending = create(owner, preview);
    expect(hooks.network.fetch).toHaveBeenCalledOnce();
    service.disposeWorkspace(owner.workspaceId);
    await expect(pending).rejects.toThrow('PLAYBACK_CANCELLED');
    expect(streams[0].close).toHaveBeenCalledOnce();
    expect(lease).toHaveBeenLastCalledWith(owner.runtimeId, false);
    await expect(play(a)).rejects.toThrow('PLAYBACK_HANDLE_DENIED');
  });
  it('uses the real network policy with a controlled range transport and keeps credentials in main', async () => {
    const full = Buffer.concat([wave, Buffer.alloc(524288)]);
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('cookie')).toBe('cookie-value');
      expect(init?.redirect).toBe('manual');
      const offset = headers.get('range') === 'bytes=0-524287' ? 0 : 524288;
      const end = Math.min(offset + 524288, full.length);
      return new Response(new Uint8Array(full.subarray(offset, end)), {
        status: 206,
        headers: {
          'content-type': 'audio/wav',
          'content-range': 'bytes ' + offset + '-' + (end - 1) + '/' + full.length,
        },
      });
    });
    hooks.network = new NetworkService(async () => 'cookie-value', fetcher);
    const audio = await resolvePlaybackSource(hooks, owner, preview);
    const response = audioResponse(
      audio,
      new Request('https://platform-audio.invalid/'),
      new AbortController().signal
    );
    expect(Buffer.from(await response.arrayBuffer()).equals(full)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(Object.fromEntries(response.headers))).not.toContain('cookie-value');
    fetcher.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: 'https://other.org' } })
    );
    await expect(create(owner, preview)).rejects.toThrow('PLAYBACK_SOURCE_DENIED');
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('follows network-policy-approved CDN redirects when reading preview audio', async () => {
    const sourceUrl = 'https://example.org/private';
    const deliveryUrl = 'https://cdn.example.org/song.wav';
    hooks.media = {
      getPlaybackPreview: () => ({
        grant: {
          id: 'preview',
          pluginId: grant.pluginId,
          url: 'app://plugin-media-preview/preview',
          expiresAt: grant.expiresAt,
        },
        sourceUrl,
        headers: new Headers(),
      }),
    };
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === sourceUrl)
        return new Response(null, {
          status: 302,
          headers: { location: deliveryUrl },
        });
      expect(String(input)).toBe(deliveryUrl);
      expect(init?.redirect).toBe('manual');
      expect(new Headers(init?.headers).get('range')).toBe('bytes=0-524287');
      return new Response(new Uint8Array(wave), {
        status: 206,
        headers: {
          'content-type': 'audio/wav',
          'content-range': 'bytes 0-19/20',
          etag: 'song-v1',
        },
      });
    });
    hooks.network = new NetworkService(async () => null, fetcher);

    const audio = await resolvePlaybackSource(hooks, owner, preview);

    expect(audio.size).toBe(wave.length);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('accepts audio CDN MIME aliases and verified octet-stream payloads across range chunks', async () => {
    const flac = Buffer.concat([
      Buffer.from('fLaC\x00\x00\x00\x220123456789'),
      Buffer.alloc(524288),
    ]);
    const m4a = Buffer.from('\x00\x00\x00\x18ftypM4A \x00\x00\x00\x00M4A ', 'latin1');
    const mp3 = Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00\xff\xfb\x90\x00', 'latin1');
    hooks.media = {
      getPlaybackPreview: () => ({
        grant: {
          id: 'preview',
          pluginId: grant.pluginId,
          url: 'app://plugin-media-preview/preview',
          expiresAt: grant.expiresAt,
        },
        sourceUrl: 'http://m702.music.126.net/song.flac',
        headers: new Headers(),
      }),
    };
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const offset = new Headers(init?.headers).get('range') === 'bytes=0-524287' ? 0 : 524288;
      const end = Math.min(offset + 524288, flac.length);
      return new Response(new Uint8Array(flac.subarray(offset, end)), {
        status: 206,
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': 'bytes ' + offset + '-' + (end - 1) + '/' + flac.length,
          etag: '"flac-v1"',
        },
      });
    });
    hooks.network = new NetworkService(
      async () => null,
      fetcher,
      undefined,
      async () => [{ address: '198.18.4.30', family: 4 as const }],
      {
        allowSyntheticTun: true,
        isSyntheticTunAllowed: (pluginId) => pluginId === owner.pluginId,
      }
    );

    const flacAudio = await resolvePlaybackSource(hooks, owner, preview);
    expect(flacAudio.mime).toBe('audio/flac');
    const streamed = audioResponse(
      flacAudio,
      new Request('https://platform-audio.invalid/'),
      new AbortController().signal
    );
    expect(streamed.headers.get('content-type')).toBe('audio/flac');
    expect(Buffer.from(await streamed.arrayBuffer()).equals(flac)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);

    const notAudio = Buffer.from('<html>error</html>');
    hooks.network = {
      fetch: vi
        .fn()
        .mockResolvedValueOnce({
          status: 206,
          headers: {
            'content-type': 'audio/x-m4a; charset=UTF-8',
            'content-range': `bytes 0-${m4a.length - 1}/${m4a.length}`,
          },
          finalUrl: 'http://m702.music.126.net/song.m4a',
          body: m4a.toString('base64'),
        })
        .mockResolvedValueOnce({
          status: 206,
          headers: {
            'content-type': 'audio/mp3',
            'content-range': `bytes 0-${mp3.length - 1}/${mp3.length}`,
          },
          finalUrl: 'http://m702.music.126.net/song.mp3',
          body: mp3.toString('base64'),
        })
        .mockResolvedValueOnce({
          status: 206,
          headers: {
            'content-type': 'application/octet-stream',
            'content-range': `bytes 0-${notAudio.length - 1}/${notAudio.length}`,
          },
          finalUrl: 'http://m702.music.126.net/not-audio',
          body: notAudio.toString('base64'),
        })
        .mockResolvedValueOnce({
          status: 206,
          headers: {
            'content-type': 'text/html',
            'content-range': `bytes 0-${mp3.length - 1}/${mp3.length}`,
          },
          finalUrl: 'http://m702.music.126.net/polyglot',
          body: mp3.toString('base64'),
        }),
    };

    expect((await resolvePlaybackSource(hooks, owner, preview)).mime).toBe('audio/mp4');
    expect((await resolvePlaybackSource(hooks, owner, preview)).mime).toBe('audio/mpeg');
    await expect(resolvePlaybackSource(hooks, owner, preview)).rejects.toThrow(
      'PLAYBACK_SOURCE_DENIED'
    );
    await expect(resolvePlaybackSource(hooks, owner, preview)).rejects.toThrow(
      'PLAYBACK_SOURCE_DENIED'
    );
  });
  it('accepts FLAC payloads served with mislabeled audio MIME, ID3v2 prefix, or short 206 chunks while rejecting HTML', async () => {
    const rawFlac = Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(600_000, 0x22)]);
    // Construct a FLAC file preceded by a 5000-byte ID3v2.3 tag (> 4 KiB).
    const id3PayloadSize = 5000;
    const id3Header = Buffer.from([
      0x49,
      0x44,
      0x33,
      0x03,
      0x00,
      0x00,
      (id3PayloadSize >> 21) & 0x7f,
      (id3PayloadSize >> 14) & 0x7f,
      (id3PayloadSize >> 7) & 0x7f,
      id3PayloadSize & 0x7f,
    ]);
    const id3Flac = Buffer.concat([
      id3Header,
      Buffer.alloc(id3PayloadSize, 0x00),
      Buffer.from('fLaC'),
      Buffer.alloc(1024, 0x33),
    ]);
    const htmlErr = Buffer.from('<html>403 Forbidden</html>');

    hooks.media = {
      getPlaybackPreview: () => ({
        grant: {
          id: 'preview',
          pluginId: grant.pluginId,
          url: 'app://plugin-media-preview/preview',
          expiresAt: grant.expiresAt,
        },
        sourceUrl: 'http://m804.music.126.net/song.flac',
        headers: new Headers(),
      }),
    };

    // 1. NetEase-style .flac served with audio/mpeg;charset=UTF-8 and capped 256 KiB 206 responses.
    const cappedFetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const rangeHeader = new Headers(init?.headers).get('range') ?? '';
      const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader);
      const start = Number(match![1]);
      const requestedEnd = Number(match![2]);
      const end = Math.min(requestedEnd, start + 262_144 - 1, rawFlac.length - 1);
      return new Response(new Uint8Array(rawFlac.subarray(start, end + 1)), {
        status: 206,
        headers: {
          'content-type': 'audio/mpeg;charset=UTF-8',
          'content-range': `bytes ${start}-${end}/${rawFlac.length}`,
          etag: '"flac-netease-v1"',
        },
      });
    });
    hooks.network = new NetworkService(
      async () => null,
      cappedFetcher,
      undefined,
      async () => [{ address: '198.18.4.31', family: 4 as const }],
      {
        allowSyntheticTun: true,
        isSyntheticTunAllowed: (pluginId) => pluginId === owner.pluginId,
      }
    );

    const mislabeledFlac = await resolvePlaybackSource(hooks, owner, preview);
    expect(mislabeledFlac.mime).toBe('audio/flac');
    expect(mislabeledFlac.size).toBe(rawFlac.length);
    const fullStream = audioResponse(
      mislabeledFlac,
      new Request('https://platform-audio.invalid/'),
      new AbortController().signal
    );
    expect(fullStream.headers.get('content-type')).toBe('audio/flac');
    expect(Buffer.from(await fullStream.arrayBuffer()).equals(rawFlac)).toBe(true);

    // 2. application/x-flac, ID3v2-prefixed FLAC, and security rejection of HTML / polyglots.
    const smallFlac = Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(64, 0x11)]);
    hooks.network = {
      fetch: vi
        .fn()
        .mockResolvedValueOnce({
          status: 206,
          headers: {
            'content-type': 'application/x-flac',
            'content-range': `bytes 0-${smallFlac.length - 1}/${smallFlac.length}`,
          },
          finalUrl: 'http://m701.music.126.net/song.flac',
          body: smallFlac.toString('base64'),
        })
        .mockResolvedValueOnce({
          status: 206,
          headers: {
            'content-type': 'audio/mpeg',
            'content-range': `bytes 0-${id3Flac.length - 1}/${id3Flac.length}`,
          },
          finalUrl: 'http://m701.music.126.net/id3.flac',
          body: id3Flac.toString('base64'),
        })
        .mockResolvedValueOnce({
          status: 206,
          headers: {
            'content-type': 'audio/flac',
            'content-range': `bytes 0-${id3Flac.length - 1}/${id3Flac.length}`,
          },
          finalUrl: 'http://m701.music.126.net/id3.flac',
          body: id3Flac.toString('base64'),
        })
        .mockResolvedValueOnce({
          status: 206,
          headers: {
            'content-type': 'audio/mpeg',
            'content-range': `bytes 0-${htmlErr.length - 1}/${htmlErr.length}`,
          },
          finalUrl: 'http://m701.music.126.net/err',
          body: htmlErr.toString('base64'),
        })
        .mockResolvedValueOnce({
          status: 206,
          headers: {
            'content-type': 'text/html',
            'content-range': `bytes 0-${smallFlac.length - 1}/${smallFlac.length}`,
          },
          finalUrl: 'http://m701.music.126.net/polyglot.flac',
          body: smallFlac.toString('base64'),
        }),
    };

    expect((await resolvePlaybackSource(hooks, owner, preview)).mime).toBe('audio/flac');
    expect((await resolvePlaybackSource(hooks, owner, preview)).mime).toBe('audio/flac');
    expect((await resolvePlaybackSource(hooks, owner, preview)).mime).toBe('audio/flac');
    await expect(resolvePlaybackSource(hooks, owner, preview)).rejects.toThrow(
      'PLAYBACK_SOURCE_DENIED'
    );
    await expect(resolvePlaybackSource(hooks, owner, preview)).rejects.toThrow(
      'PLAYBACK_SOURCE_DENIED'
    );
  });
  it('rejects unapproved redirect targets, bad ranges and network errors without exposing secrets', async () => {
    const result = {
      status: 206,
      body: wave.toString('base64'),
      headers: { 'content-type': 'audio/wav', 'content-range': 'bytes 1-20/21' },
      finalUrl: 'https://example.org/private',
    };
    vi.mocked(hooks.network.fetch)
      .mockResolvedValueOnce(result)
      .mockResolvedValueOnce({ ...result, status: 302, finalUrl: 'https://other.org' })
      .mockRejectedValueOnce(new Error('private'));
    for (let i = 0; i < 3; i++)
      await expect(create(owner, preview)).rejects.toThrow('PLAYBACK_SOURCE_DENIED');
    expect(JSON.stringify(states())).not.toContain('private');
  });
});
