/* eslint-disable @typescript-eslint/no-require-imports -- Node and Electron share this CommonJS benchmark. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { layout, exercise } = require('../benchmark-home.cjs');
const { stats } = require('./observe.cjs');

const capacity = 48;
async function batches(ids, width, fn) {
  for (let i = 0; i < ids.length; i += width)
    await Promise.all(ids.slice(i, i + width).map((id) => fn(id)));
}

function workload(shell, monitor, manifests, report) {
  const { invoke, run, win, until, delay } = shell;
  const ids = manifests.map((m) => m.id);
  const challenges = new Map(ids.map((id) => [id, randomBytes(12).toString('hex')]));
  const activations = new Map();
  const retired = new Set();
  let sequence = 0;
  const requests = [];
  const verified = new Set();

  async function probe(id, action, phase) {
    const request = { seq: ++sequence, pluginId: id, action, phase, outcome: 'pending' };
    requests.push(request);
    const begin = performance.now();
    try {
      const input = action === 'write' ? { action, challenge: challenges.get(id) } : { action };
      const response = await invoke('executePluginCommand', id, id + '.probe', input);
      assert.equal(response?.accepted, true, 'Command not accepted for ' + id);
      const result = response.result;
      assert.equal(result?.pluginId, id, 'Incorrect worker identity');
      assert.equal(result.worker, true, 'Not a Web Worker');
      assert.equal(typeof result.activation, 'string');
      assert(!retired.has(result.activation), 'Suspended Worker was not terminated');
      assert(result.activation.length > 0);
      // Never put the challenge or returned storage payload into a report.
      assert(
        result.stored?.pluginId === id && result.stored.challenge === challenges.get(id),
        'Storage ownership mismatch for ' + id
      );
      if (action === 'read') verified.add(id);
      if (activations.has(id))
        assert.equal(
          result.activation,
          activations.get(id),
          'Unexpected worker replacement: ' + id
        );
      else activations.set(id, result.activation);
      request.outcome = 'success';
      return result;
    } catch (error) {
      const text = String(error?.code ?? '') + ' ' + String(error?.message ?? error);
      request.reason =
        text.match(
          /\b(?:RUNTIME_BUSY|PLUGIN_WORKER_READY_TIMEOUT|PLUGIN_COMMAND_TIMEOUT|PERMISSION_DENIED|PLUGIN_DISABLED|ISOLATION_UNAVAILABLE|STALE_CONTEXT|ERR_ASSERTION)\b/
        )?.[0] ?? 'UNEXPECTED';
      request.outcome = /TIMEOUT|wait-timeout/.test(text) ? 'expired' : 'rejected';
      throw error;
    } finally {
      request.elapsedMs = performance.now() - begin;
    }
  }

  function outcomes() {
    const totals = { success: 0, pending: 0, rejected: 0, expired: 0 };
    for (const { outcome } of requests) totals[outcome] = (totals[outcome] ?? 0) + 1;
    const latencyByPhase = Object.fromEntries(
      [...new Set(requests.map((r) => r.phase))].map((phase) => [
        phase,
        stats(requests.filter((r) => r.phase === phase).map((r) => r.elapsedMs)),
      ])
    );
    return {
      totals,
      requests,
      verified: [...verified],
      latencyByPhase,
      commandMs: stats(requests.map((r) => r.elapsedMs)),
    };
  }

  async function seed(total, columns) {
    const input = layout(total, manifests, columns);
    await run((data) => window.homeLayoutApi.importLegacyLayout(data), input);
    const loaded = once(win.webContents, 'did-finish-load');
    win.webContents.reload();
    await loaded;
    await until(
      () => run(() => !!document.querySelector('.comp-area') && !document.hidden),
      'Home reload'
    );
    const saved = await run(async () =>
      (await window.homeLayoutApi.getHomeLayout()).categories
        .flatMap((c) => c.widgets)
        .map((w) => [w.id, w.widgetConfig?.pluginId])
    );
    assert.deepEqual(
      saved.sort(),
      input.categories[0].widgets.map((w) => [w.id, w.widgetConfig.pluginId]).sort()
    );
  }

  function checkActive(state, expected) {
    assert.deepEqual(
      state.rows
        .filter((r) => r.runtimeCount === 1)
        .map((r) => r.pluginId)
        .sort(),
      [...expected].sort()
    );
    assert.equal(
      new Set(activations.values()).size,
      activations.size,
      'Shared Worker activation across subjects'
    );
    if (state.pool) {
      assert.equal(state.pool.active, expected.length);
      assert.equal(state.pool.waiting, 0);
      for (const row of state.rows.filter((r) => r.runtimeCount === 1)) {
        assert.equal(row.pool?.contexts.length, 1, 'Expected one scheduler binding per ID');
        assert(
          state.pool.slots.some((slot) => slot.id === row.pool.contexts[0].slotId),
          'Unknown pool binding'
        );
      }
    }
  }

  async function suspend(group) {
    await batches(group, 8, async (id) => {
      await invoke('setPluginSuspended', id, true);
      retired.add(activations.get(id));
      activations.delete(id);
    });
    await until(
      async () =>
        (await monitor.metrics()).rows
          .filter((r) => group.includes(r.pluginId))
          .every((r) => !r.runtimeCount && !r.pool?.contexts.length && r.status === 'suspended'),
      'suspended batch'
    );
  }

  async function dashboard(total, allVisible) {
    const home = win.webContents;
    if (allVisible) {
      home.setZoomFactor(0.25);
      await delay(400);
    }
    const start = performance.now();
    await seed(total, allVisible ? 6 : 3);
    const initial = await run(exercise, 'initial', total);
    const layoutToFirstScreenMs = performance.now() - start;
    await monitor.snapshot('first-screen', {
      initial: initial.steps[0],
      layoutToFirstScreenMs,
      zoom: home.getZoomFactor(),
      dpr: await run(() => devicePixelRatio),
    });
    if (allVisible)
      assert.equal(initial.steps[0].visible, total, 'Expected simultaneous Home cards');
    else if (total === 30)
      assert.equal(initial.steps[0].visible, 15, 'Expected 15 cards on first screen');
    const updates = await run(exercise, 'updates', total);
    const scroll = await run(exercise, 'scroll', total);
    const expected = Array.from({ length: total }, (_, i) => 'bench-' + (i + 1)).sort();
    assert.deepEqual(scroll.seen.sort(), expected);
    assert.deepEqual(scroll.updated.sort(), expected);
    assert.equal(scroll.steps.at(-1).scrollTop, 0);
    if (!allVisible && total === 30) assert(scroll.steps.some((s) => s.scrollTop > 0));
    await monitor.snapshot('returned-top', {
      ...scroll,
      updates,
      inputMs: stats([...updates.latencyMs, ...scroll.latencyMs]),
    });
    await batches(ids, 8, (id) => probe(id, 'write', 'cards'));
    // Read only after every writer has finished, so a shared KV namespace cannot pass.
    await batches(ids, 8, async (id) => {
      const result = await probe(id, 'read', 'cards');
      const own = expected.filter((name) => ids[(Number(name.slice(6)) - 1) % ids.length] === id);
      assert.deepEqual(
        result.sessions.map((s) => s.instanceId).sort(),
        own,
        'Card assigned to wrong worker'
      );
      assert(
        result.sessions.every((s) => s.completed > 0),
        'Missing real input at worker'
      );
    });
    const state = await monitor.snapshot('all-interacted', {
      registered: ids.length,
      instances: total,
    });
    checkActive(state, ids);
    assert.equal(
      state.rows.reduce((n, r) => n + r.remoteSessionCount, 0),
      total
    );
  }

  async function rotate(width) {
    for (let index = 0; index < ids.length; index += width) {
      const group = ids.slice(index, index + width);
      await batches(group, 8, (id) => probe(id, 'write', 'rotation'));
      await batches(group, 8, (id) => probe(id, 'read', 'rotation'));
      checkActive(await monitor.snapshot('rotation', { index, rotationIds: group }), group);
      await suspend(group);
      checkActive(await monitor.snapshot('rotation-suspended', { index }, 1), []);
    }
    assert.equal(verified.size, ids.length);
  }

  async function contend() {
    const residents = ids.slice(0, capacity);
    const overflow = ids.slice(capacity);
    // Re-read every previous batch after other owners have written and the first
    // activation is gone. Never infer a successful command from a registered row.
    await batches(residents, 8, (id) => probe(id, 'read', 'rewake'));
    checkActive(await monitor.snapshot('saturated'), residents);
    assert.equal(monitor.slots().length, 3, '48 workers require three slots');
    const pending = new Set(overflow);
    const queued = new Map();
    const completed = new Map();
    const begin = performance.now();
    const holders = Promise.allSettled(residents.map((id) => probe(id, 'hold', 'contention')));
    const tasks = overflow.map(async (id) => {
      try {
        await probe(id, 'read', 'overflow');
        completed.set(id, 'success');
      } catch (error) {
        const request = requests.find((r) => r.pluginId === id && r.phase === 'overflow');
        if (request.reason !== 'RUNTIME_BUSY') throw error;
        completed.set(id, request.outcome);
      } finally {
        pending.delete(id);
      }
    });
    const settled = Promise.allSettled(tasks);
    async function sampleQueue() {
      const state = await monitor.metrics();
      for (const row of state.rows) {
        if (!pending.has(row.pluginId)) continue;
        const waits = row.pool?.queue.filter((q) => q.reason === 'capacity') ?? [];
        if (waits.length || row.status === 'queued') {
          const measured = waits.length ? Math.max(...waits.map((q) => q.waitMs)) : null;
          queued.set(
            row.pluginId,
            measured == null ? null : Math.max(measured, queued.get(row.pluginId) ?? 0)
          );
        }
      }
      return state;
    }
    await until(async () => {
      const state = await sampleQueue();
      if (state.active !== capacity && pending.size === 0)
        throw Error('Overflow escaped the saturated pool');
      return (
        state.active === capacity &&
        overflow.every((id) => queued.has(id) || completed.has(id) || !pending.has(id))
      );
    }, 'visible queue or explicit busy response for each overflow ID');
    const full = await monitor.snapshot(
      'overflow-before-release',
      { overflow, queued: [...queued], completed: [...completed] },
      1
    );
    assert.equal(full.active, capacity);
    assert.equal(full.pool?.active ?? full.active, capacity);
    assert(
      ![...completed.values()].includes('success'),
      'Over-capacity activation before any release'
    );
    for (const result of await holders) if (result.status === 'rejected') throw result.reason;
    const beforeRelease = await sampleQueue();
    assert.equal(beforeRelease.active, capacity, 'Unexpected eviction while holding capacity');
    assert(
      ![...completed.values()].includes('success'),
      'Overflow admitted without releasing a peer'
    );
    const released = [];
    // Release enough residents for the first wave. For 100 IDs a second wave is
    // essential: the last four requests cannot use capacity until a peer sleeps.
    const first = residents.slice(0, Math.min(overflow.length, capacity));
    await suspend(first);
    released.push(...first);
    while (pending.size && performance.now() - begin < 15000) {
      const state = await sampleQueue();
      if (state.active === capacity && pending.size) {
        const more = [...completed]
          .filter(([id, outcome]) => outcome === 'success' && !released.includes(id))
          .slice(0, Math.min(8, pending.size))
          .map(([id]) => id);
        if (more.length) {
          await suspend(more);
          released.push(...more);
        }
      }
      await delay(50);
    }
    const results = await settled;
    report('contention-results', {
      elapsedMs: performance.now() - begin,
      capacity,
      overflow: overflow.length,
      queued: [...queued],
      observedQueueWaitMs: stats([...queued.values()]),
      terminal: [...completed],
      released,
    });
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    assert.equal(completed.size, ids.length - capacity);
    assert(
      overflow.every(
        (id) =>
          queued.has(id) || completed.get(id) === 'rejected' || completed.get(id) === 'expired'
      )
    );
    const after = await monitor.snapshot('overflow-drained');
    const remaining = [
      ...residents,
      ...overflow.filter((id) => completed.get(id) === 'success'),
    ].filter((id) => !released.includes(id));
    checkActive(after, remaining);
  }
  return { seed, dashboard, rotate, contend, outcomes };
}
module.exports = { workload, batches };
