import { createHash, createPublicKey } from 'node:crypto';
import type {
  MarketplaceCatalog,
  MarketplacePluginSummary,
  PluginManifest,
} from '@/contracts/plugin_host';
import type {
  MarketplaceRelease,
  MarketplaceListing,
} from '@/contracts/plugin_marketplace_management';
import { PluginPermissionManager, HOST_VERSION, PLUGIN_API_VERSION } from './permission_manager';
import { verifyCatalogSignature } from './plugin_signature';
import { validatePackageUrl } from './marketplace_package';

// Host-only validation hook. It cannot be supplied by a JSON catalog or IPC caller.
export const recheckMarketplaceInstall = Symbol('recheckMarketplaceInstall');

export interface CatalogEntry extends MarketplacePluginSummary {
  channel?: MarketplaceRelease['channel'];
  screenshots?: string[];
  changelog?: string;
  publishedAt?: string;
  publisher?: string;
  rating?: MarketplaceListing['rating'];
  pluginApiVersion?: string;
  uiApiVersion?: string;
  releases?: MarketplacePluginSummary[];
}

export function catalogEntries(catalog: MarketplaceCatalog): CatalogEntry[] {
  return (catalog.plugins as CatalogEntry[]).flatMap((entry) => {
    if (entry?.releases === undefined) return [entry];
    if (!Array.isArray(entry.releases) || entry.releases.length > 100)
      throw new Error('PLUGIN_MARKETPLACE_INVALID: releases');
    const { releases, ...current } = entry;
    return [
      current,
      ...releases.map((release) => {
        if (
          !release ||
          typeof release !== 'object' ||
          (release.id !== undefined && release.id !== entry.id) ||
          'releases' in release
        )
          throw new Error('PLUGIN_MARKETPLACE_INVALID: release identity');
        return {
          ...release,
          id: entry.id,
          name: release.name ?? entry.name,
          repository: release.repository ?? entry.repository,
        };
      }),
    ];
  });
}

export function catalogSigner(catalog: MarketplaceCatalog) {
  if (catalog.signature === undefined) return undefined;
  const { signature, ...body } = catalog;
  if (
    !signature ||
    typeof signature.publicKey !== 'string' ||
    typeof signature.signature !== 'string'
  )
    throw new Error('PLUGIN_CATALOG_SIGNATURE_INVALID');
  verifyCatalogSignature(JSON.stringify(body), signature);
  const key = createPublicKey(signature.publicKey);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('PLUGIN_CATALOG_SIGNATURE_INVALID');
  return createHash('sha256')
    .update(key.export({ type: 'spki', format: 'der' }))
    .digest('hex');
}

export function httpsAddress(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw new Error('PLUGIN_MARKETPLACE_URL_INVALID');
  return url;
}

const versionPattern = /^v?(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?(?:\+[\w.-]+)?$/;
function parts(version: string) {
  return versionPattern.exec(version);
}
export function compareReleases(a: string, b: string) {
  const x = parts(a),
    y = parts(b);
  if (!x || !y) return a.localeCompare(b, 'en', { numeric: true });
  for (const i of [1, 2, 3]) {
    const delta = Number(x[i]) - Number(y[i]);
    if (delta) return delta;
  }
  if (!x[4] || !y[4]) return Number(!x[4]) - Number(!y[4]);
  const left = x[4].split('.'),
    right = y[4].split('.');
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const l = left[i],
      r = right[i];
    if (l === r) continue;
    const ln = /^\d+$/.test(l),
      rn = /^\d+$/.test(r);
    if (ln && rn) return Number(l) - Number(r);
    if (ln !== rn) return ln ? -1 : 1;
    return l < r ? -1 : 1;
  }
  return left.length - right.length;
}
export function patchUpdate(next: string, installed: string) {
  const a = parts(next),
    b = parts(installed);
  return (
    !!a &&
    !!b &&
    !a[4] &&
    !b[4] &&
    a[1] === b[1] &&
    a[2] === b[2] &&
    compareReleases(next, installed) > 0
  );
}

