import path from 'node:path';
import { createCatalogEntry } from '../../packages/plugin-cli/dist/publish/catalog_entry.js';
import {
  mergeRelease,
  validateCatalog,
} from '../../packages/plugin-cli/dist/publish/marketplace.js';
import { builtinIds, repository, marketplaceId } from './projects.mjs';
import { inspectArchive, readJson, sha256 } from './package.mjs';
import { checkSignature, signPayloads } from './signing.mjs';

export function validateSource(source) {
  validateCatalog(source);
  if (source.marketplaceId !== marketplaceId) throw new Error('Unexpected marketplace');
  const { signature, ...body } = source;
  if (signature) return checkSignature(JSON.stringify(body), signature);
}

export const payload = (entry) => [entry.id, entry.version, entry.packageSha256].join('\n');
export const manifestPath = (item) => 'manifests/' + item.id + '/' + item.version + '.json';

export function changes(source, items) {
  const ids = new Set();
  return items.filter((item) => {
    if (
      !/^[a-z0-9][a-z0-9.-]*$/.test(item.id) ||
      !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(item.version) ||
      builtinIds.has(item.id) ||
      ids.has(item.id)
    )
      throw new Error('Invalid, built-in or duplicate entry: ' + item.id);
    ids.add(item.id);
    const current = source.plugins.find((p) => p.id === item.id);
    if (!current) return true;
    if (current.repository !== repository) throw new Error('Repository conflict: ' + item.id);
    const pinned = [current, ...(current.releases ?? [])].find((p) => p.version === item.version);
    if (!pinned) return true;
    if (
      pinned.contentSha256 === item.contentSha256 &&
      pinned.manifestSha256 === item.manifestSha256 &&
      JSON.stringify(pinned.platforms) === JSON.stringify(item.platforms)
    )
      return false;
    throw new Error(
      'Version already published with different files. Bump ' + item.id + ' ' + item.version
    );
  });
}

export async function plan(folder, source) {
  const signer = validateSource(source);
  const { artifacts } = await readJson(path.join(folder, 'release.json'));
  if (!Array.isArray(artifacts) || !artifacts.length) throw new Error('No packages');
  const all = [];
  for (const item of artifacts) all.push(await inspectArchive(folder, item));
  const items = changes(source, all);
  const digest = sha256(
    JSON.stringify(
      items.map(({ id, version, packageSha256 }) => [id, version, packageSha256]).sort()
    )
  );
  return { signer, items, tag: 'plugins-' + digest.slice(0, 16) };
}

export async function catalogFor(source, release, commit, initialize = false) {
  const body = structuredClone(source);
  delete body.signature;
  const signed = await signPayloads(release.items.map(payload), initialize);
  const publishedAt = new Date().toISOString();
  const entries = release.items.map((item, i) => {
    const manifest = JSON.parse(item.manifest);
    const entry = {
      ...createCatalogEntry(manifest, repository, release.tag, commit),
      manifestPath: manifestPath(item),
      publisher: 'Sakurapole',
      publishedAt,
      packageUrl: repository + '/releases/download/' + release.tag + '/' + item.archive,
      packageSha256: item.packageSha256,
      manifestSha256: item.manifestSha256,
      contentSha256: item.contentSha256,
      signature: signed[i],
      ...(item.platforms ? { platforms: item.platforms } : {}),
    };
    checkSignature(payload(entry), entry.signature, release.signer);
    mergeRelease(body, entry);
    return entry;
  });
  // Keep entries from other publishers intact, behind the curated first-party index.
  body.plugins = [
    ...body.plugins.filter((p) => p.repository === repository),
    ...body.plugins.filter((p) => p.repository !== repository),
  ];
  body.generatedAt = publishedAt;
  return signIndex(body, entries, release.signer);
}

export async function signIndex(body, entries, previousKey) {
  const [signature] = await signPayloads([JSON.stringify(body)]);
  const catalog = { ...body, signature };
  const signer = validateSource(catalog);
  if (previousKey && signer !== previousKey) throw new Error('Catalog signing key changed');
  for (const entry of entries)
    checkSignature(
      payload(entry),
      entry.signature,
      entry.repository === repository ? signer : undefined
    );
  return { catalog, entries, signer };
}
