import { dbManager } from '../../core/database';
import type {
  InstalledPluginRecord,
  MarketplaceCacheRecord,
  PluginPermission,
} from '@/contracts/plugin_host';
import type {
  MarketplaceSelection,
  MarketplaceInstallRequest,
  MarketplacePolicy,
  MarketplaceFeedback,
  MarketplaceReceipt,
  MarketplaceOverview,
  MarketplaceRelease,
  MarketplaceListing,
  MarketplaceSourceOptions,
  PluginMarketplaceManagementApi,
} from '@/contracts/plugin_marketplace_management';
import type { MarketplaceResolver } from './marketplace_resolver';
import type { NetworkService } from './services/network_service';
import {
  catalogSigner,
  catalogEntries,
  compareReleases,
  releaseInfo,
  httpsAddress,
  patchUpdate,
  recheckMarketplaceInstall,
} from './marketplace_releases';

type StoredPolicy = MarketplacePolicy & { lockedSha256?: string };
interface State {
  options: MarketplaceSourceOptions;
  policies: Record<string, StoredPolicy>;
  receipts: Record<string, MarketplaceReceipt[]>;
}
interface Dependencies {
  resolver: Pick<MarketplaceResolver, 'list'>;
  installed: () => InstalledPluginRecord[];
  refresh: (input: { id: string; url: string; ref: string }) => Promise<MarketplaceCacheRecord>;
  network: Pick<NetworkService, 'fetch'>;
  install: (
    marketplaceId: string,
    entry: MarketplaceRelease,
    approvedPermissions: PluginPermission[]
  ) => Promise<unknown>;
  enable?: (pluginId: string) => Promise<unknown>;
  store?: {
    read: (id: string) => Promise<string | null>;
    write: (id: string, value: string) => Promise<void>;
  };
}

const owner = '__marketplace_management_v1__';
const defaultStore = {
  read: (id: string): Promise<string | null> =>
    dbManager.getDatabase().getPluginStateValue(owner, id),
  write: (id: string, value: string): Promise<void> =>
    dbManager.getDatabase().setPluginStateValue(owner, id, value),
};
function fail(code: string): never {
  throw new Error('PLUGIN_MARKETPLACE_' + code);
}
function key(source: MarketplaceCacheRecord) {
  return JSON.stringify([source.marketplaceId, source.url, source.ref]);
}
function matches(release: MarketplaceRelease, policy: StoredPolicy) {
  if (policy.locked)
    return (
      release.version === policy.locked.version &&
      release.resolvedCommit === policy.locked.resolvedCommit &&
      (!policy.lockedSha256 || release.packageSha256?.toLowerCase() === policy.lockedSha256)
    );
  return release.channel === policy.channel;
}
function getPolicy(state: State, id: string): StoredPolicy {
  return Object.hasOwn(state.policies, id)
    ? state.policies[id]
    : { channel: 'stable', strategy: 'manual' };
}
function endpoint(value: string) {
  if (typeof value !== 'string' || !value || value.length > 2048) fail('ENDPOINT_INVALID');
  const url = httpsAddress(value);
  if (url.search) fail('ENDPOINT_INVALID');
  return url.href.replace(/\/+$/, '');
}
function validatedOptions(input: MarketplaceSourceOptions) {
  const result: MarketplaceSourceOptions = {};
  if (input.serviceUrl) result.serviceUrl = endpoint(input.serviceUrl);
  if (input.trustedKeySha256) {
    if (
      typeof input.trustedKeySha256 !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(input.trustedKeySha256)
    )
      fail('KEY_INVALID');
    result.trustedKeySha256 = input.trustedKeySha256.toLowerCase();
  }
  return result;
}

export class MarketplaceManagementService implements PluginMarketplaceManagementApi {
  private readonly store: NonNullable<Dependencies['store']>;
  private writing: Promise<void> = Promise.resolve();
  constructor(private readonly deps: Dependencies) {
    this.store = deps.store ?? defaultStore;
  }

