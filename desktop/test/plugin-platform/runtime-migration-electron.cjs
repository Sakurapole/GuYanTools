/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS entry used from Node and Electron. */
// Only the system-memory reading is simulated, in this isolated child process.
// All commands, roles, activity/lease checks, transports and workers use the built application.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { prepare } = require('./pool-fixture/package.cjs');
const { launch, start } = require('./benchmark-shell.cjs');
const group = 'memory-pressure';
async function check(electron) {
  const root = process.env.GT_BENCH_ROOT;
  assert(!electron.app.isPackaged && root && process.env.GT_BENCH_GROUP === group);
  const { fixtures } = prepare(root, 18);
  const { invoke, delay } = await start(electron, root);
  const ids = fixtures.map((x) => x.manifest.id);
  for (const { manifest, directory } of fixtures) {
    await invoke('registerLocalPlugin', directory, manifest.permissions);
    await invoke('enablePlugin', manifest.id);
  }
  const command = async (id, action) => {
    const response = await invoke('executePluginCommand', id, id + '.probe', {
      action,
      challenge: 'test-' + id,
    });
    assert(response.accepted);
    assert.equal(response.result.pluginId, id);
    assert.deepEqual(response.result.stored, { pluginId: id, challenge: 'test-' + id });
    return response.result.activation;
  };
  const old = new Map(await Promise.all(ids.map(async (id) => [id, await command(id, 'write')])));
  const sample = async () => {
    const all = await invoke('listPluginRuntimeMetrics');
    const pool = all.find((row) => row.infrastructure)?.infrastructure.pool;
    const rows = new Map(
      all.filter((r) => ids.includes(r.pluginId)).map((row) => [row.pluginId, row])
    );
    assert(pool && rows.size === ids.length && pool.slots.length <= 3);
    assert(
      [...rows.values()].every((r) => r.runtimeCount <= 1 && (r.pool?.contexts.length ?? 0) <= 1)
    );
    return { rows, pool };
  };
  const initial = await sample();
  const bySlot = new Map();
  for (const [id, row] of initial.rows) bySlot.set(row.pool.contexts[0].slotId, id);
  assert.equal(bySlot.size, 2);
  const keep = [...bySlot.values()];
  for (const id of ids) if (!keep.includes(id)) await invoke('setPluginSuspended', id, true);
  const before = await sample();
  assert.equal(before.pool.active, 2);
  const original = process.getSystemMemoryInfo;
  let reads = 0,
    after;
  try {
    process.getSystemMemoryInfo = () => {
      reads++;
      return { ...original(), free: 100 };
    };
    const deadline = performance.now() + 38000;
    while (performance.now() < deadline) {
      after = await sample();
      if (after.pool.migrations === 1 && after.pool.slots.length === 1) break;
      await delay(125);
    }
  } finally {
    process.getSystemMemoryInfo = original;
  }
  assert(reads > 0);
  assert.equal(after.pool.migrations, 1);
  assert.equal(after.pool.migrationFailures, 0);
  assert.equal(after.pool.slots.length, 1);
  assert.equal(after.pool.active, 2);
  let changed = 0;
  for (const id of keep) {
    const current = after.rows.get(id),
      prior = before.rows.get(id);
    const moved = prior.pool.contexts[0].slotId !== current.pool.contexts[0].slotId;
    if (moved) changed++;
    assert.equal(
      current.activation.idleDeadline,
      prior.activation.idleDeadline,
      'Migration extended the original idle deadline'
    );
    assert.equal((await command(id, 'read')) !== old.get(id), moved);
  }
  assert.equal(changed, 1);
  for (const id of ids) await invoke('disablePlugin', id);
  assert.equal((await sample()).pool.active, 0);
  fs.writeFileSync(path.join(root, 'passed'), 'ok', { flag: 'wx' });
}
if (!process.versions.electron) {
  launch(__filename, group);
  console.log('MIGRATION PASS: 2 slots to 1; idle deadline retained; no write replay');
} else {
  const electron = require('electron');
  check(electron)
    .then(() => electron.app.quit())
    .catch((error) => {
      console.error('MIGRATION FAILED', error);
      electron.app.exit(1);
    });
}
