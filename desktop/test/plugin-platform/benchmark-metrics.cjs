const assert = require('node:assert/strict');

// app.getAppMetrics reports memory in KiB, including the Windows-only privateBytes field.
// Multiple WebContents can share a PID. Never add a process twice or substitute RSS.
function processes(metrics, views) {
  const byPid = new Map(
    metrics.map(({ pid, type, memory, cpu, creationTime, sandboxed }) => [
      pid,
      {
        pid,
        type,
        creationTime,
        sandboxed,
        workingSetKiB: memory.workingSetSize,
        privateBytes: memory.privateBytes ?? null,
        cpuPercent: cpu.percentCPUUsage,
      },
    ])
  );
  const app = [...byPid.values()];
  const homeAndWorkers = [...new Set(views.map((v) => v.pid))].map((pid) => {
    assert(byPid.has(pid), 'Missing Electron metrics for renderer PID ' + pid);
    return byPid.get(pid);
  });
  function sum(rows) {
    const total = (key) =>
      rows.every((row) => Number.isFinite(row[key]))
        ? rows.reduce((n, row) => n + row[key], 0)
        : null;
    return {
      pids: rows.map((row) => row.pid),
      workingSetKiB: total('workingSetKiB'),
      privateKiB: total('privateBytes'),
      cpuPercent: total('cpuPercent'),
    };
  }
  return {
    views,
    processes: app,
    homeAndWorkers: sum(homeAndWorkers),
    app: sum(app),
    main: sum(app.filter((p) => p.type === 'Browser')),
    gpu: sum(app.filter((p) => p.type === 'GPU')),
  };
}

async function counters(contents) {
  const client = contents.debugger;
  client.attach();
  try {
    const { usedSize } = await client.sendCommand('Runtime.getHeapUsage');
    const dom = await client.sendCommand('Memory.getDOMCounters');
    return { webContentsId: contents.id, heapUsedBytes: usedSize, ...dom };
  } finally {
    if (client.isAttached()) client.detach();
  }
}

module.exports = { processes, counters };
