// After integration/build: node desktop/test/plugin-platform/remote-widget-benchmark.cjs [--stress] [--all-visible] [--output=<new directory>]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { isSlot } = require('./pool-fixture/observe.cjs');
const { launch, start, entry } = require('./benchmark-shell.cjs');
const { exercise, layout } = require('./benchmark-home.cjs');
const { processes, counters } = require('./benchmark-metrics.cjs');
const prepare = require('../../../examples/remote-dashboard/prepare.cjs');
const allVisible = process.argv.includes('--all-visible');
const counts = allVisible ? [50] : [1, 2, 10, 20, 50];
const stress = process.argv.includes('--stress');

if (!process.versions.electron) {
  const directory = process.argv
    .slice(2)
    .find((arg) => arg.startsWith('--output='))
    ?.slice(9);
  const output = directory ? path.resolve(directory) : '';
  if (output) fs.mkdirSync(output);
  for (const group of ['single', 'several']) launch(__filename, group, output);
  console.log('REMOTE_BENCH PASS both groups and temporary profile cleanup');
  return;
}

const electron = require('electron');
const { app, webContents } = electron;
const { GT_BENCH_ROOT: profile, GT_BENCH_GROUP: group, GT_BENCH_OUTPUT: output } = process.env;
const all = () => webContents.getAllWebContents().filter((c) => !c.isDestroyed());
let total = 0,
  iteration = 0;
function report(phase, data) {
  const line = JSON.stringify({
    at: new Date().toISOString(),
    group,
    total,
    iteration,
    phase,
    ...data,
  });
  console.log('REMOTE_BENCH ' + line);
  if (output) fs.appendFileSync(path.join(output, 'report.jsonl'), line + '\n');
}

