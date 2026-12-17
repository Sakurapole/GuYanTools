/* eslint-disable @typescript-eslint/no-require-imports -- Offline report processor */
// node runtime-pool-summary.cjs <pool-report.jsonl> [...] > results.json
// Allowlist fields instead of retaining trace payloads, machine paths, PIDs or command inputs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const runs = [];
let environment;
const rounded = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const stats = (values) => {
  const ordered = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!ordered.length) return undefined;
  const at = (p) => rounded(ordered[Math.ceil(ordered.length * p) - 1]);
  return { n: ordered.length, median: at(0.5), p95: at(0.95), max: at(1) };
};
function sample(row) {
  const traces = row.traces;
  const heaps = traces.map((trace) =>
    trace.cdp?.every((c) => Number.isFinite(c.heapUsedBytes))
      ? trace.cdp.reduce((s, c) => s + c.heapUsedBytes, 0) / 1048576
      : undefined
  );
  return {
    phase: row.phase,
    visible: row.initial?.visible,
    active: traces[0].active,
    waiting: traces[0].waiting,
    homeAndBrokerPids: Math.max(...traces.map((t) => t.homeAndWorkers.pids.length)),
    privateMiB: stats(traces.map((t) => t.homeAndWorkers.privateKiB / 1024)),
    workingSetMiB: stats(traces.map((t) => t.homeAndWorkers.workingSetKiB / 1024)),
    wholeAppPrivateMiB: stats(traces.map((t) => t.app.privateKiB / 1024)),
    cpuPercent: stats(traces.map((t) => t.homeAndWorkers.cpuPercent)),
    heapMiB: stats(heaps),
    firstFrameMs: row.firstFrameMs?.n ? row.firstFrameMs : undefined,
    frameBytes: row.remoteFrameBytes,
    inputMs: row.inputMs,
    layoutToFirstScreenMs: row.layoutToFirstScreenMs
      ? rounded(row.layoutToFirstScreenMs)
      : undefined,
    elapsedIdleMs: rounded(row.elapsedIdleMs) ?? undefined,
    elapsedFromShutdownMs: rounded(row.elapsedFromShutdownMs) ?? undefined,
  };
}
for (const file of process.argv.slice(2)) {
  const rows = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
  const groups = Map.groupBy(rows, (x) => x.count + ':' + x.round);
  for (const entries of groups.values()) {
    const [env] = entries;
    const {
      os,
      cpu,
      ramBytes,
      electron,
      chrome,
      desktop,
      buildSha256,
      workerSha256,
      cohort,
      offline,
      contentSize,
      devicePixelRatio,
      maxSlots,
      capacity,
      cdpScope,
      queueWaitScope,
    } = env;
    const common = {
      os,
      cpu,
      ramBytes,
      electron,
      chrome,
      desktop,
      buildSha256,
      workerSha256,
      cohort,
      offline,
      contentSize,
      devicePixelRatio,
      maxSlots,
      capacity,
      cdpScope,
      queueWaitScope,
    };
    if (!environment) environment = common;
    assert.deepEqual(common, environment, 'Mixed builds or machine configurations');
    const end = entries.at(-1);
    assert.equal(env.phase, 'environment');
    assert.equal(end.phase, 'complete');
    assert.equal(end.registeredIds, env.count);
    assert.equal(end.verifiedIds, env.count);
    const requests = entries.find((row) => row.phase === 'requests');
    assert.equal(new Set(requests.verified).size, end.verifiedIds);
    const pressure = entries.find((row) => row.phase === 'contention-results');
    const focus = entries.filter((row) =>
      [
        'enabled-untriggered',
        'first-screen',
        'returned-top',
        'all-interacted',
        'saturated',
        'overflow-before-release',
        'overflow-drained',
        'grace-expired',
        'idle-expired',
        'offscreen-idle-expired',
        'shutdown',
        'reclaimed',
      ].includes(row.phase)
    );
    runs.push({
      time: env.at,
      round: env.round,
      workload: env.load,
      registeredIds: env.count,
      instances: env.instances,
      allVisible: env.allVisible,
      zoom: entries.find(row=>row.phase==='first-screen')?.zoom??env.zoom,
      lifecycle:env.lifecycle,
      reclaim: env.reclaim,
      verifiedIds: end.verifiedIds,
      slotsPeak: end.peakSlots,
      contextsPeak: end.peakContexts,
      waitingPeak: end.peakWaiting,
      rendererExits: end.crashes.length,
      remainingSlots: end.remainingIdleSlots,
      requests: requests.totals,
      commandMs: stats(requests.requests.map((r) => r.elapsedMs)),
      contention: pressure
        ? {
            overflow: pressure.overflow,
            queued: pressure.queued.length,
            observedQueueWaitMs: pressure.observedQueueWaitMs,
            completed: pressure.terminal.filter(([, result]) => result === 'success').length,
          }
        : undefined,
      measurements: focus.map(sample),
    });
  }
}
assert(runs.length);
console.log(JSON.stringify({ environment, runs }, null, 2));
