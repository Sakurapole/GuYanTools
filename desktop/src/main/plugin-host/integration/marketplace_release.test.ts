import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { dbManager } from '@/core/database';
import { PluginRegistry } from '../plugin_registry';
import { PluginPaths } from '../plugin_paths';
import { PluginLifecycleManager } from '../lifecycle_manager';
import { PluginManifestResolver } from '../manifest_resolver';
import { PluginPermissionManager } from '../permission_manager';
import { MarketplaceResolver } from '../marketplace_resolver';
import { MarketplaceManagementService } from '../marketplace_management';
import { confirmWorker } from '../execution/worker_consent';
import { prepareWorker } from '../execution/admission';

vi.mock('electron', () => ({ app: { isPackaged: true } }));

// The release verifier opts in explicitly. Ordinary tests never use the public network.
const file = process.env.GT_MARKETPLACE_CATALOG;
const live = process.env.GT_MARKETPLACE_LIVE === '1';
const folder = process.env.GT_MARKETPLACE_FILES;
const source = {
  id: 'sakurapole',
  ref: 'main',
  url: 'https://raw.githubusercontent.com/Sakurapole/guyantools-plugin-marketplace/main/catalog.json',
};

it.runIf(file || live)(
  'installs every selected signed marketplace package through the host',
  async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'gt-market-smoke-'));
    try {
      await dbManager.initializeInMemory();
      const paths = new PluginPaths(temp);
      const registry = new PluginRegistry(path.join(temp, 'unused.json'));
      await registry.initialize();
      const lifecycle = new PluginLifecycleManager(
        registry,
        new PluginManifestResolver(),
        new PluginPermissionManager(),
        {} as ConstructorParameters<typeof PluginLifecycleManager>[3],
        paths.root,
        paths,
        undefined,
        () => 'enforce',
        undefined,
        undefined,
        (manifest, origin, worker) =>
          confirmWorker(manifest, origin, worker, async () => 'restricted')
      );
      const resolver = new MarketplaceResolver(file ? () => readFile(file, 'utf8') : undefined);
      if (folder) {
        vi.stubGlobal('fetch', async (url: string) => {
          const filename = path.posix.basename(new URL(url).pathname);
          if (!/^[\w.-]+\.zip$/.test(filename)) throw new Error('Bad package reference');
          return new Response(new Uint8Array(await readFile(path.join(folder, filename))));
        });
      }
      const market = new MarketplaceManagementService({
        resolver,
        installed: () => registry.list(),
        network: { fetch: vi.fn() },
        refresh: (input) => resolver.refresh(input),
        install: (marketplaceId, entry, approvedPermissions) =>
          lifecycle.installFromGit({
            marketplaceId,
            expected: entry,
            url: entry.repository,
            ref: entry.ref,
            refType: entry.refType,
            approvedPermissions,
          }),
      });
      const record = await resolver.refresh(source);
      // The verification process never runs a plugin. Load the actual host database
      // first, then expose the target CPU only to this isolated installer test.
      const arch = process.env.GT_MARKETPLACE_ARCH;
      if (arch) {
        expect(process.platform).toBe('win32');
        expect(['x64', 'arm64']).toContain(arch);
        vi.stubGlobal('process', Object.create(process, { arch: { value: arch } }));
      }
      const overview = await market.getMarketplaceOverview(source.id);
      expect(overview.fromCache).toBe(false);
      expect(overview.signature).toBe('signed');
      if (process.env.GT_MARKETPLACE_SIGNER)
        expect(overview.signerSha256).toBe(process.env.GT_MARKETPLACE_SIGNER);
      const tag = process.env.GT_MARKETPLACE_TAG;
      const ids = process.env.GT_MARKETPLACE_IDS?.split(',');
      const selected = overview.listings.flatMap(({ releases, recommended }) =>
        releases
          .filter(
            (entry) =>
              entry.packageUrl &&
              (tag ? entry.ref === tag : entry.version === recommended) &&
              (!ids || ids.includes(entry.id))
          )
          .slice(0, 1)
      );
      expect(selected.length).toBeGreaterThan(0);
      if (process.env.GT_MARKETPLACE_COUNT)
        expect(selected).toHaveLength(Number(process.env.GT_MARKETPLACE_COUNT));
      for (const release of selected) {
        try {
          expect(release.compatibility).toBe('compatible');
          await market.installMarketplaceRelease({
            marketplaceId: source.id,
            catalogSha256: record.catalogSha256,
            pluginId: release.id,
            version: release.version,
            resolvedCommit: release.resolvedCommit,
            approvedPermissions: [],
          });
          const installed = registry.get(release.id)!;
          expect(installed).toMatchObject({
            enabled: false,
            approvedPermissions: [],
            signatureVerified: true,
            packageSha256: release.packageSha256,
            installSource: {
              type: 'marketplace',
              marketplaceId: source.id,
              resolvedCommit: release.resolvedCommit,
            },
            manifest: {
              version: release.version,
              permissions: release.permissions,
              capabilities: release.capabilities,
            },
          });
          console.log('Installed', release.id, release.version, installed.packageSha256);
        } catch (error) {
          throw new Error(release.id + ': ' + String(error), { cause: error });
        }
      }
      await registry.initialize();
      for (const release of selected) {
        const installed = registry.get(release.id)!;
        expect(installed.packageSha256).toBe(release.packageSha256);
        expect(installed.signatureVerified).toBe(true);
        if (release.runtime === 'worker') {
          const prepared = await prepareWorker(installed, 'marketplace-smoke', 1);
          expect(prepared.domain).toMatch(/^L2:quickjs:/);
        } else expect(installed.resolvedEntryPaths.native?.[process.platform]).toBeTruthy();
      }
      console.log(
        'MARKETPLACE_VERIFIED',
        selected.length,
        'packages, signer',
        overview.signerSha256
      );
    } finally {
      vi.unstubAllGlobals();
      await rm(temp, { recursive: true, force: true });
    }
  },
  900_000
);