  private source(id: string, hash?: string) {
    const found = this.deps.resolver.list().find((item) => item.marketplaceId === id);
    if (!found) fail('SOURCE_UNAVAILABLE');
    if (hash !== undefined && (!hash || found.catalogSha256 !== hash)) fail('STALE_CATALOG');
    return found;
  }
  private async read(source: MarketplaceCacheRecord): Promise<State> {
    const raw = await this.store.read(key(source));
    if (raw == null) return { options: {}, policies: {}, receipts: {} };
    const state = JSON.parse(raw) as State;
    if (!state?.options || !state.policies || !state.receipts) fail('STATE_INVALID');
    state.options = validatedOptions(state.options);
    return state;
  }
  private mutate(source: MarketplaceCacheRecord, update: (state: State) => void) {
    const operation = this.writing.then(async () => {
      const state = await this.read(source);
      if (key(this.source(source.marketplaceId, source.catalogSha256)) !== key(source))
        fail('STALE_CATALOG');
      update(state);
      await this.store.write(key(source), JSON.stringify(state));
    });
    this.writing = operation.catch((): void => undefined);
    return operation;
  }

  async getMarketplaceOverview(id: string): Promise<MarketplaceOverview> {
    await this.writing;
    const source = this.source(id);
    const state = await this.read(source);
    const signerSha256 = catalogSigner(source.catalog);
    const pin = state.options.trustedKeySha256;
    const signature = pin
      ? pin === signerSha256
        ? 'trusted'
        : 'key-mismatch'
      : signerSha256
        ? 'signed'
        : 'unsigned';
    const listings = new Map<string, MarketplaceListing>();
    for (const entry of catalogEntries(source.catalog)) {
      if (!listings.has(entry.id))
        listings.set(entry.id, {
          pluginId: entry.id,
          policy: getPolicy(state, entry.id),
          publisher: entry.publisher,
          rating: entry.rating,
          receipts: Object.hasOwn(state.receipts, entry.id) ? state.receipts[entry.id] : [],
          releases: [],
          updateAvailable: false,
        });
      listings.get(entry.id)!.releases.push(releaseInfo(entry));
    }
    const installed = this.deps.installed();
    for (const listing of listings.values()) {
      const current = installed.find((item) => item.manifest.id === listing.pluginId);
      if (current)
        for (const release of listing.releases)
          release.downgrade = compareReleases(release.version, current.manifest.version) < 0;
      listing.releases.sort((a, b) => compareReleases(b.version, a.version));
      const candidate = listing.releases.find(
        (item) => matches(item, listing.policy) && item.compatibility !== 'incompatible'
      );
      if (!candidate || signature === 'key-mismatch') continue;
      listing.recommended = candidate.version;
      listing.updateAvailable =
        !!current &&
        current.installSource.type === 'marketplace' &&
        current.installSource.marketplaceId === id &&
        (!current.installSource.url || current.installSource.url === candidate.repository) &&
        !listing.policy.locked &&
        compareReleases(candidate.version, current.manifest.version) > 0;
    }
    return {
      marketplaceId: id,
      source: source.url,
      ref: source.ref,
      catalogSha256: source.catalogSha256,
      refreshedAt: source.refreshedAt,
      fromCache: !!source.fromCache,
      signature,
      signerSha256,
      options: state.options,
      listings: [...listings.values()],
    };
  }
  async checkMarketplaceUpdates(id: string) {
    const source = this.source(id);
    await this.deps.refresh({ id, url: source.url, ref: source.ref });
    return this.getMarketplaceOverview(id);
  }
  async configureMarketplaceSource(
    input: Parameters<PluginMarketplaceManagementApi['configureMarketplaceSource']>[0]
  ) {
    const source = this.source(input.marketplaceId, input.catalogSha256);
    const options = validatedOptions(input.options);
    if (options.trustedKeySha256 && options.trustedKeySha256 !== catalogSigner(source.catalog))
      fail('KEY_MISMATCH');
    await this.mutate(source, (state) => {
      state.options = options;
    });
  }
  async setMarketplacePolicy(
    input: Parameters<PluginMarketplaceManagementApi['setMarketplacePolicy']>[0]
  ) {
    const source = this.source(input.marketplaceId, input.catalogSha256);
    const { pluginId, policy } = input;
    const entries = catalogEntries(source.catalog).filter((item) => item.id === pluginId);
    if (
      !entries.length ||
      !['stable', 'beta', 'nightly'].includes(policy.channel) ||
      !['manual', 'startup', 'patch'].includes(policy.strategy)
    )
      fail('POLICY_INVALID');
    const locked = policy.locked;
    const pinned =
      locked &&
      entries.find(
        (item) => item.version === locked.version && item.resolvedCommit === locked.resolvedCommit
      );
    if (locked && !pinned) fail('LOCK_INVALID');
    await this.mutate(source, (state) => {
      const previous = getPolicy(state, pluginId);
      if (pinned && previous.locked && !matches(releaseInfo(pinned), previous))
        fail('VERSION_LOCKED');
      state.policies[pluginId] = {
        lockedSha256: pinned?.packageSha256?.toLowerCase(),
        channel: policy.channel,
        strategy: policy.strategy,
        locked: policy.locked
          ? { version: policy.locked.version, resolvedCommit: policy.locked.resolvedCommit }
          : undefined,
      };
    });
  }
  private async selection(input: MarketplaceSelection) {
    const market = await this.getMarketplaceOverview(input.marketplaceId);
    if (market.catalogSha256 !== input.catalogSha256) fail('STALE_CATALOG');
    const listing = market.listings.find((item) => item.pluginId === input.pluginId);
    const release = listing?.releases.find(
      (item) => item.version === input.version && item.resolvedCommit === input.resolvedCommit
    );
    if (!release || !listing) fail('ENTRY_NOT_FOUND');
    if (market.signature === 'key-mismatch') fail('KEY_MISMATCH');
    return { market, listing, release };
  }

