/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS integration fixture. */
const assert = require('node:assert/strict');
const { isSlot } = require('../../pool-fixture/observe.cjs');
const { ids } = require('./prepare.cjs');

function monitor(electron, shell, report) {
  const { app, webContents, BrowserWindow } = electron;
  const { invoke, win, delay } = shell;
  const all = () => webContents.getAllWebContents().filter((c) => !c.isDestroyed());
  const hosts = () => all().filter((c) => isSlot(c.getURL()));
  const baseline = new Set(all().map((c) => c.id));
  const created = [],
    gone = [],
    windows = [];
  let peak = 0,
    peakRecovery = 0,
    last,
    signature,
    target;
  const observations = [];
  assert.equal(hosts().length, 0, 'Expected a fresh isolated shell');
  app.on('browser-window-created', (_, window) => windows.push(window.id));
  app.on('web-contents-created', (_, wc) => {
    const item = { id: wc.id, slot: false, other: false, destroyed: false };
    created.push(item);
    const navigation = (url) => {
      if (isSlot(url)) item.slot = true;
      else if (url && url !== 'about:blank') item.other = true;
    };
    wc.on('did-start-navigation', (event, url, _inPlace, main) => {
      if (event.isMainFrame ?? main) navigation(event.url ?? url);
    });
    wc.on('did-navigate', (_, url) => navigation(url));
    wc.once('destroyed', () => {
      item.destroyed = true;
    });
    peak = Math.max(peak, created.filter((c) => !c.destroyed).length);
  });
  app.on('render-process-gone', (_, wc, details) => {
    if (details.reason !== 'clean-exit') gone.push({ id: wc.id, reason: details.reason });
  });

  async function read() {
    const allRows = await invoke('listPluginRuntimeMetrics');
    const infra = allRows.find((r) => r.infrastructure)?.infrastructure;
    const pool = infra?.pool;
    assert(pool, 'T21 requires infrastructure.pool from listPluginRuntimeMetrics');
    const rows = {};
    for (const [role, id] of Object.entries(ids)) {
      const row = allRows.find((r) => r.pluginId === id);
      assert(row, 'Missing metrics for ' + role);
      assert(
        row.runtimeCount <= 1 && (row.pool?.contexts.length ?? 0) <= 1,
        'Duplicate active generation: ' + role
      );
      assert(!JSON.stringify(row).includes('T21_PRIVATE_'), 'Command payload in diagnostics');
      rows[role] = row;
    }
    assert(pool.slots.length <= 3 && pool.slots.every((s) => s.active + s.reserved <= 16));
    assert.equal(new Set(infra.processes.map((p) => p.pid)).size, infra.processes.length);
    assert(pool.recovery.running <= 2, 'Recovery exceeded concurrency cap');
    peakRecovery = Math.max(peakRecovery, pool.recovery.running);
    const bindings = Object.fromEntries(
      Object.entries(rows).map(([role, row]) => {
        const context = row.pool?.contexts[0];
        const slot = pool.slots.find((slot) => slot.id === context?.slotId);
        return [
          role,
          {
            status: row.status,
            count: row.runtimeCount,
            generation: context?.generation,
            slot: context?.slotId,
            pid: slot?.pid,
            leases: row.activation?.leases,
            starts: row.activation?.activationCount,
          },
        ];
      })
    );
    const state = {
      bindings,
      workers: pool.workerFailures,
      hosts: pool.slotFailures,
      running: pool.recovery.running,
      pending: pool.recovery.pending,
      recovered: pool.recovery.recovered,
      quarantined: pool.recovery.quarantined,
    };
    const key = JSON.stringify(state);
    if (key !== signature) {
      signature = key;
      observations.push({ at: Math.round(performance.now()), ...state });
    }
    last = { rows, pool, bindings };
    return last;
  }

  async function wait(label, accept, ms = 12000) {
    const until = performance.now() + ms;
    do {
      const state = await read();
      if (accept(state)) return state;
      await delay(35);
    } while (performance.now() < until);
    throw Error('Timed out waiting for ' + label);
  }

  function checkViews() {
    assert.deepEqual(windows, [], 'Unexpected browser window');
    assert(peak <= 3, 'Physical slot budget exceeded');
    assert(!win.isFocused() && all().every((c) => c.isAudioMuted()));
    for (const wc of all().filter((c) => !baseline.has(c.id))) {
      assert(isSlot(wc.getURL()), 'Unexpected dedicated WebContents');
      assert(!BrowserWindow.getAllWindows().some((w) => w.webContents === wc));
      const item = created.find((c) => c.id === wc.id);
      assert(item, 'Untracked broker');
      item.slot = true;
    }
    assert(
      created.every((c) => c.slot && !c.other),
      'Unexpected transient view'
    );
    assert(gone.every((e) => e.id === target?.id) && gone.length <= 1, 'Unrelated renderer failed');
  }

  // No guessed PID, API patching, fabricated IPC, or process-wide kill. Only a
  // freshly created isolated broker with an exclusive renderer can be targeted.
  function closeHost(state) {
    const { victim, peer, control } = state.bindings;
    const pid = victim.pid;
    assert(!target && Number.isInteger(pid) && pid > 0 && peer.pid === pid);
    assert(
      control.pid &&
        control.pid !== pid &&
        win.webContents.getOSProcessId() !== pid &&
        process.pid !== pid
    );
    const matches = all().filter((c) => c.getOSProcessId() === pid);
    assert.equal(matches.length, 1, 'Target PID is not exclusive to the affected broker');
    const [wc] = matches;
    assert(
      !baseline.has(wc.id) && isSlot(wc.getURL()) && created.some((c) => c.id === wc.id && c.slot)
    );
    assert.equal(state.pool.slots.filter((s) => s.pid === pid).length, 1);
    assert.equal(state.pool.slots.find((s) => s.id === victim.slot)?.phase, 'ready');
    assert(
      app.getAppMetrics().some((m) => m.pid === pid && m.type === 'Tab'),
      'Not a broker renderer'
    );
    target = { id: wc.id, pid, slot: victim.slot, exited: false };
    // Dispose the test-owned view. This exercises the destroyed event, not a process crash.
    wc.once('destroyed', () => {
      target.exited = true;
    });
    wc.close();
    return () => target.exited && wc.isDestroyed() && !all().some((c) => c.id === target.id);
  }

  function checkpoint(phase, extra = {}) {
    report(phase, {
      ...extra,
      created,
      windows,
      gone,
      target,
      peak,
      peakRecovery,
      observations: observations.splice(0),
      pool: last?.pool,
    });
  }
  return { read, wait, checkViews, checkpoint, closeHost, hosts };
}
module.exports = { monitor };
