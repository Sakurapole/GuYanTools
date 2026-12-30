import { describe, expect, it, vi } from 'vitest';
import { MarketplaceResolver, validateMarketplaceCatalog } from './marketplace_resolver';
import type { PluginCapabilityDeclaration, PluginPermission } from '@/contracts/plugin_host';

const catalog = {
  schemaVersion: '1.0',
  marketplaceId: 'official',
  name: 'Official',
  plugins: [
    {
      id: 'guyantools.example',
      name: 'Example',
      version: '1.0.0',
      repository: 'https://github.com/Sakurapole/example.git',
      ref: 'v1.0.0',
      refType: 'tag',
      resolvedCommit: '0123456789abcdef0123456789abcdef01234567',
      permissions: [] as PluginPermission[],
      capabilities: [] as PluginCapabilityDeclaration[],
    },
  ],
};

describe('marketplace resolver', () => {
  it('loads pinned GitHub catalogs and retains the previous cache on an oversized response', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(catalog)))
      .mockResolvedValueOnce(new Response(new Uint8Array(8 * 1024 * 1024 + 1)));
    vi.stubGlobal('fetch', fetcher);
    try {
      const resolver = new MarketplaceResolver();
      const input = { id: 'official', url: 'https://github.com/example/market.git', ref: 'main' };
      const first = await resolver.refresh(input);
      expect(fetcher).toHaveBeenCalledWith(
        'https://raw.githubusercontent.com/example/market/main/catalog.json',
        expect.objectContaining({ credentials: 'omit', signal: expect.any(AbortSignal) })
      );
      expect(await resolver.refresh(input)).toEqual({ ...first, fromCache: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('requires a matching runtime, permission and safe platform metadata for native tools', () => {
    const test = (patch: Record<string, unknown>) => () =>
      validateMarketplaceCatalog({
        ...catalog,
        plugins: [
          {
            ...catalog.plugins[0],
            runtime: 'native-ui',
            trustLevel: 'trusted',
            permissions: ['ui.native-window'],
            nativeUi: {
              backend: 'slint',
              tokensVersion: '1.0.0',
              protocolVersion: 1,
              entry: { win32: 'bin/app.exe' },
              windows: [{ id: 'main', role: 'tool-window' }],
            },
            ...patch,
          },
        ],
      });
    expect(test({})).not.toThrow();
    for (const invalid of [
      { runtime: 'worker' },
      { trustLevel: 'sandboxed' },
      { nativeUi: {} },
      { permissions: [] as PluginPermission[] },
    ])
      expect(test(invalid)).toThrow('PLUGIN_MARKETPLACE_INVALID');
  });
  it('validates pinned HTTPS plugin sources', () => {
    expect(() =>
      validateMarketplaceCatalog({
        ...catalog,
        plugins: [{ ...catalog.plugins[0], repository: 'ssh://git@example.com/x' }],
      })
    ).toThrow('PLUGIN_MARKETPLACE_INVALID');
    expect(() => validateMarketplaceCatalog(catalog)).not.toThrow();
    expect(() =>
      validateMarketplaceCatalog({
        ...catalog,
        plugins: [{ ...catalog.plugins[0], permissions: undefined }],
      })
    ).toThrow('PLUGIN_MARKETPLACE_INVALID');
  });

  it('falls back to the last valid cache after a refresh failure', async () => {
    let fail = false;
    const resolver = new MarketplaceResolver(async () => {
      if (fail) throw new Error('offline');
      return JSON.stringify(catalog);
    });
    const first = await resolver.refresh({
      id: 'official',
      url: 'https://example.com/catalog.json',
      ref: 'main',
    });
    fail = true;
    const cached = await resolver.refresh({
      id: 'official',
      url: 'https://example.com/catalog.json',
      ref: 'main',
    });
    expect(first.fromCache).toBe(false);
    expect(cached.fromCache).toBe(true);
    expect(resolver.search('example')).toHaveLength(1);
  });
});