  private checkInstall(
    id: string,
    release: MarketplaceRelease,
    confirmDowngrade = false,
    switchFrom?: MarketplaceInstallRequest['switchFrom']
  ) {
    if (release.compatibility === 'incompatible') fail('INCOMPATIBLE');
    const current = this.deps.installed().find((item) => item.manifest.id === release.id);
    if (switchFrom !== undefined) {
      if (
        !current ||
        !switchFrom ||
        !['local', 'zip'].includes(switchFrom.type) ||
        current.installSource.type !== switchFrom.type ||
        current.manifest.version !== switchFrom.version ||
        current.updatedAt !== switchFrom.updatedAt ||
        !release.packageUrl ||
        current.manifest.runtime !== release.runtime ||
        current.manifest.trustLevel !== release.trustLevel
      )
        fail('SOURCE_CONFLICT');
    } else if (
      current &&
      (current.installSource.type !== 'marketplace' ||
        current.installSource.marketplaceId !== id ||
        (current.installSource.url && current.installSource.url !== release.repository))
    )
      fail('SOURCE_CONFLICT');
    if (
      current &&
      !confirmDowngrade &&
      compareReleases(release.version, current.manifest.version) < 0
    )
      fail('DOWNGRADE_CONFIRM_REQUIRED');
  }
  // This object goes directly to the host installer. Only plain catalog data is exposed to the UI.
  private guardedRelease(
    market: MarketplaceOverview,
    release: MarketplaceRelease,
    automatic = false
  ) {
    const { marketplaceId, catalogSha256, source, ref } = market;
    const pluginId = release.id;
    const current = this.deps.installed().find((item) => item.manifest.id === pluginId);
    const before = current && {
      version: current.manifest.version,
      enabled: current.enabled,
      updatedAt: current.updatedAt,
      source: JSON.stringify(current.installSource),
      permissions: [...current.approvedPermissions],
    };
    return {
      ...release,
      [recheckMarketplaceInstall]: async (grants: readonly PluginPermission[]) => {
        const selected = await this.selection({
          marketplaceId,
          pluginId,
          catalogSha256,
          version: release.version,
          resolvedCommit: release.resolvedCommit,
        });
        if (
          selected.market.source !== source ||
          selected.market.ref !== ref ||
          selected.release.packageSha256 !== release.packageSha256
        )
          fail('STALE_CATALOG');
        const { policy } = selected.listing;
        if (policy.locked && !matches(release, policy)) fail('VERSION_LOCKED');
        const active = this.deps.installed().find((item) => item.manifest.id === pluginId);
        if (
          active?.manifest.version !== before?.version ||
          active?.enabled !== before?.enabled ||
          active?.updatedAt !== before?.updatedAt ||
          JSON.stringify(active?.installSource) !== before?.source
        )
          fail('INSTALLATION_CHANGED');
        if (
          grants.some(
            (p) =>
              !release.permissions?.includes(p) ||
              (before?.permissions.includes(p) && !active?.approvedPermissions.includes(p))
          )
        )
          fail('PERMISSIONS_INVALID');
        if (
          automatic &&
          (selected.market.signature !== 'trusted' ||
            selected.market.fromCache ||
            policy.strategy !== 'patch' ||
            policy.locked ||
            selected.listing.recommended !== release.version ||
            !active ||
            active.status === 'errored' ||
            !grants.every((p) => active.approvedPermissions.includes(p)))
        )
          fail('AUTO_UPDATE_CANCELLED');
      },
    };
  }

