/* eslint-disable @typescript-eslint/no-require-imports -- Node and Electron share this CommonJS benchmark. */
// Run with Node after integration, never with the normal desktop profile:
// node desktop/test/plugin-platform/runtime-pool-benchmark.cjs --ids=30,50,100 --output=<new directory>
// T01 comparator: --ids=1,3,30 --instances=30 [--all-visible]; T22: --rounds=3 --samples=7
// --reclaim waits for the real 120s empty timer. --lifecycle samples grace/idle before disable.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, start, entry } = require('./benchmark-shell.cjs');
const { prepare, sha256 } = require('./pool-fixture/package.cjs');
const { observe } = require('./pool-fixture/observe.cjs');
const { workload } = require('./pool-fixture/workloads.cjs');

const args = process.argv.slice(2);
const option = (name, fallback) =>
  args
    .find((arg) => arg.startsWith('--' + name + '='))
    ?.split('=')
    .slice(1)
    .join('=') ?? fallback;
function number(name, fallback, max) {
  const value = Number(option(name, fallback));
  assert(Number.isInteger(value) && value >= 1 && value <= max, 'Invalid --' + name);
  return value;
}
const counts = option('ids', '1,3,30,50,100').split(',').map(Number);
assert(
  counts.every((n) => [1, 3, 30, 50, 100].includes(n)),
  'Expected --ids=1,3,30,50,100 or a subset'
);
const samples = number('samples', 7, 20);
const rounds = number('rounds', 1, 10);
const width = number('batch', 16, 48);
const instances = number('instances', 30, 50);
const allVisible = args.includes('--all-visible');
const reclaim = args.includes('--reclaim');
const lifecycle = args.includes('--lifecycle');
if (!process.versions.electron) {
  const dir = option('output', '');
  const output = dir ? path.resolve(dir) : '';
  if (output) fs.mkdirSync(output);
  for (let round = 1; round <= rounds; round++) {
    for (const count of counts) {
      if (count <= 30) assert(instances >= count, 'Every registered ID needs at least one card');
      launch(__filename, 'pool-' + count + '-' + round, output);
    }
  }
  console.log('POOL_BENCH PASS: isolated sessions and profile cleanup', { counts, rounds });
  return;
}

const electron = require('electron');
const { app } = electron;
const { GT_BENCH_ROOT: profile, GT_BENCH_GROUP: group, GT_BENCH_OUTPUT: output } = process.env;
const [, idCount, iteration] = /^pool-(1|3|30|50|100)-(\d+)$/.exec(group) ?? [];
const count = Number(idCount);
const round = Number(iteration);
let monitor, work;
function report(phase, data) {
  const line = JSON.stringify({
    at: new Date().toISOString(),
    group,
    round,
    count,
    phase,
    ...data,
  });
  if (output) {
    fs.appendFileSync(path.join(output, 'pool-report.jsonl'), line + '\n');
    console.log('POOL_BENCH', group, phase);
  } else console.log('POOL_BENCH ' + line);
}

