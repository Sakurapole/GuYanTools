import { describe, it, expect, vi } from 'vitest';
import type {
  InstalledPluginRecord,
  PluginPermission,
  PluginCapabilityDeclaration,
} from '@/contracts/plugin_host';
import { MarketplaceResolver, validateMarketplaceCatalog } from './marketplace_resolver';
import { MarketplaceManagementService } from './marketplace_management';
import { generateSigningKeyPair, signPayload } from './plugin_signature';
import { compareReleases, recheckMarketplaceInstall } from './marketplace_releases';

vi.mock('../../core/database', () => ({ dbManager: {} }));
const input = { id: 'demo', url: 'https://catalog.invalid/catalog.json', ref: 'main' };
const latest = {
  id: 'demo.clock',
  name: 'Clock',
  version: '1.0.2',
  repository: 'https://repo.invalid/clock',
  ref: 'v1.0.2',
  refType: 'tag',
  resolvedCommit: 'a'.repeat(40),
  packageSha256: 'c'.repeat(64),
  hostVersionRange: '>=1.0.0',
  pluginApiVersion: '1.0.0',
  permissions: [] as PluginPermission[],
  capabilities: [] as PluginCapabilityDeclaration[],
  screenshots: ['https://img.invalid/screen.png'],
  changelog: 'Clock fixes',
  rating: { average: 4.5, count: 2 },
  publisher: 'Example',
};
const archive = { ...latest, version: '0.9.0', resolvedCommit: 'b'.repeat(40) };
const beta = { ...latest, version: '1.1.0-beta.1', resolvedCommit: 'd'.repeat(40) };
const body = {
  schemaVersion: '1.0',
  marketplaceId: input.id,
  name: 'Fixture',
  plugins: [{ ...latest, releases: [archive, beta] }],
};
function signed(value: unknown) {
  const { privateKey, publicKey } = generateSigningKeyPair();
  return {
    ...body,
    signature: {
      algorithm: 'ed25519',
      publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
      signedAt: new Date().toISOString(),
      signature: signPayload(privateKey, JSON.stringify(value)),
    },
  };
}
async function setup(catalog: unknown = body) {
  const fetchCatalog = vi.fn().mockResolvedValue(JSON.stringify(catalog));
  const resolver = new MarketplaceResolver(fetchCatalog);
  const record = await resolver.refresh(input);
  const network = { fetch: vi.fn() };
  const install = vi.fn();
  const enable = vi.fn();
  const rows = new Map<string, string>();
  const store = {
    read: async (id: string) => rows.get(id) ?? null,
    write: async (id: string, raw: string) => {
      rows.set(id, raw);
    },
  };
  const current = {
    manifest: { id: latest.id, version: '1.0.0', permissions: [], capabilities: [] },
    installSource: { type: 'marketplace', marketplaceId: input.id, url: latest.repository },
    approvedPermissions: [] as PluginPermission[],
    enabled: true,
  } as unknown as InstalledPluginRecord;
  const create = () =>
    new MarketplaceManagementService({
      resolver,
      refresh: (source) => resolver.refresh(source),
      network,
      install,
      enable,
      store,
      installed: () => [current],
    });
  const service = create();
  const selection = {
    marketplaceId: input.id,
    pluginId: latest.id,
    version: latest.version,
    resolvedCommit: latest.resolvedCommit,
    catalogSha256: record.catalogSha256,
  };
  return {
    current,
    service,
    resolver,
    record,
    network,
    install,
    enable,
    fetchCatalog,
    selection,
    create,
  };
}

