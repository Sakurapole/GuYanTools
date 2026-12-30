import { describe, expect, it, vi } from 'vitest';
import { NetworkService } from './network_service';
import { PluginQuotaService } from '../quota';

describe('NetworkService SSRF and quotas', () => {
  it('restricts synthetic TUN DNS to fixed, credential-free TLS reads from the native catalog', async () => {
    const fetcher = vi.fn(async () => new Response('ok'));
    const resolve = vi.fn(async () => [{ address: '198.18.0.3', family: 4 as const }]);
    const service = new NetworkService(undefined, fetcher, undefined, resolve, {
      hasUnrestrictedNetworkAccess: (pluginId) => pluginId === 'builtin',
    });
    const endpoint = 'https://example.com/public';
    const url = endpoint + '?q=track';
    await expect(service.fetch({ url }, 'regular')).rejects.toThrow('NETWORK_PRIVATE_DENIED');
    for (const request of [
      { url: 'https://other.example/public' },
      { url: 'https://example.com:8443/public' },
      { url: endpoint + '/subpath' },
      { url, followRedirects: true },
      { url, body: 'x' },
      { url, headers: { Host: 'other.example' } },
      { url, headers: { Authorization: 'secret' } },
    ]) {
      await expect(service.fetch(request, 'builtin', [endpoint])).rejects.toThrow(
        'ENDPOINT_DENIED'
      );
    }
    resolve.mockResolvedValueOnce([
      { address: '10.1.1.1', family: 4 },
      { address: '198.18.1.1', family: 4 },
    ]);
    await expect(service.fetch({ url }, 'builtin', [endpoint])).rejects.toThrow(
      'NETWORK_PRIVATE_DENIED'
    );
    expect(fetcher).not.toHaveBeenCalled();
    await expect(service.fetch({ url }, 'builtin', [endpoint])).resolves.toMatchObject({
      body: 'ok',
    });
    expect(fetcher).toHaveBeenCalledWith(new URL(url), expect.anything(), {
      address: '198.18.0.3',
      family: 4,
    });
  });

  it('allows synthetic TUN DNS for public plugin requests when the host opts in', async () => {
    const fetcher = vi.fn(async () => new Response('ok'));
    const resolve = vi.fn(async () => [{ address: '198.18.0.3', family: 4 as const }]);
    const service = new NetworkService(undefined, fetcher, undefined, resolve, {
      allowSyntheticTun: true,
      networkWhitelist: () => ['*.v2ex.com'],
    });

    await expect(
      service.fetch({ url: 'https://www.v2ex.com/api/topics/hot.json' }, 'regular')
    ).resolves.toMatchObject({ status: 200, body: 'ok' });
    expect(fetcher).toHaveBeenCalledWith(
      new URL('https://www.v2ex.com/api/topics/hot.json'),
      expect.anything(),
      { address: '198.18.0.3', family: 4 }
    );
  });

  it('allows synthetic TUN DNS for an approved host principal while keeping private and literal hosts blocked', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/redirect')
        ? new Response(null, {
            status: 302,
            headers: { location: 'http://cdn.music.126.net/song.mp3' },
          })
        : new Response('ok')
    );
    const resolve = vi.fn(async (hostname: string) => {
      if (hostname === 'mixed.example')
        return [
          { address: '198.18.0.3', family: 4 as const },
          { address: '10.0.0.2', family: 4 as const },
        ];
      if (hostname === 'private.example') return [{ address: '192.168.1.9', family: 4 as const }];
      return [{ address: '198.18.4.30', family: 4 as const }];
    });
    const service = new NetworkService(undefined, fetcher, undefined, resolve, {
      allowSyntheticTun: true,
      isSyntheticTunAllowed: (pluginId) => pluginId === 'guyantools.music-host',
    });

    await expect(
      service.fetch(
        { url: 'http://m702.music.126.net/redirect', followRedirects: true },
        'guyantools.music-host'
      )
    ).resolves.toMatchObject({
      status: 200,
      body: 'ok',
      finalUrl: 'http://cdn.music.126.net/song.mp3',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);

    await expect(
      service.fetch({ url: 'http://m702.music.126.net/song.mp3' }, 'other-plugin')
    ).rejects.toThrow('NETWORK_PRIVATE_DENIED');
    for (const blockedUrl of [
      'http://198.18.4.30/song.mp3',
      'http://127.0.0.1/song.mp3',
      'http://localhost/song.mp3',
      'http://mixed.example/song.mp3',
      'http://private.example/song.mp3',
    ]) {
      await expect(service.fetch({ url: blockedUrl }, 'guyantools.music-host')).rejects.toThrow(
        'NETWORK_PRIVATE_DENIED'
      );
    }
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('allows an explicitly whitelisted IP or CIDR range', async () => {
    const fetcher = vi.fn(async () => new Response('ok'));
    const resolve = vi.fn(async () => [{ address: '192.168.1.5', family: 4 as const }]);
    const service = new NetworkService(undefined, fetcher, undefined, resolve, {
      networkIpWhitelist: () => ['192.168.1.0/24'],
    });

    await expect(
      service.fetch({ url: 'http://192.168.1.5/api' }, 'regular')
    ).resolves.toMatchObject({
      status: 200,
      body: 'ok',
    });
  });

  it('allows an approved plugin to reach synthetic DNS and redirect to loopback with empty lists', async () => {
    const resolve = vi.fn(async () => [
      { address: '198.18.0.3', family: 4 as const },
      { address: '198.18.0.4', family: 4 as const },
    ]);
    const fetcher = vi
      .fn(async () => new Response('ok'))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:8080/file' },
        })
      );
    const service = new NetworkService(undefined, fetcher, undefined, resolve, {
      allowSyntheticTun: true,
      hasUnrestrictedNetworkAccess: (pluginId) => pluginId === 'downloader',
    });
    const request = { url: 'https://downloads.example/file', followRedirects: true };

    await expect(service.fetch(request, 'other-plugin')).rejects.toThrow('NETWORK_PRIVATE_DENIED');
    await expect(service.fetch(request)).rejects.toThrow('NETWORK_PRIVATE_DENIED');
    expect(fetcher).not.toHaveBeenCalled();
    await expect(service.fetch(request, 'downloader')).resolves.toMatchObject({
      body: 'ok',
      finalUrl: 'http://127.0.0.1:8080/file',
    });
    expect(fetcher).toHaveBeenNthCalledWith(1, new URL(request.url), expect.anything(), {
      address: '198.18.0.3',
      family: 4,
      fallbackAddresses: [{ address: '198.18.0.4', family: 4 }],
    });
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      new URL('http://127.0.0.1:8080/file'),
      expect.anything(),
      { address: '127.0.0.1', family: 4 }
    );
  });

  it('rechecks the plugin grant after DNS resolves', async () => {
    let granted = true;
    const fetcher = vi.fn(async () => new Response('ok'));
    const resolve = vi.fn(async () => {
      granted = false;
      return [{ address: '192.168.1.5', family: 4 as const }];
    });
    const service = new NetworkService(undefined, fetcher, undefined, resolve, {
      hasUnrestrictedNetworkAccess: () => granted,
    });
    await expect(service.fetch({ url: 'http://storage.local/file' }, 'downloader')).rejects.toThrow(
      'NETWORK_PRIVATE_DENIED'
    );
    expect(resolve).toHaveBeenCalledWith('storage.local');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('pins synthetic TUN addresses for native callers under the existing host rules', async () => {
    const resolve = vi.fn(async () => [{ address: '198.18.0.3', family: 4 as const }]);
    let domainRules = ['*.example.com'];
    let ipRules: string[] = [];
    const service = new NetworkService(undefined, undefined, undefined, resolve, {
      allowSyntheticTun: true,
      networkWhitelist: () => domainRules,
      networkIpWhitelist: () => ipRules,
    });

    await expect(service.resolveSyntheticTunHostname('releases.example.com')).resolves.toBe(
      '198.18.0.3'
    );
    await expect(service.resolveSyntheticTunHostname('unlisted.example.org')).resolves.toBeNull();
    domainRules = [];
    ipRules = ['198.18.0.0/15'];
    await expect(service.resolveSyntheticTunHostname('releases.example.com')).resolves.toBe(
      '198.18.0.3'
    );
    resolve.mockResolvedValueOnce([
      { address: '198.18.0.3', family: 4 },
      { address: '192.168.0.3', family: 4 },
    ]);
    await expect(service.resolveSyntheticTunHostname('releases.example.com')).resolves.toBeNull();
    resolve.mockClear();
    for (const host of ['198.18.0.3', 'localhost', 'device.local.', 'https://example.com/file'])
      await expect(service.resolveSyntheticTunHostname(host)).resolves.toBeNull();
    expect(resolve).not.toHaveBeenCalled();
  });

  it('rejects non-web protocols and sensitive headers', async () => {
    const service = new NetworkService(undefined, undefined, undefined, undefined, {
      hasUnrestrictedNetworkAccess: () => true,
    });
    for (const url of ['file:///secret', 'http://user:pass@localhost/']) {
      await expect(service.fetch({ url }, 'downloader')).rejects.toThrow(
        'PLUGIN_NETWORK_PROTOCOL_DENIED'
      );
    }
    await expect(service.fetch({ url: 'data:text/plain,secret' })).rejects.toThrow(
      'PLUGIN_NETWORK_PROTOCOL_DENIED'
    );
    await expect(service.fetch({ url: 'javascript:alert(1)' })).rejects.toThrow(
      'PLUGIN_NETWORK_PROTOCOL_DENIED'
    );
    await expect(
      service.fetch({ url: 'https://example.com', headers: { Cookie: 'secret' } }, 'downloader')
    ).rejects.toThrow('PLUGIN_NETWORK_HEADER_DENIED');
  });

  it('rejects private and loopback hosts', async () => {
    const service = new NetworkService();
    for (const url of [
      'http://127.0.0.1/admin',
      'http://localhost:8080',
      'http://10.0.0.5/api',
      'http://192.168.1.1',
      'http://172.16.0.1',
      'http://169.254.169.254/latest/meta-data',
      'http://[::1]/',
      'http://[fe90::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://224.0.0.1/',
      'http://255.255.255.255/',
    ]) {
      await expect(service.fetch({ url })).rejects.toThrow('PLUGIN_NETWORK_PRIVATE_DENIED');
    }
  });

  it('allows public hosts', async () => {
    const fetcher = vi.fn(async () => new Response('ok'));
    const service = new NetworkService(async () => null, fetcher);
    await expect(service.fetch({ url: 'https://example.com/path' })).resolves.toMatchObject({
      status: 200,
    });
  });

  it('injects a plugin secret only for an explicitly allowed HTTPS origin', async () => {
    const readSecret = vi.fn(async () => 'SESSDATA=member-cookie');
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}')
    );
    const service = new NetworkService(readSecret, fetcher);

    await service.fetch(
      {
        url: 'https://api.bilibili.com/x/player/playurl',
        credential: {
          secretKey: 'bilibili.session',
          allowedOrigins: ['https://api.bilibili.com'],
        },
      },
      'plugin.one'
    );

    expect(readSecret).toHaveBeenCalledWith('plugin.one', 'bilibili.session');
    await expect(
      service.fetch(
        {
          url: 'https://example.com',
          credential: {
            secretKey: 'bilibili.session',
            allowedOrigins: ['https://api.bilibili.com'],
          },
        },
        'plugin.one'
      )
    ).rejects.toThrow('PLUGIN_NETWORK_CREDENTIAL_ORIGIN_DENIED');
  });

  it('injects a plugin secret for a managed loopback service origin only when explicitly allowed', async () => {
    const readSecret = vi.fn(async () => 'MUSIC_U=session');
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}')
    );
    const service = new NetworkService(readSecret, fetcher, undefined, undefined, {
      isLoopbackServiceAllowed: (pluginId, origin) =>
        pluginId === 'guyantools.music-source-netease' && origin === 'http://127.0.0.1:27163',
    });

    await service.fetch(
      {
        url: 'http://127.0.0.1:27163/login/status',
        credential: {
          secretKey: 'netease.cookie',
          allowedOrigins: ['http://127.0.0.1:27163'],
          headerName: 'Cookie',
        },
      },
      'guyantools.music-source-netease'
    );
    expect(readSecret).toHaveBeenCalledWith('guyantools.music-source-netease', 'netease.cookie');
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('cookie')).toBe('MUSIC_U=session');

    await expect(
      service.fetch(
        {
          url: 'http://127.0.0.1:28888/login/status',
          credential: {
            secretKey: 'netease.cookie',
            allowedOrigins: ['http://127.0.0.1:28888'],
            headerName: 'Cookie',
          },
        },
        'guyantools.music-source-netease'
      )
    ).rejects.toThrow('PLUGIN_NETWORK_PRIVATE_DENIED');
  });

  it('enforces response size limits and hard cap', async () => {
    const fetcher = vi.fn(async () => new Response('0123456789'));
    const service = new NetworkService(async () => null, fetcher);
    await expect(service.fetch({ url: 'https://example.com', maxBytes: 2 })).rejects.toThrow(
      'PLUGIN_NETWORK_RESPONSE_TOO_LARGE'
    );
  });

  it('enforces per-plugin concurrency quota', async () => {
    let resolveFetch: ((value: Response) => void) | null = null;
    const fetcher = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    const quota = new PluginQuotaService({ networkConcurrency: 1, networkRequestsPerMinute: 100 });
    const service = new NetworkService(async () => null, fetcher, quota);

    const first = service.fetch({ url: 'https://example.com/1' }, 'plugin.quota');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(service.fetch({ url: 'https://example.com/2' }, 'plugin.quota')).rejects.toThrow(
      'PLUGIN_NETWORK_QUOTA'
    );
    resolveFetch?.(new Response('ok'));
    await first;
  });

  it('rejects a redirect to a private address before sending the next request', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/admin' },
        })
    );
    const service = new NetworkService(async () => null, fetcher);

    await expect(
      service.fetch({ url: 'https://example.com/start', followRedirects: true })
    ).rejects.toThrow('PLUGIN_NETWORK_PRIVATE_DENIED');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rejects a redirect that would forward a credential to another origin', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://other.example/path' },
        })
    );
    const service = new NetworkService(async () => 'token', fetcher);

    await expect(
      service.fetch(
        {
          url: 'https://example.com/start',
          followRedirects: true,
          credential: { secretKey: 'session', allowedOrigins: ['https://example.com'] },
        },
        'plugin.one'
      )
    ).rejects.toThrow('PLUGIN_NETWORK_CREDENTIAL_ORIGIN_DENIED');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not forward an authorization header across origins', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      fetcher.mock.calls.length === 1
        ? new Response(null, { status: 302, headers: { location: 'https://other.example/path' } })
        : new Response('ok')
    );
    const service = new NetworkService(async () => null, fetcher);

    await service.fetch({
      url: 'https://example.com/start',
      followRedirects: true,
      headers: { Authorization: 'Bearer secret' },
    });

    expect((fetcher.mock.calls[0]?.[1] as RequestInit).headers).toBeInstanceOf(Headers);
    expect(
      new Headers((fetcher.mock.calls[1]?.[1] as RequestInit).headers).has('authorization')
    ).toBe(false);
  });

  it('rejects a DNS answer containing a private address', async () => {
    const fetcher = vi.fn(async () => new Response('ok'));
    const resolveHost = vi.fn(async () => [{ address: '10.0.0.1', family: 4 as const }]);
    const service = new NetworkService(async () => null, fetcher, undefined, resolveHost);

    await expect(service.fetch({ url: 'https://rebind.example/' })).rejects.toThrow(
      'PLUGIN_NETWORK_PRIVATE_DENIED'
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('pins the validated DNS address for the transport request', async () => {
    const fetcher = vi.fn(
      async (
        _input: RequestInfo | URL,
        _init?: RequestInit,
        _pinned?: { address: string; family: 4 | 6 }
      ) => new Response('ok')
    );
    const resolveHost = vi.fn(async () => [{ address: '93.184.215.14', family: 4 as const }]);
    const service = new NetworkService(async () => null, fetcher, undefined, resolveHost);

    await service.fetch({ url: 'https://rebind.example/' });
    expect(resolveHost).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[2]).toEqual({ address: '93.184.215.14', family: 4 });
  });

  it('cancels an oversized response while reading its stream', async () => {
    const cancel = vi.fn();
    const response = new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]));
          controller.enqueue(new Uint8Array([4, 5, 6]));
        },
        cancel,
      })
    );
    const service = new NetworkService(
      async () => null,
      async () => response
    );

    await expect(service.fetch({ url: 'https://example.com/', maxBytes: 4 })).rejects.toThrow(
      'PLUGIN_NETWORK_RESPONSE_TOO_LARGE'
    );
    expect(cancel).toHaveBeenCalled();
  });
});
