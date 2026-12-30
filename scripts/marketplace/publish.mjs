import path from 'node:path';
import fs from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { catalogFor, manifestPath, plan } from './catalog.mjs';
import { catalogRepository } from './projects.mjs';
import { api, getSource, pinRelease, publishIndex, uploadRelease } from './github.mjs';
import { verifyPreview } from './verify.mjs';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    input: { type: 'string' },
    apply: { type: 'boolean' },
    'init-key': { type: 'boolean' },
    'dry-run': { type: 'boolean' },
  },
});
if (!values.input || (values.apply && values['dry-run']))
  throw new Error('Usage: marketplace:publish --input <build folder> [--init-key] [--apply]');
const folder = path.resolve(values.input);
const { base, source } = getSource();
const release = await plan(folder, source);
if (!release.items.length) {
  console.log('All selected plugin versions already match the catalog. No changes.');
  process.exit(0);
}

const json = (value) => JSON.stringify(value, null, 2) + '\n';
console.log(values.apply ? 'Publish' : 'Dry run', catalogRepository, base, release.tag);
for (const item of release.items) console.log(item.id, item.version, item.packageSha256);

const preview = await catalogFor(source, release, '0'.repeat(40), values['init-key']);
console.log('Catalog public key SHA-256', preview.signer);
await verifyPreview(folder, preview, { folder });
if (!values.apply) {
  console.log('Verified locally. Remote repository unchanged.');
  process.exit(0);
}

if (api('').permissions?.push !== true) throw new Error('Marketplace write access required');
const manifests = Object.fromEntries(
  release.items.map((item) => [manifestPath(item), item.manifest])
);
const pin = pinRelease(base, release.tag, manifests);
const data = await catalogFor(source, release, pin.commit);
const notes = path.join(folder, 'release-notes.md');
await fs.writeFile(
  notes,
  [
    '在 GuYanTools 的「插件 → 插件市场」中刷新目录，选择插件并核对权限。手动下载时请选对应的 ZIP 文件。',
    '',
    '目录签名公钥 SHA-256',
    '',
    '\x60' + data.signer + '\x60',
    '',
    '| 插件 | 版本 | 平台 | 安装包 SHA-256 |',
    '| --- | --- | --- | --- |',
    ...data.entries.map(
      (entry) =>
        '| ' +
        entry.name.replaceAll('|', '\\|') +
        ' | ' +
        entry.version +
        ' | ' +
        (entry.platforms?.join(', ') ?? 'Worker') +
        ' | \x60' +
        entry.packageSha256 +
        '\x60 |'
    ),
  ].join('\n') + '\n'
);
const url = uploadRelease(folder, release.tag, release.items, notes);
console.log('Release', url, 'manifest commit', pin.commit);
// Verify real anonymous downloads with the actual host before making the index discoverable.
await verifyPreview(folder, data, {});
const commit = publishIndex(base, pin.parent, data.catalog, manifests);
await fs.writeFile(
  path.join(folder, 'published.json'),
  json({
    commit,
    tag: release.tag,
    manifestCommit: pin.commit,
    url,
    signer: data.signer,
    count: data.entries.length,
  })
);
console.log('Published', data.entries.length, 'plugins at', commit);