  async resolveRelease(marketplaceId: string, pluginId: string) {
    // Let PluginHost report its existing install-progress failure for a missing source or entry.
    if (!this.deps.resolver.list().some((record) => record.marketplaceId === marketplaceId))
      return undefined;
    const market = await this.getMarketplaceOverview(marketplaceId);
    if (market.signature === 'key-mismatch') fail('KEY_MISMATCH');
    const listing = market.listings.find((item) => item.pluginId === pluginId);
    const entry = listing?.releases.find((item) => item.version === listing.recommended);
    if (!entry && listing?.policy.locked) fail('VERSION_LOCKED');
    if (!entry) return undefined;
    this.checkInstall(marketplaceId, entry);
    return this.guardedRelease(market, entry);
  }
  async installMarketplaceRelease(input: MarketplaceInstallRequest) {
    return this.installSelected(input, false);
  }
  private async installSelected(input: MarketplaceInstallRequest, automatic: boolean) {
    const { market, listing, release } = await this.selection(input);
    if (listing.policy.locked && !matches(release, listing.policy)) fail('VERSION_LOCKED');
    this.checkInstall(
      input.marketplaceId,
      release,
      input.confirmDowngrade === true,
      input.switchFrom
    );
    if (
      !Array.isArray(input.approvedPermissions) ||
      input.approvedPermissions.some((p) => !release.permissions?.includes(p))
    )
      fail('PERMISSIONS_INVALID');
    const grants = [...input.approvedPermissions];
    const candidate = this.guardedRelease(market, release, automatic);
    if (automatic) await candidate[recheckMarketplaceInstall](grants);
    await this.deps.install(input.marketplaceId, candidate, grants);
  }
  async assertRollbackAllowed(pluginId: string) {
    const id = this.deps.installed().find((item) => item.manifest.id === pluginId)
      ?.installSource.marketplaceId;
    if (!id) return;
    await this.writing;
    if (getPolicy(await this.read(this.source(id)), pluginId).locked) fail('VERSION_LOCKED');
  }

