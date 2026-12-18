/* eslint-disable @typescript-eslint/no-require-imports -- Node and Electron share this CommonJS benchmark. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const dashboard = path.resolve(__dirname, '../../../../examples/remote-dashboard');
const template = require(path.join(dashboard, 'guyantools.plugin.json'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Serialized into the self-contained module below. Identity comes from activation,
// never from a command payload. All packages intentionally use the same storage key.
async function installProbe(api, context, signal, sessions) {
  const { pluginId } = context;
  const key = 'pool.benchmark.owner';
  const activation = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  await api.commands.register(pluginId + '.probe', async ({ action, challenge }) => {
    signal.throwIfAborted();
    if (action === 'write') {
      if ((await api.storage.get(key)) != null) throw Error('Unexpected pre-existing store');
      await api.storage.set(key, { pluginId, challenge });
    } else if (action === 'hold') {
      // Hold a real host command lease without blocking the broker event loop.
      await new Promise((resolve) => setTimeout(resolve, 1500));
    } else if (action !== 'read') throw Error('Unknown probe');
    const stored = await api.storage.get(key);
    signal.throwIfAborted();
    return {
      pluginId,
      activation,
      stored,
      worker:
        typeof WorkerGlobalScope !== 'undefined' &&
        self instanceof WorkerGlobalScope &&
        typeof document === 'undefined',
      sessions: [...sessions.values()].map(({ instanceId, completed }) => ({
        instanceId,
        completed,
      })),
    };
  });
}

function workerSource() {
  const panel = fs.readFileSync(path.join(__dirname, 'legacy-dashboard-source.js'), 'utf8');
  // Keep the real dashboard protocol, event handlers, task counters and CSS verbatim.
  const first = panel.indexOf('const sessions = new Map();');
  const last = panel.lastIndexOf('await api.lifecycle.ready();');
  assert(
    first > 0 && last > first && panel.slice(last).trim() === 'await api.lifecycle.ready();',
    'Review dashboard source before updating the pooled adapter'
  );
  const body = panel.slice(first, last);
  assert(!/\bwindow\.|\bdocument\.|\bimport\s/.test(body));
  return [
    installProbe.toString(),
    'export async function activate(api, context, signal) {',
    'signal.throwIfAborted();',
    body,
    'signal.addEventListener("abort", () => sessions.clear(), {once: true});',
    'await installProbe(api, context, signal, sessions);',
    'if (!signal.aborted) await api.lifecycle.ready();',
    '}',
    '',
  ].join('\n');
}

function manifestFor(number) {
  const suffix = '-pool-' + String(number).padStart(3, '0');
  const id = template.id + suffix;
  return {
    ...template,
    id,
    name: template.name + suffix,
    displayName: template.displayName + suffix,
    hostVersionRange: '>=1.2.0',
    runtime: 'worker',
    workerRuntime: 'pooled',
    executionApiVersion: 1,
    entry: { worker: 'dist/worker.js' },
    permissions: ['ui.contribute', 'storage.self', 'commands.execute'],
    activationEvents: ['onWidgetVisible:panel', 'onCommand:' + id + '.probe'],
    contributes: {
      ...template.contributes,
      commands: [
        { id: id + '.probe', title: 'Offline dashboard probe', timeoutMs: 45000, writes: true },
      ],
    },
  };
}

function bundleFor(manifest, workerSha256) {
  return {
    executionApiVersion: 1,
    workerSha256,
    assets: {},
    widgets: Object.fromEntries(
      manifest.contributes.widgets.map((widget) => [widget.id, widget.entry])
    ),
  };
}

function prepare(profile, count) {
  // start() validates the profile again, but the approval file must precede require(entry).
  assert(
    profile && profile === process.env.GUYANTOOLS_USER_DATA && profile === process.env.GT_BENCH_ROOT
  );
  const root = fs.realpathSync(profile);
  assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(root), /^gt-remote-bench-[a-zA-Z0-9]+$/);
  assert(!fs.lstatSync(profile).isSymbolicLink());
  assert(Number.isInteger(count) && count >= 1 && count <= 100);
  const write = (file, data) => fs.writeFileSync(file, data, { flag: 'wx' });
  const json = (file, data) => write(file, JSON.stringify(data, null, 2) + '\n');
  const source = workerSource();
  const approvals = [];
  const fixtures = Array.from({ length: count }, (_, i) => {
    const manifest = manifestFor(i + 1);
    const directory = path.join(root, manifest.id);
    fs.mkdirSync(directory);
    fs.mkdirSync(path.join(directory, 'dist'));
    json(path.join(directory, 'guyantools.plugin.json'), manifest);
    const entry = path.join(directory, manifest.entry.worker);
    write(entry, source);
    const hash = sha256(fs.readFileSync(entry));
    assert.equal(hash, sha256(source));
    json(path.join(directory, 'dist/worker.bundle.json'), bundleFor(manifest, hash));
    approvals.push({ pluginId: manifest.id, sha256: hash, cohort: 'test' });
    return { directory, manifest };
  });
  assert.equal(new Set(approvals.map((row) => row.pluginId)).size, count);
  json(path.join(root, 'approved-cohorts.json'), approvals);
  return { fixtures, workerSha256: approvals[0].sha256 };
}

module.exports = { prepare, workerSource, manifestFor, bundleFor, sha256 };