export function validateRelease(entry: CatalogEntry) {
  const fail = (): never => {
    throw new Error('PLUGIN_MARKETPLACE_INVALID: release metadata');
  };
  if (
    !entry.version.trim() ||
    !entry.ref.trim() ||
    entry.version.length > 100 ||
    entry.permissions?.some((value) => typeof value !== 'string')
  )
    fail();
  if (entry.channel !== undefined && !['stable', 'beta', 'nightly'].includes(entry.channel)) fail();
  if (entry.channel === 'stable' && parts(entry.version)?.[4]) fail();
  for (const value of [
    entry.changelog,
    entry.publisher,
    entry.description,
    entry.hostVersionRange,
    entry.pluginApiVersion,
    entry.uiApiVersion,
  ]) {
    if (value !== undefined && (typeof value !== 'string' || value.length > 16000)) fail();
  }
  for (const digest of [entry.packageSha256, entry.manifestSha256])
    if (digest !== undefined && (typeof digest !== 'string' || !/^[a-f0-9]{64}$/i.test(digest)))
      fail();
  if (entry.packageUrl !== undefined) {
    validatePackageUrl(entry);
    if (
      !['native-ui', 'worker'].includes(entry.runtime ?? '') ||
      (entry.runtime === 'worker' && entry.trustLevel !== 'sandboxed') ||
      (entry.workerRuntime !== undefined && entry.workerRuntime !== 'pooled') ||
      (entry.executionApiVersion !== undefined && entry.executionApiVersion !== 1) ||
      (entry.runtime === 'native-ui' &&
        (entry.workerRuntime !== undefined || entry.executionApiVersion !== undefined)) ||
      !entry.hostVersionRange ||
      !entry.pluginApiVersion
    )
      fail();
  }
  if (
    entry.platforms !== undefined &&
    (!Array.isArray(entry.platforms) ||
      !entry.platforms.length ||
      entry.platforms.some(
        (platform) => typeof platform !== 'string' || !/^[a-z0-9]+-[a-z0-9]+$/.test(platform)
      ))
  )
    fail();
  if (
    entry.publishedAt !== undefined &&
    (typeof entry.publishedAt !== 'string' || !Number.isFinite(Date.parse(entry.publishedAt)))
  )
    fail();
  const rating = entry.rating;
  if (
    rating !== undefined &&
    (!rating ||
      !Number.isFinite(rating.average) ||
      rating.average < 0 ||
      rating.average > 5 ||
      !Number.isSafeInteger(rating.count) ||
      rating.count < 1)
  )
    fail();
  if (entry.screenshots !== undefined) {
    if (!Array.isArray(entry.screenshots) || entry.screenshots.length > 12) fail();
    for (const url of entry.screenshots) {
      if (typeof url !== 'string' || url.length > 2048) fail();
      try {
        httpsAddress(url);
      } catch {
        fail();
      }
    }
  }
}

const compatibility = new PluginPermissionManager();
export function releaseInfo(entry: CatalogEntry): MarketplaceRelease {
  let status: MarketplaceRelease['compatibility'] =
    entry.hostVersionRange && entry.pluginApiVersion ? 'compatible' : 'unknown';
  try {
    compatibility.validateCompatibility({
      hostVersionRange: entry.hostVersionRange ?? HOST_VERSION,
      pluginApiVersion: entry.pluginApiVersion ?? PLUGIN_API_VERSION,
      uiApiVersion: entry.uiApiVersion,
    } as PluginManifest);
  } catch {
    status = 'incompatible';
  }
  if (
    (entry.platforms && !entry.platforms.includes(process.platform + '-' + process.arch)) ||
    (entry.runtime && !['worker', 'native-ui'].includes(entry.runtime)) ||
    (entry.nativeUi && !entry.nativeUi.entry[process.platform])
  )
    status = 'incompatible';
  const pre = parts(entry.version)?.[4];
  return {
    ...entry,
    channel: entry.channel ?? (pre ? (/nightly|dev/i.test(pre) ? 'nightly' : 'beta') : 'stable'),
    compatibility: status,
  };
}
