import { describe, expect, it, vi } from 'vitest';
import { NetworkService } from './network_service';

describe('NetworkService managed loopback', () => {
  it('allows only a registered plugin origin and keeps other loopback requests denied', async () => {
    const fetcher = vi.fn(async () => new Response('ok'));
    const resolve = vi.fn(async () => [{ address: '127.0.0.1', family: 4 as const }]);
    const service = new NetworkService(undefined, fetcher, undefined, resolve, {
      isLoopbackServiceAllowed: (pluginId, origin) =>
        pluginId === 'netease' && origin === 'http://127.0.0.1:31234',
    });
    await expect(service.fetch({ url: 'http://127.0.0.1:31234/health' }, 'netease')).resolves.toMatchObject({ body: 'ok' });
    await expect(service.fetch({ url: 'http://127.0.0.1:31235/health' }, 'netease')).rejects.toThrow('NETWORK_PRIVATE_DENIED');
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