async function benchmark() {
  assert(['single', 'several'].includes(group), 'Launch with Node');
  const { win, run, invoke, until, delay } = await start(electron, profile);
  const home = win.webContents;
  const crashes = [];
  app.on('render-process-gone', (_event, contents, details) => {
    if (details.reason !== 'clean-exit') {
      const issue = { webContentsId: contents.id, reason: details.reason };
      crashes.push(issue);
      report('renderer-exit', issue);
    }
  });
  const slots = () => all().filter((c) => isSlot(c.getURL()));
  const fixtures = [];
  for (let i = 1; i <= (group === 'single' ? 1 : 3); i++) {
    const directory = path.join(profile, 'dashboard-' + i);
    const manifest = prepare(directory, '-' + i);
    assert.match(manifest.workerSha256, /^[a-f0-9]{64}$/);
    fixtures.push({ ...manifest, directory });
  }
  const fixtureIds = new Set(fixtures.map((f) => f.id));
  assert.equal(fixtureIds.size, fixtures.length);
  fs.writeFileSync(
    path.join(profile, 'approved-cohorts.json'),
    JSON.stringify(fixtures.map(({ id, workerSha256 }) => ({
      pluginId: id, sha256: workerSha256, cohort: 'test',
    }))),
    { flag: 'wx' }
  );
  for (const { id, directory, permissions } of fixtures) {
    const record = await invoke('registerLocalPlugin', directory, permissions);
    assert.equal(record.manifest.id, id);
    assert.equal(record.manifest.workerRuntime, 'pooled');
  }
  async function metrics() {
    const rows = await invoke('listPluginRuntimeMetrics');
    // Global pool metrics may be attached to an unrelated built-in row.
    const pool = rows.find((row) => row.infrastructure)?.infrastructure.pool;
    const runtimes = rows.filter((row) => fixtureIds.has(row.pluginId));
    return { pool, runtimes };
  }
  const matching = (ids, expected) => assert.deepEqual([...ids].sort(), [...expected].sort());
  async function seed(count, plugins) {
    const input = layout(count, plugins, allVisible ? 6 : 3);
    // Only the active category of the isolated benchmark profile participates.
    const categoryId = await run(async ({ widgets, ...category }) => {
      const api = window.homeLayoutApi;
      const current = (await api.getHomeLayout()).categories[0] ?? await api.createCategory(category);
      for (const widget of current.widgets ?? []) await api.deleteWidget(widget.id);
      for (const widget of widgets) await api.createWidget({ ...widget, categoryId: current.id });
      return current.id;
    }, input.categories[0]);
    // Home reads its active workspace on mount. A reload avoids touching Vue internals.
    const loaded = once(home, 'did-finish-load');
    home.reload();
    await loaded;
    await until(
      () => run(() => !!document.querySelector('.comp-area') && !document.hidden),
      'Home reload'
    );
    const saved = await run(async (id) =>
      (await window.homeLayoutApi.getHomeLayout()).categories
        .find((category) => category.id === id).widgets
        .map((w) => [w.id, w.widgetConfig?.pluginId]), categoryId
    );
    matching(
      saved,
      input.categories[0].widgets.map((w) => [w.id, w.widgetConfig.pluginId])
    );
    return saved;
  }

  const observe = async (phase, data = {}) => {
    const contents = [home, ...slots()];
    const views = contents.map((c) => ({
      webContentsId: c.id,
      pid: c.getOSProcessId(),
      role: c === home ? 'home' : 'pool',
    }));
    const resources = processes(app.getAppMetrics(), views);
    report(phase, {
      ...data,
      ...resources,
      webContentsCount: all().length,
      ...(await metrics()),
      cdp: await Promise.all(contents.map(counters)),
    });
  };
  const measure = async (action) => {
    const begin = performance.now();
    const result = await run(exercise, action, total);
    const elapsedMs = performance.now() - begin;
    const sorted = [...result.latencyMs].sort((a, b) => a - b);
    await observe(action, {
      ...result,
      elapsedMs,
      inputP95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    });
    return result;
  };

  if (allVisible) {
    // Separately measure 50 simultaneous DOM surfaces without mutating display settings.
    home.setZoomFactor(0.25);
    await delay(400);
  }
  report('environment', {
    allVisible,
    os: [os.platform(), os.release(), os.arch()],
    cpu: os.cpus()[0]?.model,
    ramBytes: os.totalmem(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    desktop: require('../../package.json').version,
    buildSha256: require('node:crypto')
      .createHash('sha256')
      .update(fs.readFileSync(entry))
      .digest('hex'),
    contentSize: win.getContentSize(),
    zoom: home.getZoomFactor(),
    devicePixelRatio: await run(() => devicePixelRatio),
    stress,
    privateBytesUnit: 'KiB',
    fullPage: false,
  });
  await seed(0, fixtures);
  await delay(600);
  await observe('baseline');
  assert.equal(slots().length, 0);
  const created = [];
  app.on('web-contents-created', (_, contents) => created.push(contents.id));
  const baselineViews = new Set(all().map((c) => c.id));
  const assertViews = () => {
    const unexpected = all().filter((c) => !baselineViews.has(c.id) && !isSlot(c.getURL()));
    // The same warm broker serves subsequent rounds. Count transient views too.
    assert(created.length <= 1, 'Unexpected additional WebContents: ' + created);
    assert.deepEqual(
      unexpected.map((c) => [c.id, c.getURL()]),
      [],
      'Unexpected additional WebContents'
    );
    assert(
      all().every((c) => c.isAudioMuted()),
      'Unmuted WebContents'
    );
  };

  for (total of counts) {
    const active = fixtures.slice(0, Math.min(total, fixtures.length));
    const ids = active.map((plugin) => plugin.id);
    const saved = await seed(total, active);
    const expected = saved.map(([id]) => id);
    // Keep the same renderer and storage across stress cycles so reload cannot mask leaks.
    const rounds = stress && total === 2 ? 20 : 0;
    for (iteration = 0; iteration <= rounds; iteration++) {
      const before = created.length;
      const begin = performance.now();
      for (const id of ids) await invoke('enablePlugin', id);
      const initial = await run(exercise, 'initial', total);
      const mountMs = performance.now() - begin;
      await delay(500);
      const idle = await run(exercise, 'idle', total);
      await observe('idle', { mountMs, initial: initial.steps[0], ...idle.steps[0] });
      const [broker] = slots();
      assert(broker, 'Missing pool host');
      assert.deepEqual(created, [broker.id]);
      assertViews();
      if (output && !iteration) {
        const shot = await home.capturePage();
        assert(!shot.isEmpty());
        fs.writeFileSync(path.join(output, group + '-' + total + '.png'), shot.toPNG());
      }
      await measure('updates');
      const scroll = await measure('scroll');
      matching(scroll.seen, expected);
      matching(scroll.updated, expected);
      if (allVisible) assert.equal(idle.steps[0].visible, total, 'Expected 50 simultaneous cards');
      if (total === 50 && !allVisible)
        assert(
          scroll.steps.some((s) => s.scrollTop > 0 && s.visible < total),
          'Expected real offscreen cards'
        );
      assertViews();
      assert.deepEqual(slots().map((c) => c.id), [broker.id]);
      const { pool, runtimes } = await metrics();
      assert.equal(pool.slots.length, 1);
      const [slot] = pool.slots;
      assert.equal(slot.pid, broker.getOSProcessId());
      assert.equal(slot.active, ids.length);
      assert.equal(slot.pluginCount, ids.length);
      matching(runtimes.map((row) => row.pluginId), fixtureIds);
      for (const row of runtimes) {
        const owned = saved.filter(([, id]) => id === row.pluginId).map(([key]) => key);
        const active = owned.length > 0;
        assert.equal(row.runtimeCount, active ? 1 : 0, row.pluginId);
        assert.deepEqual(row.pool?.contexts.map((c) => c.slotId) ?? [], active ? [slot.id] : []);
        assert.equal(row.remoteSessionCount, owned.length, row.pluginId);
        // Only the first 32 sessions are detailed; exercise() checks every DOM counter.
        assert.equal(row.remoteSessions.length, Math.min(owned.length, 32));
        for (const session of row.remoteSessions) {
          assert(owned.includes(session.instanceId), 'Wrong owner: ' + session.instanceId);
          assert(session.snapshots > 0 && session.patches > 0, session.instanceId);
        }
      }
      for (const id of ids) await invoke('disablePlugin', id);
      await until(async () => {
        const { pool, runtimes } = await metrics();
        matching(runtimes.map((row) => row.pluginId), fixtureIds);
        return pool.active === 0 && pool.waiting === 0 &&
          pool.slots.every((s) => !s.active && !s.reserved && !s.pluginCount) &&
          runtimes.every((row) => row.status === 'disabled' && row.runtimeCount === 0 &&
            row.remoteSessionCount === 0 && !row.activation?.leases &&
            !row.pool?.contexts.length && !row.pool?.queue.length) &&
          (await run(() => !document.querySelector('.remote-plugin-widget')));
      }, 'Logical workers, sessions and Home teardown');
      assertViews();
      await observe('disabled', {
        createdWebContents: created.length - before,
        warmSlots: slots().length,
      });
      // Natural samples above are not comparable for retained objects until collection.
      // Keep this optional diagnostic separate from all timing and memory measurements.
      if (rounds && (iteration === 0 || iteration === rounds)) {
        const client = home.debugger;
        client.attach();
        try {
          await client.sendCommand('HeapProfiler.collectGarbage');
        } finally {
          client.detach();
        }
        await observe('retained');
      }
    }
    iteration = 0;
    await seed(0, fixtures);
    assertViews();
    await observe('empty', { stored: 0 });
  }
  for (const { id } of fixtures) await invoke('uninstallPlugin', id);
  assert.deepEqual((await metrics()).runtimes, []);
  assertViews();
  assert(!win.isFocused());
  assert.deepEqual(crashes, []);
  report('complete', { counts });
  fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
}

benchmark()
  .then(() => app.quit())
  .catch((error) => {
    report('failure', { error: error.stack, views: all().map((c) => [c.id, isSlot(c.getURL()) ? 'pool' : c.getURL()]) });
    process.exitCode = 1;
    app.quit();
  });