  async getMarketplaceScreenshot(input: MarketplaceSelection & { index: number }) {
    const { release } = await this.selection(input);
    const url = release.screenshots?.[input.index];
    if (!Number.isSafeInteger(input.index) || !url) fail('SCREENSHOT_INVALID');
    const result = await this.deps.network.fetch({
      url: httpsAddress(url).href,
      responseType: 'bytes',
      followRedirects: false,
      maxBytes: 3 * 1024 * 1024,
      timeoutMs: 10000,
    });
    const mime = result.headers['content-type']?.split(';')[0].trim().toLowerCase();
    if (
      result.status !== 200 ||
      typeof result.body !== 'string' ||
      !['image/png', 'image/webp', 'image/jpeg'].includes(mime)
    )
      fail('SCREENSHOT_UNAVAILABLE');
    const bytes = Buffer.from(result.body, 'base64');
    const valid =
      mime === 'image/png'
        ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
        : mime === 'image/jpeg'
          ? bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
          : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!valid || bytes.length > 3 * 1024 * 1024) fail('SCREENSHOT_INVALID');
    return 'data:' + mime + ';base64,' + bytes.toString('base64');
  }

  async submitMarketplaceFeedback(input: MarketplaceFeedback) {
    const { market } = await this.selection(input);
    const source = this.source(input.marketplaceId, input.catalogSha256);
    const { kind, rating, pluginId, version } = input;
    if (
      !['rating', 'feedback', 'error'].includes(kind) ||
      typeof input.message !== 'string' ||
      input.message.length > 2000
    )
      fail('FEEDBACK_INVALID');
    const message = input.message.trim();
    if (
      kind === 'rating'
        ? typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5
        : !message || rating !== undefined
    )
      fail('FEEDBACK_INVALID');
    const receipt: MarketplaceReceipt = {
      kind,
      version,
      rating,
      message,
      at: new Date().toISOString(),
    };
    if (input.destination !== undefined) {
      if (!market.options.serviceUrl || market.options.serviceUrl !== input.destination)
        fail('DESTINATION_CHANGED');
      // Send only fields shown in the editor. No logs, filesystem paths, settings or user identity.
      const result = await this.deps.network.fetch({
        url: market.options.serviceUrl + '/' + kind,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          marketplaceId: input.marketplaceId,
          pluginId,
          version,
          kind,
          rating,
          message,
        }),
        responseType: 'json',
        maxBytes: 16384,
        timeoutMs: 10000,
        followRedirects: false,
      });
      const id = (result.body as { id?: unknown })?.id;
      if (
        result.status < 200 ||
        result.status >= 300 ||
        typeof id !== 'string' ||
        !/^[-a-z0-9._:]{1,128}$/i.test(id)
      )
        fail('FEEDBACK_UNCONFIRMED');
      receipt.receiptId = id;
      receipt.destination = market.options.serviceUrl;
    }
    await this.mutate(source, (state) => {
      const history = Object.hasOwn(state.receipts, pluginId) ? state.receipts[pluginId] : [];
      state.receipts[pluginId] = [receipt, ...history].slice(0, 20);
    });
    return receipt;
  }

  async runStartupChecks() {
    const results: Array<{
      marketplaceId: string;
      updated: string[];
      failed: string[];
      offline: boolean;
    }> = [];
    for (const source of this.deps.resolver.list()) {
      const id = source.marketplaceId;
      const result = {
        marketplaceId: id,
        updated: [] as string[],
        failed: [] as string[],
        offline: false,
      };
      try {
        const state = await this.read(source);
        const enabled = this.deps
          .installed()
          .filter(
            (item) =>
              item.installSource.type === 'marketplace' &&
              item.installSource.marketplaceId === id &&
              getPolicy(state, item.manifest.id).strategy !== 'manual'
          );
        if (!enabled.length) continue;
        const market = await this.checkMarketplaceUpdates(id);
        result.offline = market.fromCache;
        if (!market.fromCache && market.signature === 'trusted')
          for (const plugin of enabled) {
            const pluginId = plugin.manifest.id;
            const listing = market.listings.find((item) => item.pluginId === pluginId);
            if (
              !listing?.updateAvailable ||
              listing.policy.strategy !== 'patch' ||
              listing.policy.locked
            )
              continue;
            const entry = listing.releases.find((item) => item.version === listing.recommended);
            if (
              !entry ||
              !patchUpdate(entry.version, plugin.manifest.version) ||
              entry.compatibility !== 'compatible' ||
              !entry.packageSha256 ||
              entry.channel !== 'stable' ||
              plugin.installSource.url !== entry.repository ||
              plugin.status === 'errored' ||
              (plugin.enabled && !this.deps.enable)
            )
              continue;
            if (
              JSON.stringify(entry.permissions) !== JSON.stringify(plugin.manifest.permissions) ||
              JSON.stringify(entry.capabilities) !== JSON.stringify(plugin.manifest.capabilities) ||
              entry.permissions?.some((p) => !plugin.approvedPermissions.includes(p))
            )
              continue;
            try {
              await this.installSelected(
                {
                  marketplaceId: id,
                  pluginId,
                  catalogSha256: market.catalogSha256,
                  version: entry.version,
                  resolvedCommit: entry.resolvedCommit,
                  approvedPermissions: plugin.approvedPermissions,
                },
                true
              );
              if (plugin.enabled) await this.deps.enable?.(pluginId);
              result.updated.push(pluginId);
            } catch {
              result.failed.push(pluginId);
            }
          }
      } catch {
        result.offline = true;
      }
      results.push(result);
    }
    return results;
  }
}
