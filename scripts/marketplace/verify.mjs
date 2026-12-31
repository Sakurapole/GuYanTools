import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

const desktop = path.resolve(import.meta.dirname, '../../desktop');
const vitest = path.join(
  path.dirname(createRequire(path.join(desktop, 'package.json')).resolve('vitest/package.json')),
  'vitest.mjs'
);

export function verifyHost({ catalog, folder, count, tag, signer, ids, arch }) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(GT_MARKETPLACE_|GUYANTOOLS_(PLUGIN|CATALOG)_SIGNING_KEY)/.test(key)) delete env[key];
  }
  if (catalog) env.GT_MARKETPLACE_CATALOG = path.resolve(catalog);
  else env.GT_MARKETPLACE_LIVE = '1';
  if (folder) env.GT_MARKETPLACE_FILES = path.resolve(folder);
  if (count) env.GT_MARKETPLACE_COUNT = String(count);
  if (tag) env.GT_MARKETPLACE_TAG = tag;
  if (signer) env.GT_MARKETPLACE_SIGNER = signer;
  if (ids) env.GT_MARKETPLACE_IDS = ids.join(',');
  if (arch && arch !== process.arch) {
    if (process.platform !== 'win32' || !['arm64', 'x64'].includes(arch))
      throw new Error('Unsupported Windows verification architecture: ' + arch);
    env.GT_MARKETPLACE_ARCH = arch;
    console.log('Simulating Windows ' + arch + ' marketplace selection and installation');
  }
  const log = execFileSync(
    process.execPath,
    [
      vitest,
      'run',
      '--config',
      'vite.main.config.mts',
      '--reporter=verbose',
      '--silent=false',
      'src/main/plugin-host/integration/marketplace_release.test.ts',
    ],
    {
      cwd: desktop,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    }
  );
  if (!log.includes('MARKETPLACE_VERIFIED'))
    throw new Error('Host did not confirm the release\n' + log.slice(-750));
  console.log(
    log
      .split(/\r?\n/)
      .filter((line) => /MARKETPLACE_VERIFIED|^Installed /.test(line))
      .join('\n')
  );
}

export async function verifyPreview(folder, data, settings) {
  const preview = path.join(folder, 'catalog.preview.json');
  await fs.writeFile(preview, JSON.stringify(data.catalog, null, 2) + '\n');
  const groups = Map.groupBy(data.entries, (entry) => {
    const platforms = entry.platforms;
    return entry.runtime === 'native-ui' &&
      platforms?.length === 1 &&
      platforms[0].startsWith('win32-')
      ? platforms[0].slice('win32-'.length)
      : process.arch;
  });
  for (const [arch, entries] of groups) {
    verifyHost({
      catalog: preview,
      signer: data.signer,
      count: entries.length,
      tag: entries[0].ref,
      ids: entries.map((entry) => entry.id),
      arch,
      ...settings,
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: {
      catalog: { type: 'string' },
      folder: { type: 'string' },
      count: { type: 'string' },
      tag: { type: 'string' },
      signer: { type: 'string' },
      arch: { type: 'string' },
    },
  });
  verifyHost(values);
}
