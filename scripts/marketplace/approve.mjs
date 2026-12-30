// Run from the trusted host checkout, never a contributor's build scripts.
import { parseArgs } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createCatalogEntry } from '../../packages/plugin-cli/dist/publish/catalog_entry.js';
import { mergeRelease } from '../../packages/plugin-cli/dist/publish/marketplace.js';
import { payload, signIndex, validateSource } from './catalog.mjs';
import { getSource, publishIndex } from './github.mjs';
import { readJson, sha256 } from './package.mjs';
import { checkSignature } from './signing.mjs';
import { builtinIds, manifestName, repository } from './projects.mjs';
import { verifyPreview } from './verify.mjs';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: { input: { type: 'string' }, apply: { type: 'boolean' } },
});
if (!values.input)
  throw new Error('Usage: marketplace:approve --input <submission.json> [--apply]');
const candidate = await readJson(values.input);
if (
  !/^https:\/\/github\.com\/[\w-]+\/[\w.-]+$/.test(candidate.repository) ||
  candidate.repository === repository ||
  candidate.manifestPath !== manifestName ||
  !/^[a-f0-9]{40}$/.test(candidate.resolvedCommit) ||
  candidate.ref !== 'v' + candidate.version ||
  !candidate.packageUrl ||
  !/^[a-f0-9]{64}$/.test(candidate.packageSha256) ||
  builtinIds.has(candidate.id)
)
  throw new Error('Invalid submission');
const publisher = checkSignature(payload(candidate), candidate.signature);
const { source, base } = getSource();
const signer = validateSource(source);
if (!signer) throw new Error('A signed market is required');
const prior = source.plugins.find((item) => item.id === candidate.id);
if (prior?.signature && checkSignature(payload(prior), prior.signature) !== publisher)
  throw new Error('A publisher key change needs a separate review');
const repo = candidate.repository.slice('https://github.com/'.length).replace(/\.git$/, '');
const url =
  'https://raw.githubusercontent.com/' + repo + '/' + candidate.resolvedCommit + '/' + manifestName;
const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
if (!response.ok) throw new Error('Cannot read pinned manifest: ' + response.status);
const bytes = Buffer.from(await response.arrayBuffer());
if (bytes.length > 2 * 1024 * 1024 || sha256(bytes) !== candidate.manifestSha256)
  throw new Error('Pinned manifest digest mismatch');
const manifest = JSON.parse(bytes.toString());
if (manifest.id !== candidate.id || manifest.version !== candidate.version)
  throw new Error('Unexpected plugin identity');
const entry = {
  ...createCatalogEntry(manifest, candidate.repository, candidate.ref, candidate.resolvedCommit),
  packageUrl: candidate.packageUrl,
  packageSha256: candidate.packageSha256,
  manifestSha256: candidate.manifestSha256,
  signature: candidate.signature,
  publisher: repo.split('/')[0],
  publishedAt: new Date().toISOString(),
  ...(candidate.platforms ? { platforms: candidate.platforms } : {}),
};
const body = structuredClone(source);
delete body.signature;
mergeRelease(body, entry);
body.generatedAt = entry.publishedAt;
console.log('Review', entry.id, entry.version, entry.repository, 'author key SHA-256', publisher);
console.log('Runtime', entry.runtime, 'permissions', entry.permissions);
await fs.mkdir(path.resolve('.cache'), { recursive: true });
const dir = await fs.mkdtemp(path.resolve('.cache/marketplace-review-'));
const result = await signIndex(body, [entry], signer);
await verifyPreview(dir, result, {});
if (values.apply) console.log('Published', publishIndex(base, base, result.catalog));
else console.log('Review passed. Remote repository unchanged.');