describe('marketplace governance', () => {
  it.each([
    ['arm64', latest.version, true],
    ['x64', '1.0.0', false],
  ] as const)(
    'recommends only the compatible Windows %s release',
    async (arch, version, update) => {
      const { service } = await setup({
        ...body,
        plugins: [
          {
            ...latest,
            platforms: ['win32-arm64'],
            releases: [{ ...archive, version: '1.0.0', platforms: ['win32-x64'] }],
          },
        ],
      });
      vi.stubGlobal(
        'process',
        Object.create(process, { platform: { value: 'win32' }, arch: { value: arch } })
      );
      try {
        const [listing] = (await service.getMarketplaceOverview(input.id)).listings;
        expect(listing.recommended).toBe(version);
        expect(listing.updateAvailable).toBe(update);
        expect(listing.releases.filter((r) => r.compatibility === 'compatible')).toHaveLength(1);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it.each(['local', 'zip'] as const)(
    'requires a fresh explicit %s switch, never carrying over grants',
    async (type) => {
      const entry = {
        ...latest,
        repository: 'https://github.com/example/tools',
        runtime: 'worker',
        trustLevel: 'sandboxed',
        manifestSha256: 'f'.repeat(64),
        packageUrl: 'https://github.com/example/tools/releases/download/v1.0.2/demo.zip',
      };
      const { service, selection, current, install } = await setup({ ...body, plugins: [entry] });
      current.installSource = { type, value: 'C:/plugins/demo' };
      current.manifest.runtime = 'worker';
      current.manifest.trustLevel = 'sandboxed';
      current.updatedAt = '2026-01-01';
      current.approvedPermissions = ['storage.self'];
      const switchFrom = { type, version: current.manifest.version, updatedAt: current.updatedAt };
      const request = { ...selection, approvedPermissions: [] as PluginPermission[] };
      await expect(service.installMarketplaceRelease(request)).rejects.toThrow('SOURCE_CONFLICT');
      await expect(
        service.installMarketplaceRelease({
          ...request,
          switchFrom: { ...switchFrom, updatedAt: 'stale' },
        })
      ).rejects.toThrow('SOURCE_CONFLICT');
      expect((await service.getMarketplaceOverview(input.id)).listings[0].updateAvailable).toBe(
        false
      );
      await service.installMarketplaceRelease({ ...request, switchFrom });
      expect(install).toHaveBeenCalledWith(input.id, expect.objectContaining({ id: entry.id }), []);
      const recheck = install.mock.calls[0][1][recheckMarketplaceInstall];
      current.installSource = { type: 'builtin' };
      await expect(recheck([])).rejects.toThrow('INSTALLATION_CHANGED');
      await expect(service.installMarketplaceRelease({ ...request, switchFrom })).rejects.toThrow(
        'SOURCE_CONFLICT'
      );
    }
  );

  it('requires Release URLs to belong to the pinned repository, tag and both digests', () => {
    const entry = {
      ...latest,
      repository: 'https://github.com/example/tools',
      runtime: 'worker',
      trustLevel: 'sandboxed',
      manifestSha256: 'f'.repeat(64),
      packageUrl: 'https://github.com/example/tools/releases/download/v1.0.2/demo.zip',
    };
    for (const patch of [
      { ref: 'other' },
      { packageSha256: undefined as string | undefined },
      { manifestSha256: undefined as string | undefined },
      { packageUrl: entry.packageUrl + '?download' },
      { packageUrl: 'http://example.com/demo.zip' },
      { repository: 'https://github.com/example/another' },
      { platforms: ['win32'] },
      { resolvedCommit: 'f'.repeat(8) },
    ])
      expect(() =>
        validateMarketplaceCatalog({ ...body, plugins: [{ ...entry, ...patch }] })
      ).toThrow('INVALID');
  });
  it('orders prereleases, groups pinned releases and reports catalog provenance', async () => {
    const { service, network } = await setup();
    const view = await service.getMarketplaceOverview(input.id);
    expect(view.signature).toBe('unsigned');
    expect(view.listings).toHaveLength(1);
    expect(view.listings[0]).toMatchObject({
      recommended: '1.0.2',
      updateAvailable: true,
      rating: latest.rating,
      publisher: 'Example',
    });
    expect(view.listings[0].releases.map((release) => release.version)).toEqual([
      beta.version,
      latest.version,
      archive.version,
    ]);
    expect(compareReleases('2.0.0-beta.10', '2.0.0-beta.2')).toBeGreaterThan(0);
    expect(compareReleases('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
    expect(network.fetch).not.toHaveBeenCalled();
  });
  it('rejects altered signatures and does not hydrate a forged cache', async () => {
    const { resolver, record, service } = await setup(signed(body));
    expect((await service.getMarketplaceOverview(input.id)).signature).toBe('signed');
    const forged = { ...record, catalog: { ...record.catalog, name: 'Altered' } };
    expect(() => validateMarketplaceCatalog(forged.catalog)).toThrow('SIGNATURE');
    const restored = new MarketplaceResolver(vi.fn());
    restored.hydrate([forged]);
    expect(restored.list()).toEqual([]);
    restored.hydrate(resolver.list());
    expect(restored.list()[0].fromCache).toBe(true);
  });
  it('isolates source, ref and offline status on refresh failure', async () => {
    const { resolver, fetchCatalog, service } = await setup();
    fetchCatalog.mockRejectedValue(new Error('offline'));
    expect((await service.checkMarketplaceUpdates(input.id)).fromCache).toBe(true);
    await expect(
      resolver.refresh({ ...input, url: 'https://different.invalid/catalog' })
    ).rejects.toThrow('offline');
    await expect(resolver.refresh({ ...input, ref: 'other' })).rejects.toThrow('offline');
  });
  it('persists channel and exact lock through restart and guards legacy update and rollback', async () => {
    const { service, selection, create, install } = await setup();
    await service.setMarketplacePolicy({
      ...selection,
      policy: { strategy: 'manual', channel: 'beta' },
    });
    expect((await create().resolveRelease(input.id, latest.id))?.version).toBe(beta.version);
    await service.setMarketplacePolicy({
      ...selection,
      policy: {
        strategy: 'manual',
        channel: 'beta',
        locked: { version: latest.version, resolvedCommit: latest.resolvedCommit },
      },
    });
    await expect(service.assertRollbackAllowed(latest.id)).rejects.toThrow('LOCKED');
    await expect(
      service.installMarketplaceRelease({
        ...selection,
        version: beta.version,
        resolvedCommit: beta.resolvedCommit,
        approvedPermissions: [] as PluginPermission[],
      })
    ).rejects.toThrow('LOCKED');
    expect(install).not.toHaveBeenCalled();
    expect((await create().resolveRelease(input.id, latest.id))?.version).toBe(latest.version);
  });
  it('requires explicit downgrade consent and re-resolves the selected immutable release', async () => {
    const { service, selection, install } = await setup();
    const request = {
      ...selection,
      version: archive.version,
      resolvedCommit: archive.resolvedCommit,
      approvedPermissions: [] as PluginPermission[],
    };
    await expect(service.installMarketplaceRelease(request)).rejects.toThrow('DOWNGRADE');
    await expect(
      service.installMarketplaceRelease({ ...request, catalogSha256: 'old' })
    ).rejects.toThrow('STALE');
    await service.installMarketplaceRelease({ ...request, confirmDowngrade: true });
    expect(install).toHaveBeenCalledWith(
      input.id,
      expect.objectContaining({ version: archive.version, resolvedCommit: archive.resolvedCommit }),
      []
    );
  });
  it('rejects incompatible and cross-source replacement', async () => {
    const { service, selection } = await setup({
      ...body,
      plugins: [{ ...latest, hostVersionRange: '>=90.0.0' }],
    });
    await expect(
      service.installMarketplaceRelease({ ...selection, approvedPermissions: [] })
    ).rejects.toThrow('INCOMPATIBLE');
    const conflict = await setup();
    conflict.current.installSource.marketplaceId = 'unrelated';
    await expect(conflict.service.resolveRelease(input.id, latest.id)).rejects.toThrow(
      'SOURCE_CONFLICT'
    );
  });
  it('restricts automatic patch installation to explicit trust, safe permissions and an online check', async () => {
    const { selection, service, fetchCatalog, install, enable, current } = await setup(
      signed(body)
    );
    expect(await service.runStartupChecks()).toEqual([]);
    expect(fetchCatalog).toHaveBeenCalledTimes(1);
    await service.setMarketplacePolicy({
      ...selection,
      policy: { strategy: 'patch', channel: 'stable' },
    });
    await service.runStartupChecks();
    expect(install).not.toHaveBeenCalled();
    const { signerSha256 } = await service.getMarketplaceOverview(input.id);
    await service.configureMarketplaceSource({
      ...selection,
      options: { trustedKeySha256: signerSha256 },
    });
    current.manifest.permissions = ['storage.self'];
    await service.runStartupChecks();
    expect(install).not.toHaveBeenCalled();
    current.manifest.permissions = [];
    await service.runStartupChecks();
    expect(install).toHaveBeenCalledTimes(1);
    expect(enable).toHaveBeenCalledWith(latest.id);
    fetchCatalog.mockRejectedValueOnce(new Error('offline'));
    await service.runStartupChecks();
    expect(install).toHaveBeenCalledTimes(1);
    fetchCatalog.mockResolvedValueOnce(JSON.stringify(signed(body)));
    await service.runStartupChecks();
    expect(install).toHaveBeenCalledTimes(1);
    await expect(service.resolveRelease(input.id, latest.id)).rejects.toThrow('KEY_MISMATCH');
  });
  it('stores private reviews separately from catalog ratings and requires the configured destination', async () => {
    const { service, network, selection, create } = await setup();
    const review = { ...selection, kind: 'rating' as const, rating: 5, message: 'Fixture' };
    await service.submitMarketplaceFeedback(review);
    const listing = (await create().getMarketplaceOverview(input.id)).listings[0];
    expect(listing.receipts[0].rating).toBe(5);
    expect(listing.rating).toEqual(latest.rating);
    await expect(
      service.submitMarketplaceFeedback({ ...review, destination: 'https://example.invalid' })
    ).rejects.toThrow('DESTINATION');
    expect(network.fetch).not.toHaveBeenCalled();
  });
  it.each(['rating', 'feedback', 'error'] as const)(
    'sends only reviewed fields for %s and requires a receipt',
    async (kind) => {
      const { service, network, selection } = await setup();
      const destination = 'https://reviews.invalid/api';
      await service.configureMarketplaceSource({
        ...selection,
        options: { serviceUrl: destination },
      });
      const feedback = {
        ...selection,
        kind,
        rating: kind === 'rating' ? 4 : undefined,
        message: 'Synthetic note',
        destination,
        extra: 'excluded',
      };
      network.fetch.mockResolvedValueOnce({ status: 200, body: {} });
      await expect(service.submitMarketplaceFeedback(feedback)).rejects.toThrow('UNCONFIRMED');
      expect((await service.getMarketplaceOverview(input.id)).listings[0].receipts).toHaveLength(0);
      network.fetch.mockResolvedValueOnce({ status: 201, body: { id: 'fixture-1' } });
      expect((await service.submitMarketplaceFeedback(feedback)).receiptId).toBe('fixture-1');
      const request = network.fetch.mock.calls[1][0];
      expect(request.url).toBe(destination + '/' + kind);
      expect(request.followRedirects).toBe(false);
      expect(JSON.parse(request.body)).toEqual({
        marketplaceId: input.id,
        pluginId: latest.id,
        version: latest.version,
        kind,
        rating: feedback.rating,
        message: feedback.message,
      });
    }
  );
  it('loads bounded raster screenshots from the selected release only', async () => {
    const { network, service, selection } = await setup();
    await expect(service.getMarketplaceScreenshot({ ...selection, index: 1 })).rejects.toThrow(
      'SCREENSHOT'
    );
    expect(network.fetch).not.toHaveBeenCalled();
    network.fetch.mockResolvedValueOnce({
      status: 200,
      headers: { 'content-type': 'image/png' },
      body: 'iVBORw0KGgo=',
    });
    expect(await service.getMarketplaceScreenshot({ ...selection, index: 0 })).toContain(
      'data:image/png;base64'
    );
    expect(network.fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        url: latest.screenshots[0],
        followRedirects: false,
        maxBytes: 3145728,
      })
    );
    network.fetch.mockResolvedValueOnce({
      status: 200,
      headers: { 'content-type': 'image/svg+xml' },
      body: 'c3Zn',
    });
    await expect(service.getMarketplaceScreenshot({ ...selection, index: 0 })).rejects.toThrow(
      'SCREENSHOT'
    );
  });
});

it('does not substitute another commit for a retagged locked version', async () => {
  const { selection, service, fetchCatalog } = await setup();
  await service.setMarketplacePolicy({
    ...selection,
    policy: {
      channel: 'stable',
      strategy: 'startup',
      locked: { version: latest.version, resolvedCommit: latest.resolvedCommit },
    },
  });
  fetchCatalog.mockResolvedValueOnce(
    JSON.stringify({ ...body, plugins: [{ ...latest, resolvedCommit: 'e'.repeat(40) }] })
  );
  const view = await service.checkMarketplaceUpdates(input.id);
  expect(view.listings[0].recommended).toBeUndefined();
  await expect(service.resolveRelease(input.id, latest.id)).rejects.toThrow('VERSION_LOCKED');
});
it('keeps explicit feedback destinations and trust scoped to the configured URL and ref', async () => {
  const { selection, service, resolver } = await setup(signed(body));
  const { signerSha256 } = await service.getMarketplaceOverview(input.id);
  await service.configureMarketplaceSource({
    ...selection,
    options: { trustedKeySha256: signerSha256, serviceUrl: 'https://example.invalid/feedback' },
  });
  await resolver.refresh({ ...input, ref: 'another' });
  const view = await service.getMarketplaceOverview(input.id);
  expect(view.options).toEqual({});
  expect(view.signature).toBe('signed');
});
it('blocks an unexpected repository change even when the marketplace ID matches', async () => {
  const { current, service } = await setup();
  current.installSource.url = 'https://another.invalid/clock';
  expect((await service.getMarketplaceOverview(input.id)).listings[0].updateAvailable).toBe(false);
  await expect(service.resolveRelease(input.id, latest.id)).rejects.toThrow('SOURCE_CONFLICT');
});

it.each(['e'.repeat(64), undefined])(
  'keeps the original package digest when a locked release changes or drops its digest',
  async (digest) => {
    const { selection, service, fetchCatalog, create } = await setup();
    await service.setMarketplacePolicy({
      ...selection,
      policy: {
        channel: 'stable',
        strategy: 'manual',
        locked: { version: latest.version, resolvedCommit: latest.resolvedCommit },
      },
    });
    fetchCatalog.mockResolvedValueOnce(
      JSON.stringify({ ...body, plugins: [{ ...latest, packageSha256: digest }] })
    );
    const view = await service.checkMarketplaceUpdates(input.id);
    expect(view.listings[0].recommended).toBeUndefined();
    await expect(create().resolveRelease(input.id, latest.id)).rejects.toThrow('VERSION_LOCKED');
    await expect(
      service.installMarketplaceRelease({
        ...selection,
        catalogSha256: view.catalogSha256,
        approvedPermissions: [],
      })
    ).rejects.toThrow('VERSION_LOCKED');
  }
);
it('rechecks the active lock and permission grants before activation', async () => {
  const { service, selection, current } = await setup({
    ...body,
    plugins: [{ ...latest, permissions: ['storage.self'], releases: [archive] }],
  });
  current.approvedPermissions = ['storage.self'];
  const candidate = await service.resolveRelease(input.id, latest.id);
  const verify = candidate![recheckMarketplaceInstall];
  await verify(['storage.self']);
  current.approvedPermissions = [];
  await expect(verify(['storage.self'])).rejects.toThrow('PERMISSIONS_INVALID');
  await service.setMarketplacePolicy({
    ...selection,
    policy: {
      channel: 'stable',
      strategy: 'manual',
      locked: { version: archive.version, resolvedCommit: archive.resolvedCommit },
    },
  });
  await expect(verify([])).rejects.toThrow('VERSION_LOCKED');
});
it('cancels an automatic patch if trust is withdrawn while downloading', async () => {
  const { service, selection, install, enable } = await setup(signed(body));
  const { signerSha256 } = await service.getMarketplaceOverview(input.id);
  await service.configureMarketplaceSource({
    ...selection,
    options: { trustedKeySha256: signerSha256 },
  });
  await service.setMarketplacePolicy({
    ...selection,
    policy: { channel: 'stable', strategy: 'patch' },
  });
  install.mockImplementationOnce(
    async (
      _id: string,
      release: { [recheckMarketplaceInstall]: (grants: PluginPermission[]) => Promise<void> },
      grants: PluginPermission[]
    ) => {
      await service.configureMarketplaceSource({ ...selection, options: {} });
      await release[recheckMarketplaceInstall](grants);
    }
  );
  const [result] = await service.runStartupChecks();
  expect(result.failed).toEqual([latest.id]);
  expect(enable).not.toHaveBeenCalled();
});
