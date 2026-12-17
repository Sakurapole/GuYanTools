/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS runner shared by Node and Electron. */
// Recovery of a single failed Worker and an orderly, unexpected loss of a test-owned broker.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch, start } = require('./benchmark-shell.cjs');
const { prepare, ids } = require('./fixtures/runtime-recovery/prepare.cjs');
const { monitor } = require('./fixtures/runtime-recovery/monitor.cjs');
const group = 'runtime-recovery';
if (!process.versions.electron) {
  launch(__filename, group);
  console.log('RECOVERY PASS: clean shutdown and profile removal');
} else {
  const electron = require('electron');
  const { app } = electron;
  const profile = process.env.GT_BENCH_ROOT;
  const test = async () => {
    const packages = prepare(app, group);
    const shell = await start(electron, profile);
    const { invoke, until, delay } = shell;
    const tracking = monitor(electron, shell, (phase, data) =>
      console.log('RECOVERY', phase, JSON.stringify(data))
    );
    for (const { directory, manifest } of packages) {
      await invoke('registerLocalPlugin', directory, manifest.permissions);
      await invoke('enablePlugin', manifest.id);
    }
    const run = async (role, op = 'inspect', payload = {}) => {
      const response = await invoke(
        'executePluginCommand',
        ids[role],
        ids[role] + '.' + op,
        payload
      );
      if (!response.accepted) throw Error('Command failed: ' + role + ' ' + op);
      return response.result;
    };
    const initial = {};
    for (const role of Object.keys(ids)) {
      const result = (initial[role] = await run(role));
      assert.equal(result.owner, ids[role]);
      assert.equal(result.boot, 1);
    }
    assert.equal(new Set(Object.values(initial).map((v) => v.nonce)).size, packages.length);
    await invoke('setPluginSuspended', ids.sleeper, true);
    const before = await tracking.read();
    const { victim, peer, control } = before.bindings;
    assert.equal(victim.slot, peer.slot);
    assert.notEqual(control.slot, peer.slot);
    assert.equal(before.bindings.sleeper.count, 0);
    await assert.rejects(run('victim', 'slow'));
    assert.equal((await run('victim')).boot, 1);
    const outstanding = async (stage) => {
      const rejected = assert.rejects(run('victim', 'write', { stage }));
      await until(async () => (await run('victim')).parked, 'write before ' + stage);
      return { rejected };
    };
    const one = await outstanding('worker');
    await Promise.all([one.rejected, assert.rejects(run('victim', 'crash'))]);
    assert.equal((await run('peer')).nonce, initial.peer.nonce);
    const recovered = await tracking.wait(
      'worker recovered',
      ({ pool, bindings }) => pool.recovery.recovered >= 1 && bindings.victim.status === 'running'
    );
    assert.equal(recovered.bindings.peer.generation, peer.generation);
    assert.notEqual(recovered.bindings.victim.generation, victim.generation);
    const next = await run('victim');
    assert.equal(next.boot, 2);
    assert.equal(next.workerWrites, 1);
    assert.equal(next.parked, false);
    tracking.checkpoint('worker');
    const two = await outstanding('host');
    const closed = tracking.closeHost(await tracking.read());
    await two.rejected;
    await Promise.all([
      invoke('disablePlugin', ids.disable),
      invoke('approvePermissions', ids.revoked, ['commands.execute']),
    ]);
    assert.equal((await run('control')).nonce, initial.control.nonce);
    const restored = await tracking.wait(
      'broker replacement',
      ({ pool, bindings }) =>
        closed() &&
        !pool.recovery.pending &&
        !pool.recovery.running &&
        bindings.victim.status === 'running' &&
        bindings.peer.status === 'running'
    );
    assert.equal(restored.bindings.sleeper.count, 0);
    assert.equal(restored.bindings.disable.count, 0);
    assert.equal(restored.bindings.revoked.count, 0);
    assert.notEqual(restored.bindings.victim.slot, victim.slot);
    assert.equal(restored.bindings.control.generation, control.generation);
    const last = await run('victim');
    assert.equal(last.boot, 3);
    assert.equal(last.workerWrites, 1);
    assert.equal(last.hostWrites, 1);
    assert.equal(last.parked, false);
    assert.equal((await run('peer')).boot, 2);
    tracking.checkpoint('broker');
    await assert.rejects(invoke('retryPluginRuntime', ids.control));
    for (let n = 1; n <= 4; n++) {
      const generation = (await tracking.read()).bindings.breaker.generation;
      await assert.rejects(run('breaker', 'crash'));
      if (n < 4)
        await tracking.wait(
          'bounded recovery ' + n,
          ({ bindings }) =>
            bindings.breaker.status === 'running' && bindings.breaker.generation > generation
        );
    }
    const quarantined = await tracking.wait(
      'quarantine',
      ({ rows }) => rows.breaker.status === 'restricted' && rows.breaker.pool?.recovery?.quarantined
    );
    assert.equal(quarantined.bindings.breaker.count, 0);
    assert.equal((await run('control')).nonce, initial.control.nonce);
    await invoke('retryPluginRuntime', ids.breaker);
    const manual = await tracking.read();
    assert.equal(manual.bindings.breaker.status, 'running');
    assert.equal(manual.bindings.breaker.count, 1);
    assert.equal((await run('victim')).hostWrites, 1);
    tracking.checkpoint('manual-retry');
    for (const role of Object.keys(ids))
      if (role !== 'disable') await invoke('disablePlugin', ids[role]);
    await delay(300);
    const end = await tracking.read();
    assert.equal(end.pool.active, 0);
    assert.equal(end.pool.waiting, 0);
    tracking.checkViews();
    tracking.checkpoint('shutdown');
    fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
  };
  test()
    .then(() => app.quit())
    .catch((error) => {
      console.error('RECOVERY FAILED', error);
      app.exit(1);
    });
}
