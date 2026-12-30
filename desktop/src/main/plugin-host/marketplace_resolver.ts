import { validateNativeUi } from '@guyantools/plugin-sdk';
import {
  catalogEntries,
  catalogSigner,
  httpsAddress,
  validateRelease,
} from './marketplace_releases';
import crypto from 'node:crypto';
import type {
  MarketplaceCacheRecord,
  MarketplaceCatalog,
  MarketplacePluginSummary,
} from '@/contracts/plugin_host';

export type MarketplaceFetcher = (url: string, ref: string) => Promise<string>;

const defaultMarketplaceFetcher: MarketplaceFetcher = async (url, ref) => {
  const source = httpsAddress(url);
  const github =
    source.hostname === 'github.com' && source.pathname.match(/^\/([^/]+)\/([^/]+)(?:\/|$)/);
  const target = github
    ? `https://raw.githubusercontent.com/${github[1]}/${github[2].replace(/\.git$/, '')}/${encodeURIComponent(ref)}/catalog.json`
    : url;
  const response = await fetch(target, {
    signal: AbortSignal.timeout(30_000),
    credentials: 'omit',
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`PLUGIN_MARKETPLACE_FETCH_FAILED: ${response.status}`);
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > 8 * 1024 * 1024) fail('catalog exceeds 8 MiB');
      parts.push(part.value);
    }
  } finally {
    await reader.cancel().catch((): void => undefined);
  }
  return Buffer.concat(parts).toString('utf8');
};

function sha256(value: string) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function fail(message: string): never {
  throw new Error(`PLUGIN_MARKETPLACE_INVALID: ${message}`);
}

export function validateMarketplaceCatalog(value: unknown): asserts value is MarketplaceCatalog {
  if (!value || typeof value !== 'object') fail('catalog must be an object');
  const catalog = value as Partial<MarketplaceCatalog>;
  if (
    catalog.schemaVersion !== '1.0' ||
    typeof catalog.marketplaceId !== 'string' ||
    !/^[a-z0-9][a-z0-9.-]*$/.test(catalog.marketplaceId)
  ) {
    fail('schemaVersion and marketplaceId are required');
  }
  if (typeof catalog.name !== 'string' || !Array.isArray(catalog.plugins))
    fail('name and plugins are required');
  catalogSigner(catalog as MarketplaceCatalog);
  const seen = new Set<string>();
  for (const plugin of catalogEntries(catalog as MarketplaceCatalog)) {
    if (!plugin || typeof plugin !== 'object') fail('plugin entry must be an object');
    const entry = plugin as Partial<MarketplacePluginSummary>;
    if (
      typeof entry.id !== 'string' ||
      !/^[a-z0-9][a-z0-9.-]*$/.test(entry.id) ||
      typeof entry.name !== 'string' ||
      typeof entry.version !== 'string'
    ) {
      fail('plugin id, name, and version are required');
    }
    const identity = JSON.stringify([entry.id, entry.version]);
    if (seen.has(identity)) fail('duplicate plugin version');
    seen.add(identity);
    if (typeof entry.repository !== 'string') fail(`plugin ${entry.id} repository is required`);
    let repository: URL;
    try {
      repository = new URL(entry.repository);
    } catch {
      fail(`plugin ${entry.id} repository is invalid`);
    }
    if (repository.protocol !== 'https:' || repository.username || repository.password)
      fail(`plugin ${entry.id} repository must be HTTPS`);
    if (
      typeof entry.ref !== 'string' ||
      !['branch', 'tag', 'commit'].includes(entry.refType ?? '') ||
      !/^[0-9a-f]{7,64}$/i.test(entry.resolvedCommit ?? '')
    ) {
      fail(`plugin ${entry.id} must pin ref and resolvedCommit`);
    }
    if (!Array.isArray(entry.permissions) || !Array.isArray(entry.capabilities)) {
      fail(`plugin ${entry.id} must declare permission and capability summaries`);
    }
    const native = entry.runtime === 'native-ui';
    if (native) {
      if (entry.trustLevel !== 'trusted' || !entry.permissions.includes('ui.native-window'))
        fail(`plugin ${entry.id} native metadata is incomplete`);
      try {
        validateNativeUi(entry.nativeUi);
      } catch {
        fail(`plugin ${entry.id} nativeUi is invalid`);
      }
    } else if (
      entry.nativeUi !== undefined ||
      entry.trustLevel === 'trusted' ||
      entry.permissions.includes('ui.native-window')
    ) {
      fail(`plugin ${entry.id} requires native runtime metadata`);
    }
    validateRelease(plugin);
  }
}

export class MarketplaceResolver {
  private readonly cache = new Map<string, MarketplaceCacheRecord>();

  constructor(private readonly fetchCatalog: MarketplaceFetcher = defaultMarketplaceFetcher) {}

  async refresh(input: { id: string; url: string; ref: string }): Promise<MarketplaceCacheRecord> {
    let parsed: URL;
    try {
      parsed = new URL(input.url);
    } catch {
      throw new Error('PLUGIN_MARKETPLACE_URL_INVALID: URL is invalid');
    }
    if (parsed.username || parsed.password || parsed.hash || parsed.protocol !== 'https:')
      throw new Error('PLUGIN_MARKETPLACE_URL_INVALID: URL must use HTTPS');
    try {
      const raw = await this.fetchCatalog(input.url, input.ref);
      const catalog = JSON.parse(raw) as unknown;
      validateMarketplaceCatalog(catalog);
      if (catalog.marketplaceId !== input.id) fail('marketplace id does not match source');
      const record: MarketplaceCacheRecord = {
        marketplaceId: input.id,
        url: input.url,
        ref: input.ref,
        catalog,
        catalogSha256: sha256(raw),
        refreshedAt: new Date().toISOString(),
        fromCache: false,
      };
      this.cache.set(input.id, record);
      return record;
    } catch (error) {
      const cached = this.cache.get(input.id);
      if (!cached || cached.url !== input.url || cached.ref !== input.ref) throw error;
      const fallback = { ...cached, fromCache: true };
      this.cache.set(input.id, fallback);
      return fallback;
    }
  }

  list() {
    return Array.from(this.cache.values());
  }

  hydrate(records: MarketplaceCacheRecord[]) {
    for (const record of records) {
      try {
        httpsAddress(record.url);
        validateMarketplaceCatalog(record.catalog);
        if (
          record.catalog.marketplaceId !== record.marketplaceId ||
          !record.ref ||
          !record.catalogSha256
        )
          continue;
        this.cache.set(record.marketplaceId, { ...record, fromCache: true });
      } catch {
        /* Discard broken or unverifiable persisted catalogs. */
      }
    }
  }

  search(query: string) {
    const normalized = query.trim().toLowerCase();
    return this.list()
      .flatMap((record) => record.catalog.plugins)
      .filter((plugin) => {
        if (!normalized) return true;
        return [plugin.id, plugin.name, plugin.description ?? ''].some((value) =>
          value.toLowerCase().includes(normalized)
        );
      });
  }
}
