/* eslint-disable @typescript-eslint/no-require-imports -- Node and Electron share this CommonJS benchmark. */
const assert = require('node:assert/strict');
const { processes, counters } = require('../benchmark-metrics.cjs');

function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const quantile = (p) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { n: sorted.length, median: quantile(0.5), p95: quantile(0.95), max: quantile(1) };
}

function isSlot(url) {
  return url.startsWith('data:text/html') && url.includes('gt-pool');
}

// Watch creation as well as samples: a short-lived dedicated view must not disappear
// between polls. Never log the data URL (it contains the entire broker source).
function observe(electron, shell, ids, report, samples) {
  const { app, webContents, BrowserWindow } = electron;
  const { win, invoke, delay } = shell;
  const all = () => webContents.getAllWebContents().filter((c) => !c.isDestroyed());
  const slots = () => all().filter((c) => isSlot(c.getURL()));
  const baseline = new Set(all().map((c) => c.id));
  assert.equal(slots().length, 0, 'Unexpected pre-existing pool');
  const created = [];
  const crashes = [];
  const windows = [];
  let peakLive = 0,
    peakSlots = 0,
    peakContexts = 0,
    peakWaiting = 0;
  app.on('browser-window-created', (_, window) => windows.push(window.id));
  app.on('render-process-gone', (_, contents, details) => {
    if (details.reason !== 'clean-exit') crashes.push({ id: contents.id, reason: details.reason });
  });
  app.on('web-contents-created', (_, contents) => {
    const item = {
      id: contents.id,
      type: contents.getType(),
      createdMs: performance.now(),
      slot: false,
      otherNavigation: false,
    };
    created.push(item);
    peakLive = Math.max(peakLive, created.filter((c) => c.destroyedMs === undefined).length);
    const navigate = (_, url) => {
      if (isSlot(url)) item.slot = true;
      else if (url && url !== 'about:blank') item.otherNavigation = true;
    };
    contents.on('did-navigate', navigate);
    contents.on('did-start-navigation', (event, url, _inPlace, mainFrame) => {
      if (event.isMainFrame ?? mainFrame) navigate(event, event.url ?? url);
    });
    contents.once('destroyed', () => {
      item.destroyedMs = performance.now();
    });
  });

  function inventory() {
    const extra = all().filter((c) => !baseline.has(c.id));
    for (const c of extra) {
      assert(isSlot(c.getURL()), 'Non-pool WebContents: ' + c.id);
      const item = created.find((item) => item.id === c.id);
      assert(item, 'Untracked WebContents');
      item.slot = true;
      assert(
        !BrowserWindow.getAllWindows().some((w) => w.webContents === c),
        'Pool used a dedicated BrowserWindow'
      );
    }
    assert.deepEqual(windows, [], 'Unexpected dedicated window');
    assert.deepEqual(crashes, [], 'Renderer exited abnormally');
    assert(peakLive <= 3, 'More than three simultaneous platform WebContents');
    assert(
      created.every((c) => c.slot && !c.otherNavigation),
      'Unexpected short-lived WebContents'
    );
    assert(
      all().every((c) => c.isAudioMuted()),
      'Unmuted WebContents'
    );
    return extra;
  }

  async function metrics() {
    const allRows = await invoke('listPluginRuntimeMetrics');
    // Infrastructure is only on the first row, which can be a built-in plugin.
    const infrastructure = allRows.find((row) => row.infrastructure)?.infrastructure;
    const pool = infrastructure?.pool;
    const rows = allRows.filter((row) => ids.has(row.pluginId));
    assert.equal(
      new Set(rows.map((row) => row.pluginId)).size,
      rows.length,
      'Duplicate runtime row'
    );
    assert(
      rows.every((row) => Number.isInteger(row.runtimeCount) && row.runtimeCount >= 0),
      'Missing logical runtime metrics'
    );
    const active = rows.reduce((n, row) => n + row.runtimeCount, 0);
    assert(
      active <= 48 && rows.every((row) => row.runtimeCount <= 1),
      'Logical runtime budget exceeded'
    );
    if (pool) {
      assert(pool.active <= 48 && pool.slots.length <= 3, 'Scheduler exceeded global capacity');
      assert(
        pool.slots.every((s) => s.active + s.reserved <= 16),
        'Slot exceeded capacity'
      );
      assert.equal(new Set(pool.slots.map((s) => s.id)).size, pool.slots.length);
      assert.equal(
        new Set(infrastructure.processes.map((p) => p.pid)).size,
        infrastructure.processes.length
      );
      peakWaiting = Math.max(peakWaiting, pool.waiting);
    }
    peakContexts = Math.max(peakContexts, active, pool?.active ?? 0);
    peakSlots = Math.max(peakSlots, slots().length, pool?.slots.length ?? 0);
    return { rows, active, infrastructure, pool };
  }

  async function snapshot(phase, extra = {}, count = samples) {
    const traces = [];
    let state;
    for (let i = 0; i < count; i++) {
      if (i) await delay(100);
      state = await metrics();
      const { rows, active, pool, infrastructure } = state;
      assert.equal(rows.length, ids.size, 'Expected a metrics row for every registered ID');
      const brokers = inventory();
      if (active) assert(brokers.length > 0, 'Logical workers without a pooled view');
      const contents = [win.webContents, ...brokers];
      const views = contents.map((c) => ({
        webContentsId: c.id,
        pid: c.getOSProcessId(),
        role: c === win.webContents ? 'home' : 'pool',
      }));
      const pids = new Set(views.slice(1).map((v) => v.pid));
      assert(
        [...pids].every((pid) => Number.isInteger(pid) && pid > 0),
        'Pool view without OS PID'
      );
      if (active) assert(brokers.length * 16 >= active, 'Too many workers for the measured views');
      for (const proc of infrastructure?.processes ?? []) {
        if (proc.pooled) assert(pids.has(proc.pid), 'Runtime PID missing from pooled views');
      }
      if (pool) {
        assert.equal(
          pool.slots.length,
          brokers.length,
          'Mismatch between physical and scheduler slots'
        );
        for (const slot of pool.slots) if (slot.pid) assert(pids.has(slot.pid));
      }
      const measured = processes(app.getAppMetrics(), views);
      assert.equal(
        measured.homeAndWorkers.pids.length,
        new Set(views.map((view) => view.pid)).size
      );
      const cdp = await Promise.all(contents.map(counters));
      traces.push({
        at: Date.now(),
        ...measured,
        cdp,
        active,
        waiting: pool?.waiting ?? null,
        slots: brokers.length,
        webContentsCount: all().length,
      });
    }
    const summarize = (fn) => stats(traces.map(fn));
    const { rows, infrastructure } = state;
    const runtimes = rows.map(
      ({
        pluginId,
        status,
        runtimeCount,
        processCount,
        sharedProcessCount,
        remoteSessionCount,
        remoteSessions,
        pool,
        activation,
      }) => ({
        pluginId,
        status,
        runtimeCount,
        processCount,
        sharedProcessCount,
        remoteSessionCount,
        remoteSessions,
        pool,
        leases: activation?.leases,
        activations: activation?.activationCount,
      })
    );
    report(phase, {
      ...extra,
      infrastructure,
      runtimes,
      traces,
      workingSetKiB: summarize((t) => t.homeAndWorkers.workingSetKiB),
      privateKiB: summarize((t) => t.homeAndWorkers.privateKiB),
      cpuPercent: summarize((t) => t.homeAndWorkers.cpuPercent),
      firstFrameMs: stats(
        rows.flatMap((row) => row.remoteSessions).map((session) => session.firstFrameMs)
      ),
      remoteFrameBytes: rows.flatMap((row) => row.remoteSessions).reduce((n, r) => n + r.bytes, 0),
      ...summary(),
    });
    return state;
  }
  function summary() {
    return { created, crashes, windows, peakLive, peakSlots, peakContexts, peakWaiting };
  }
  return { metrics, slots, inventory, snapshot, summary };
}

module.exports = { observe, stats, isSlot };
