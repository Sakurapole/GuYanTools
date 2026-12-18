/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS integration fixtures. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sha256, bundleFor } = require('../../pool-fixture/package.cjs');
const { start } = require('../../benchmark-shell.cjs');

function checkedRoot(profile) {
  const root = fs.realpathSync(profile);
  assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(root), /^gt-remote-bench-[a-zA-Z0-9]+$/);
  assert(!fs.lstatSync(profile).isSymbolicLink());
  return root;
}

// Only self-contained functions and JSON values are captured in the approved module.
function fixture(id, worker, args, extra) {
  const manifest = {
    schemaVersion: '1.1',
    id,
    name: id.replaceAll('.', '-'),
    displayName: id,
    version: '1.0.0',
    description: 'Offline integration fixture',
    pluginApiVersion: '1.0.0',
    trustLevel: 'sandboxed',
    capabilities: [],
    contributes: {},
    ...extra,
    hostVersionRange: '>=1.2.0',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
  };
  const source = [
    'export async function activate(api, context, signal) {',
    '  signal.throwIfAborted();',
    '  await (' + worker.toString() + ')(api, context, ...' + JSON.stringify(args) + ');',
    '  if (!signal.aborted) await api.lifecycle.ready();',
    '}',
    '',
  ].join('\n');
  return { manifest, source };
}

function prepare(profile, fixtures) {
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { flag: 'wx' });
  const approvals = fixtures.map((fixture) => {
    const { manifest, source } = fixture;
    const { id } = manifest;
    assert.match(id, /^[a-z0-9][a-z0-9.-]+$/);
    const directory = path.join(profile, id);
    fs.mkdirSync(directory);
    fs.mkdirSync(path.join(directory, 'dist'));
    write(path.join(directory, 'guyantools.plugin.json'), manifest);
    const worker = path.join(directory, manifest.entry.worker);
    fs.writeFileSync(worker, source, { flag: 'wx' });
    for (const [file, contents] of Object.entries(fixture.files ?? {})) {
      const target = path.join(directory, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, contents, { flag: 'wx' });
    }
    const hash = sha256(fs.readFileSync(worker));
    const widgets = manifest.contributes.widgets ?? [];
    write(path.join(directory, 'dist/worker.bundle.json'), bundleFor({ contributes: { widgets } }, hash));
    return { pluginId: id, sha256: hash, cohort: 'test' };
  });
  write(path.join(profile, 'approved-cohorts.json'), approvals);
}

async function runSuite(group, fixtures, check, marker = 'passed') {
  const electron = require('electron');
  const { app } = electron;
  try {
    const profile = process.env.GT_BENCH_ROOT;
    assert(!app.isPackaged && profile && process.env.GT_BENCH_GROUP === group, 'Use Node launcher');
    assert.equal(profile, process.env.GUYANTOOLS_USER_DATA);
    assert.equal(profile, app.commandLine.getSwitchValue('user-data-dir'));
    const root = checkedRoot(profile);
    const isolated = ['home', 'downloads', 'documents', 'desktop', 'pictures', 'videos', 'music'];
    process.env.USERPROFILE = process.env.HOME = profile;
    for (const key of isolated) app.setPath(key, profile);
    if (fixtures) prepare(profile, fixtures);
    const shell = await start(electron, profile);
    for (const key of [...isolated, 'appData', 'userData', 'sessionData', 'logs', 'crashDumps']) {
      const value = fs.realpathSync(app.getPath(key));
      assert.ok(value === root || value.startsWith(root + path.sep), key);
    }
    assert.equal((await shell.invoke('getHostSummary')).sharedRuntimeOnly, true);
    const enable = async ({ manifest }) => {
      await shell.invoke('registerLocalPlugin', path.join(profile, manifest.id), manifest.permissions);
      await shell.invoke('enablePlugin', manifest.id);
    };
    await check({ ...shell, enable, profile, electron });
    fs.writeFileSync(path.join(profile, marker), 'ok', { flag: 'wx' });
    app.quit();
  } catch (error) {
    console.error(group, 'FAILED', error);
    app.exit(1);
  }
}

module.exports = { checkedRoot, fixture, runSuite };
