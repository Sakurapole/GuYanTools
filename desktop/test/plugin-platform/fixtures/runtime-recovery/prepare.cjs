/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS integration fixture. */
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { sha256, bundleFor } = require('../../pool-fixture/package.cjs');

const roles = ['control', 'victim', 'peer', 'disable', 'sleeper', 'breaker', 'revoked'];
const ids = Object.fromEntries(roles.map((role) => [role, 'guyantools.recovery-' + role]));
function manifestFor(role) {
  const id = ids[role];
  assert(id);
  return {
    schemaVersion: '1.1',
    id,
    name: 'guyantools-recovery-' + role,
    displayName: 'Recovery ' + role,
    version: '0.1.0',
    pluginApiVersion: '1.0.0',
    uiApiVersion: '1.0.0',
    hostVersionRange: '>=1.2.0',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    trustLevel: 'sandboxed',
    entry: { worker: 'dist/worker.js' },
    permissions: ['commands.execute', 'storage.self'],
    capabilities: [],
    activationEvents: ['onCommand'],
    contributes: {
      widgets: [],
      commands: ['inspect', 'write', 'crash', 'slow'].map((name) => ({
        id: id + '.' + name,
        title: 'Recovery ' + name,
        timeoutMs: name === 'slow' ? 300 : 15000,
        writes: name === 'write',
        idempotent: false,
      })),
    },
  };
}

function prepare(app, group) {
  const profile = process.env.GT_BENCH_ROOT;
  assert(!app.isPackaged && profile && process.env.GT_BENCH_GROUP === group, 'Use Node launcher');
  assert.equal(profile, process.env.GUYANTOOLS_USER_DATA);
  assert.equal(app.commandLine.getSwitchValue('user-data-dir'), profile);
  const root = fs.realpathSync(profile);
  assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(root), /^gt-remote-bench-[a-zA-Z0-9]+$/);
  assert(!fs.lstatSync(profile).isSymbolicLink());
  const source = fs.readFileSync(path.join(__dirname, 'worker.mjs'));
  const write = (file, value) =>
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  const approvals = [];
  const fixtures = roles.map((role) => {
    const manifest = manifestFor(role);
    const directory = path.join(root, manifest.id);
    fs.mkdirSync(directory);
    fs.mkdirSync(path.join(directory, 'dist'));
    write(path.join(directory, 'guyantools.plugin.json'), manifest);
    const worker = path.join(directory, manifest.entry.worker);
    fs.writeFileSync(worker, source, { flag: 'wx' });
    const hash = sha256(fs.readFileSync(worker));
    assert.equal(hash, sha256(source));
    write(path.join(directory, 'dist/worker.bundle.json'), bundleFor(manifest, hash));
    approvals.push({
      pluginId: manifest.id,
      sha256: hash,
      cohort: role === 'control' ? 'test-control' : 'test',
    });
    return { manifest, directory };
  });
  write(path.join(root, 'approved-cohorts.json'), approvals);
  return fixtures;
}
module.exports = { prepare, manifestFor, ids };
