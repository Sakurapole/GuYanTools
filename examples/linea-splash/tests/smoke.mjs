import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validatePlugin } from '../../../packages/plugin-cli/dist/index.js';

const root = path.resolve(import.meta.dirname, '../../..');
const pkg = path.resolve(process.argv[2] || path.join(import.meta.dirname, '../dist/v2/plugin'));
await validatePlugin(pkg);
const cwd = await mkdtemp(path.join(tmpdir(), 'linea-splash-'));
const dir = path.join(cwd, 'build');
await mkdir(path.join(cwd, 'renderer/test'), { recursive: true });
await writeFile(
  path.join(cwd, 'renderer/test/splash.html'),
  '<!doctype html><title>Initial page</title>'
);
await build({
  entryPoints: {
    run: path.join(import.meta.dirname, 'host.cjs'),
    'preload-splash': path.join(root, 'desktop/src/preload_splash.ts'),
  },
  outdir: dir,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  tsconfig: path.join(root, 'desktop/tsconfig.json'),
  external: ['electron'],
  define: {
    MAIN_WINDOW_VITE_DEV_SERVER_URL: 'false',
    MAIN_WINDOW_VITE_NAME: JSON.stringify('test'),
  },
});
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const exe = createRequire(import.meta.url)('electron');
const result = spawnSync(exe, [path.join(dir, 'run.js'), pkg, cwd], {
  stdio: 'inherit',
  env,
  windowsHide: true,
  timeout: 95000,
});
if (
  path.dirname(cwd) === path.resolve(tmpdir()) &&
  path.basename(cwd).startsWith('linea-splash-')
) {
  await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
}
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