async function benchmark() {
  assert(
    !app.isPackaged && counts.includes(count) && round >= 1 && round <= rounds,
    'Use the Node launcher'
  );
  assert.equal(
    fs.realpathSync(app.commandLine.getSwitchValue('user-data-dir')),
    fs.realpathSync(profile)
  );
  const { fixtures, workerSha256 } = prepare(profile, count);
  const manifests = fixtures.map((f) => f.manifest);
  const ids = new Set(manifests.map((m) => m.id));
  const shell = await start(electron, profile);
  const { win, invoke, run, delay, until } = shell;
  await delay(600);
  monitor = observe(electron, shell, ids, report, samples);
  work = workload(shell, monitor, manifests, report);
  report('environment', {
    os: [os.platform(), os.release(), os.arch()],
    cpu: os.cpus()[0]?.model,
    ramBytes: os.totalmem(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    desktop: require('../../package.json').version,
    buildSha256: sha256(fs.readFileSync(entry)),
    workerSha256,
    cohort: 'test',
    offline: true,
    contentSize: win.getContentSize(),
    zoom: win.webContents.getZoomFactor(),
    devicePixelRatio: await run(() => devicePixelRatio),
    load: count <= 30 ? 'dashboard' : 'rotation+contention',
    instances: count <= 30 ? instances : 0,
    allVisible,
    width,
    samples,
    reclaim,
    lifecycle,
    maxSlots: 3,
    capacity: 16,
    privateBytesUnit: 'KiB',
    cdpScope: 'home and broker targets; not individual Worker heaps',
    queueWaitScope: 'observed lower bounds',
  });
  for (const { manifest, directory } of fixtures) {
    const record = await invoke('registerLocalPlugin', directory, manifest.permissions);
    assert.equal(record.manifest.id, manifest.id);
    assert.equal(record.manifest.workerRuntime, 'pooled');
    assert.deepEqual([...record.approvedPermissions].sort(), [...manifest.permissions].sort());
    assert.equal(record.enabled, false);
  }
  await monitor.snapshot('registered', {}, 1);
  for (const id of ids) await invoke('enablePlugin', id);
  const idle = await monitor.snapshot('enabled-untriggered');
  assert.equal(idle.active, 0, 'Enabling a lazy package started plugin code');
  assert.equal(monitor.slots().length, 0, 'Pool preallocated before demand');
  assert.equal(
    monitor.summary().created.length,
    0,
    'Transient host created during registration or enable'
  );
  if (count <= 30) {
    await work.dashboard(instances, allVisible);
    if (lifecycle) {
      // Use the real application timers. Sample, do not force suspension or fake elapsed time.
      const startIdle = performance.now();
      for (const [phase, ms] of [
        ['grace-expired', 31000],
        ['idle-expired', 62000],
        ['offscreen-idle-expired', 93000],
      ]) {
        await delay(Math.max(0, ms - (performance.now() - startIdle)));
        await monitor.snapshot(phase, { elapsedIdleMs: performance.now() - startIdle }, 1);
      }
    }
  } else {
    await work.rotate(width);
    await work.contend();
  }
  const outcomes = work.outcomes();
  assert.equal(outcomes.verified.length, count);
  assert(!outcomes.totals.pending);
  report('requests', outcomes);
  for (const id of ids) await invoke('disablePlugin', id);
  await until(async () => {
    const state = await monitor.metrics();
    return (
      !state.active &&
      !state.pool?.waiting &&
      !state.pool?.active &&
      !state.pool?.recovery.pending &&
      state.rows.every(
        (r) =>
          r.status === 'disabled' &&
          !r.remoteSessionCount &&
          !r.activation?.leases &&
          !r.pool?.contexts.length
      ) &&
      (await run(() => !document.querySelector('.remote-plugin-widget')))
    );
  }, 'disabled subjects, released sessions, leases and queue');
  const stopped = performance.now();
  const shutdown = await monitor.snapshot('shutdown', {}, 1);
  assert(
    shutdown.pool?.slots.every((slot) => !slot.active && !slot.reserved) ?? true,
    'Residual pool reservations'
  );
  const first = manifests[0].id;
  await assert.rejects(
    invoke('executePluginCommand', first, first + '.probe', { action: 'read' }),
    /PLUGIN_DISABLED|Plugin inactive|PLUGIN_COMMAND_NOT_FOUND/
  );
  if (count <= 30) await work.seed(0, 3);
  if (reclaim) {
    const deadline = stopped + 135000;
    while (monitor.slots().length && performance.now() < deadline) await delay(250);
    assert.equal(monitor.slots().length, 0, 'Pool did not reclaim empty hosts');
    const reclaimed = await monitor.snapshot(
      'reclaimed',
      { elapsedFromShutdownMs: performance.now() - stopped },
      1
    );
    assert.equal(reclaimed.pool?.slots.length ?? 0, 0);
  }
  for (const id of ids) await invoke('uninstallPlugin', id);
  const final = await monitor.metrics();
  assert.equal(final.rows.length, 0, 'Registry not empty');
  monitor.inventory();
  assert(!win.isFocused());
  report('complete', {
    ...monitor.summary(),
    registeredIds: count,
    verifiedIds: outcomes.verified.length,
    remainingIdleSlots: monitor.slots().length,
    reclamationChecked: reclaim,
  });
  fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
}

benchmark()
  .then(() => app.quit())
  .catch((error) => {
    const reason = String(error.message ?? error)
      .replaceAll(profile || '<profile>', '<profile>')
      .replace(/data:text\/html.*/gi, '<pool-url>')
      .slice(0, 500);
    console.error('POOL_BENCH FAILED', group, reason);
    if (monitor)
      report('failure', {
        code: error.code ?? 'BENCH_FAILED',
        ...monitor.summary(),
        ...work?.outcomes(),
      });
    process.exitCode = 1;
    app.quit();
  });
