import { createHash } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { MarketplacePluginSummary } from '@/contracts/plugin_host';
import { MAX_ZIP_BYTES, unpackPluginZip } from './zip_installer';

type ReleasePackage = Pick<
  MarketplacePluginSummary,
  | 'repository'
  | 'ref'
  | 'refType'
  | 'resolvedCommit'
  | 'packageUrl'
  | 'packageSha256'
  | 'manifestSha256'
>;

export function validatePackageUrl(entry: ReleasePackage): string {
  const invalid = (): never => {
    throw new Error('PLUGIN_MARKETPLACE_INVALID: expected a pinned GitHub Release ZIP');
  };
  if (
    !entry.packageUrl ||
    typeof entry.packageUrl !== 'string' ||
    !/^https:\/\/github\.com\/[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(entry.repository) ||
    entry.refType !== 'tag' ||
    !/^[a-z0-9][a-z0-9._+-]{0,127}$/i.test(entry.ref) ||
    !/^[a-f0-9]{40}$/i.test(entry.resolvedCommit) ||
    !/^[a-f0-9]{64}$/i.test(entry.packageSha256 ?? '') ||
    !/^[a-f0-9]{64}$/i.test(entry.manifestSha256 ?? '')
  )
    return invalid();
  const prefix = entry.repository.replace(/\.git$/, '') + '/releases/download/' + entry.ref + '/';
  if (
    !entry.packageUrl.startsWith(prefix) ||
    !/^[a-z0-9][a-z0-9._+-]{0,199}\.zip$/i.test(entry.packageUrl.slice(prefix.length)) ||
    new URL(entry.packageUrl).href !== entry.packageUrl
  )
    return invalid();
  return entry.packageUrl;
}

async function fetchAsset(url: string, signal: AbortSignal) {
  // No cookies, authorization or arbitrary redirects from catalog data.
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await fetch(url, { redirect: 'manual', credentials: 'omit', signal });
    if (response.status === 200 && response.body) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location)
      throw new Error('PLUGIN_MARKETPLACE_DOWNLOAD_FAILED: HTTP ' + response.status);
    const next = new URL(location, url);
    if (
      next.protocol !== 'https:' ||
      next.username ||
      next.password ||
      next.port ||
      next.hash ||
      !['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(
        next.hostname
      )
    )
      throw new Error('PLUGIN_MARKETPLACE_REDIRECT_DENIED');
    url = next.href;
  }
  throw new Error('PLUGIN_MARKETPLACE_REDIRECT_DENIED');
}

export async function downloadMarketplacePackage(
  entry: ReleasePackage,
  staging: string,
  progress: (fraction: number) => void,
  signal?: AbortSignal
) {
  const url = validatePackageUrl(entry);
  const timeout = AbortSignal.timeout(120_000);
  const response = await fetchAsset(url, signal ? AbortSignal.any([signal, timeout]) : timeout);
  const size = Number(response.headers.get('content-length'));
  const zip = path.join(staging, 'download.zip');
  const reader = response.body!.getReader();
  try {
    if (size > MAX_ZIP_BYTES) throw new Error('PLUGIN_ZIP_LIMIT_EXCEEDED');
    const file = await open(zip, 'wx', 0o600);
    let received = 0;
    let last = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        received += part.value.byteLength;
        if (received > MAX_ZIP_BYTES) throw new Error('PLUGIN_ZIP_LIMIT_EXCEEDED');
        await file.writeFile(part.value);
        if (size > 0 && received / size - last >= 0.025) {
          last = Math.min(1, received / size);
          progress(last);
        }
      }
    } finally {
      await file.close();
    }
    if (!received || (size > 0 && received !== size))
      throw new Error('PLUGIN_MARKETPLACE_DOWNLOAD_INCOMPLETE');
  } finally {
    await reader.cancel().catch((): void => undefined);
  }
  progress(1);
  const { root, sha256 } = await unpackPluginZip(zip, staging, entry.packageSha256);
  const bytes = await readFile(path.join(root, 'guyantools.plugin.json'));
  if (createHash('sha256').update(bytes).digest('hex') !== entry.manifestSha256!.toLowerCase())
    throw new Error('PLUGIN_CATALOG_MISMATCH: manifestSha256');
  return { root, resolvedCommit: entry.resolvedCommit, packageSha256: sha256 };
}
