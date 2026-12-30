/* eslint-disable @typescript-eslint/no-require-imports -- Standalone isolated Node/Electron test. */
// This compatibility harness is not part of the desktop bundle. A single blank test
// document uses the physical preload. No plugin HTML or pool broker is loaded.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch } = require('./benchmark-shell.cjs');
const group = 'execution-identity';
function checkBuild(directory) {
  const target = fs.realpathSync(directory);
  assert.equal(path.dirname(target), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(target), /^gt-physical-test-[a-zA-Z0-9]+$/);
  assert(!fs.lstatSync(directory).isSymbolicLink());
  return target;
}
async function compileAndLaunch() {
  const { build } = await import('vite');
  const desktop = path.resolve(__dirname, '../..');
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-physical-test-'));
  const target = checkBuild(outDir);
  try {
    const shared = { root: desktop, cacheDir: path.join(outDir, 'cache'), logLevel: 'error' };
    await build({
      ...shared,
      configFile: path.join(desktop, 'vite.preload-plugin.config.mts'),
      build: { outDir, emptyOutDir: false },
    });
    await build({
      ...shared,
      configFile: false,
      resolve: { alias: { '@': path.join(desktop, 'src') } },
      build: {
        target: 'node22',
        outDir,
        emptyOutDir: false,
        minify: false,
        lib: {
          entry: path.join(__dirname, 'fixtures/physical-endpoint.ts'),
          formats: ['cjs'],
          fileName: () => 'physical.cjs',
        },
        rollupOptions: {
          external: (id) =>
            id === 'electron' ||
            id.startsWith('node:') ||
            ['path', 'fs', 'crypto', 'url'].includes(id),
        },
      },
    });
    launch(__filename, group, outDir);
    console.log(
      'IDENTITY PASS: physical preload, replacement and revocation, offscreen timers and disposal'
    );
  } finally {
    assert.equal(checkBuild(outDir), target);
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 4 });
  }
}
if (!process.versions.electron)
  compileAndLaunch().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
else {
  const { app } = require('electron');
  const root = process.env.GT_BENCH_ROOT;
  assert(!app.isPackaged && process.env.GT_BENCH_GROUP === group);
  assert(
    root &&
      root === process.env.GUYANTOOLS_USER_DATA &&
      root === app.commandLine.getSwitchValue('user-data-dir')
  );
  const target = checkBuild(process.env.GT_BENCH_OUTPUT);
  app.setPath('userData', root);
  const { run } = require(path.join(target, 'physical.cjs'));
  app
    .whenReady()
    .then(() => run(path.join(target, 'preload-plugin.js')))
    .then(() => {
      fs.writeFileSync(path.join(root, 'passed'), 'ok', { flag: 'wx' });
      app.quit();
    })
    .catch((error) => {
      console.error('IDENTITY FAILED', error);
      app.exit(1);
    });
}
