import { PlaybackService } from './playback_service';
import { describe, expect, it, vi } from 'vitest';
import { FileGrantService } from './file_grant_service';
import { MediaService } from './media_service';

type PreviewFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

describe('MediaService', () => {
  it('uses fixed ffprobe/ffmpeg argument shapes', async () => {
    const grants = new FileGrantService();
    const grant = grants.create('plugin.one', {
      purpose: 'media',
      rootPath: 'C:/tmp/plugin-one',
      accessMode: 'read-write',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      maxBytes: 1_000,
    });
    const calls: string[][] = [];
    const run = vi.fn(async (command: 'ffprobe' | 'ffmpeg', args: string[]) => {
      calls.push([command, ...args]);
      return command === 'ffprobe' ? '{"format":{"duration":"1.5"},"streams":[]}' : '';
    });
    const service = new MediaService(grants, run);
    const probe = await service.probe('plugin.one', grant.id, 'input.mp4');
    expect(probe.durationMs).toBe(1500);
    await service.transcode('plugin.one', grant.id, 'input.mp4', grant.id, 'output.mp4', {
      videoCodec: 'copy',
    });
    expect(calls[1]).toContain('-c:v');
    await expect(
      service.transcode('plugin.one', grant.id, 'input.mp4', grant.id, 'output.mp4', {
        videoCodec: '-i',
      })
    ).rejects.toThrow('PLUGIN_MEDIA_OPTION_INVALID');
  });

  it('proxies preview range requests with plugin-supplied safe headers', async () => {
    const grants = new FileGrantService();
    const forwardedHeaders: Headers[] = [];
    const fetcher: PreviewFetcher = async (_input, init) => {
      forwardedHeaders.push(new Headers(init?.headers));
      return new Response(new Uint8Array([1, 2]), {
        status: 206,
        headers: {
          'Content-Length': '2',
          'Content-Range': 'bytes 0-1/8',
        },
      });
    };
    const service = new MediaService(grants, vi.fn(), fetcher);

    const preview = await service.createPreview(
      'plugin.one',
      'https://cdn.example/media.m4s',
      'video/mp4',
      { Referer: 'https://www.bilibili.com/' }
    );
    const response = await service.handlePreviewRequest(
      new Request(preview.url, {
        headers: { Range: 'bytes=0-1' },
      })
    );

    expect(preview.url).toMatch(/^app:\/\/plugin-media-preview\//);
    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Type')).toBe('video/mp4');
    expect(response.headers.get('Content-Range')).toBe('bytes 0-1/8');
    expect(forwardedHeaders[0].get('Range')).toBe('bytes=0-1');
    expect(forwardedHeaders[0].get('Referer')).toBe('https://www.bilibili.com/');
  });

  it('injects a referenced plugin credential only for the preview source origin', async () => {
    const grants = new FileGrantService();
    const forwardedHeaders: Headers[] = [];
    const service = new MediaService(
      grants,
      vi.fn(),
      async (_input, init) => {
        forwardedHeaders.push(new Headers(init?.headers));
        return new Response(new Uint8Array([1]), { status: 206 });
      },
      async (pluginId, key) =>
        pluginId === 'plugin.one' && key === 'bilibili.session' ? 'SESSDATA=member-cookie' : null
    );
    const preview = await service.createPreview(
      'plugin.one',
      'https://cdn.example/media.m4s',
      'video/mp4',
      undefined,
      { secretKey: 'bilibili.session', allowedOrigins: ['https://cdn.example'] }
    );

    await service.handlePreviewRequest(new Request(preview.url));

    expect(forwardedHeaders[0].get('Cookie')).toBe('SESSDATA=member-cookie');
    await expect(
      service.createPreview(
        'plugin.one',
        'https://other.example/media.m4s',
        'video/mp4',
        undefined,
        { secretKey: 'bilibili.session', allowedOrigins: ['https://cdn.example'] }
      )
    ).rejects.toThrow('PLUGIN_MEDIA_PREVIEW_CREDENTIAL_ORIGIN_DENIED');
  });
});

describe('MediaService playback', () => {
  const url = 'https://cdn.example/chime.wav';
  it('returns scoped snapshots without resolving a secret or exposing upstream data in the grant', async () => {
    const secret = vi.fn();
    const media = new MediaService(new FileGrantService(), vi.fn(), vi.fn(), secret);
    const credential = { secretKey: 'session', allowedOrigins: ['https://cdn.example'] };
    const grant = await media.createPreview(
      'plugin.one',
      url,
      'audio/wav',
      { Accept: 'audio/wav' },
      credential
    );
    const { id } = grant;
    expect(JSON.stringify(grant)).not.toContain('cdn.example');
    expect(() => media.getPlaybackPreview('plugin.two', id)).toThrow('PLUGIN_MEDIA_PREVIEW_DENIED');
    const record = media.getPlaybackPreview('plugin.one', id);
    expect(record).toMatchObject({ grant, sourceUrl: url, credential });
    record.headers.set('accept', 'other');
    record.credential!.allowedOrigins.length = 0;
    grant.expiresAt = 'invalid';
    record.grant.pluginId = 'plugin.two';
    credential.allowedOrigins.length = 0;
    const current = media.getPlaybackPreview('plugin.one', id);
    expect(current.headers.get('accept')).toBe('audio/wav');
    expect(current.credential?.allowedOrigins).toEqual(['https://cdn.example']);
    expect(secret).not.toHaveBeenCalled();
  });

  it('rejects an expired grant on both playback and preview paths', async () => {
    vi.useFakeTimers();
    try {
      const media = new MediaService(new FileGrantService());
      const grant = await media.createPreview('plugin.one', url);
      vi.setSystemTime(Date.parse(grant.expiresAt));
      expect(() => media.getPlaybackPreview('plugin.one', grant.id)).toThrow(
        'PLUGIN_MEDIA_PREVIEW_DENIED'
      );
      expect((await media.handlePreviewRequest(new Request(grant.url))).status).toBe(404);
    } finally {
      vi.useRealTimers();
    }
  });

  it('revokes a playing preview immediately through the host subscription', async () => {
    const files = new FileGrantService();
    const media = new MediaService(files);
    const pluginId = 'plugin.one';
    const grant = await media.createPreview(pluginId, url, 'audio/wav');
    const close = vi.fn();
    const playback = new PlaybackService({
      files,
      media,
      send: vi.fn(),
      network: {
        fetch: async () => ({
          status: 200,
          headers: { 'content-type': 'audio/wav' },
          body: Buffer.from('RIFF1234WAVEfmt data').toString('base64'),
          finalUrl: url,
        }),
      },
      output: { start: () => ({ close, seek: vi.fn(), activate: vi.fn() }), dispose: vi.fn() },
    });
    const revoked = vi.fn((owner: string, id: string) => playback.revokeGrant(owner, id));
    const off = media.subscribePlaybackRevocation(revoked);
    const ctx = {
      runtimeId: -8,
      workspaceId: 'test',
      pluginId,
      pluginRoot: 'unused',
      assertPermission: vi.fn(),
    };
    try {
      const { playerId } = await playback.handle(ctx, {
        action: 'createPlayer',
        options: { source: { kind: 'preview', grantId: grant.id } },
      });
      await playback.handle(ctx, { action: 'play', playerId });
      expect(() => media.revokePreview('plugin.two', grant.id)).toThrow(
        'PLUGIN_MEDIA_PREVIEW_DENIED'
      );
      expect(revoked).not.toHaveBeenCalled();
      expect(playback.hasActivePlayback(pluginId)).toBe(true);
      media.revokePreview(pluginId, grant.id);
      expect(close).toHaveBeenCalledOnce();
      expect(playback.hasActivePlayback(pluginId)).toBe(false);
      expect(() => media.getPlaybackPreview(pluginId, grant.id)).toThrow(
        'PLUGIN_MEDIA_PREVIEW_DENIED'
      );
      expect((await media.handlePreviewRequest(new Request(grant.url))).status).toBe(404);
      expect(() => media.revokePreview(pluginId, grant.id)).toThrow('PLUGIN_MEDIA_PREVIEW_DENIED');
      off();
      const second = await media.createPreview(pluginId, url);
      media.revokePreview(pluginId, second.id);
      expect(revoked.mock.calls).toEqual([[pluginId, grant.id]]);
    } finally {
      off();
      playback.dispose();
    }
  });
});
