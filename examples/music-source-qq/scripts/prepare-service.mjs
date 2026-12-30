import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'bin', 'qq-api.cjs');
const upstream = path.join(root, 'api/node_modules/@yakult-green-tea/qq-music-api');
const license = await readFile(path.join(upstream, 'LICENSE'), 'utf8');
const attribution = await readFile(path.join(upstream, 'ATTRIBUTION.md'), 'utf8');
await build({
  entryPoints: [path.join(root, 'api/server.mjs')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: output,
  banner: { js: '/*\n' + (license + '\n' + attribution).replaceAll('*/', '* /') + '\n*/' },
});
const hash = createHash('sha256')
  .update(await readFile(output))
  .digest('hex');
const manifestPath = path.join(root, 'guyantools.plugin.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
manifest.bundledProcesses['qq-api'].sha256 = { 'node-service': hash };
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('Prepared QQ Music API service', hash);
