import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'bin', 'netease-api.cjs');
await mkdir(path.dirname(output), { recursive: true });
await build({
  entryPoints: [path.join(root, 'api', 'server.mjs')],
  bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile: output,
  define: { 'require.resolve': 'undefined' }, logLevel: 'warning',
});
const hash = createHash('sha256').update(await readFile(output)).digest('hex');
const manifestPath = path.join(root, 'guyantools.plugin.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
manifest.bundledProcesses['netease-api'].sha256 = { 'node-service': hash };
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('Prepared managed NetEase API service', hash);
