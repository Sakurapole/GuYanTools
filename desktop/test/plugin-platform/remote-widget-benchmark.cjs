// After integration/build: node desktop/test/plugin-platform/remote-widget-benchmark.cjs [--stress] [--all-visible] [--output=<new directory>]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { pathToFileURL } = require('node:url');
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
  const urls = new Map();
  const fixtures = [];
  const workers = () => all().filter((c) => urls.has(c.getURL()));
  for (let i = 1; i <= (group === 'single' ? 1 : 3); i++) {
    const directory = path.join(profile, 'dashboard-' + i);
    const manifest = prepare(directory, '-' + i);
    urls.set(pathToFileURL(path.join(directory, manifest.entry.worker)).href, manifest.id);
    fixtures.push(manifest);
    await invoke('registerLocalPlugin', directory, manifest.permissions);
  }
  const metrics = async () =>
    (await invoke('listPluginRuntimeMetrics')).filter((row) =>
      fixtures.some((f) => f.id === row.pluginId)
    );
  const matching = (ids, expected) => assert.deepEqual([...ids].sort(), [...expected].sort());
  async function seed(count, plugins) {
    const input = layout(count, plugins, allVisible ? 6 : 3);
    await run((input) => window.homeLayoutApi.importLegacyLayout(input), input);
    // Home reads its active workspace on mount. A reload avoids touching Vue internals.
    const loaded = once(home, 'did-finish-load');
    home.reload();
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
    matching(
      saved,
      input.categories[0].widgets.map((w) => [w.id, w.widgetConfig.pluginId])
    );
    return saved;
  }

  const observe = async (phase, data = {}) => {
    const contents = [home, ...workers()];
    const views = contents.map((c) => ({
      webContentsId: c.id,
      pid: c.getOSProcessId(),
      role: c === home ? 'home' : urls.get(c.getURL()),
    }));
    const resources = processes(app.getAppMetrics(), views);
    report(phase, {
      ...data,
      ...resources,
      webContentsCount: all().length,
      runtimes: await metrics(),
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
  const baselineViews = new Set(all().map((c) => c.id));
  const assertViews = () => {
    const unexpected = all().filter((c) => !baselineViews.has(c.id) && !urls.has(c.getURL()));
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
      const created = [];
      const onCreated = (_event, contents) => created.push(contents.id);
      app.on('web-contents-created', onCreated);
      const begin = performance.now();
      for (const id of ids) await invoke('enablePlugin', id);
      const initial = await run(exercise, 'initial', total);
      const mountMs = performance.now() - begin;
      await delay(500);
      const idle = await run(exercise, 'idle', total);
      await observe('idle', { mountMs, initial: initial.steps[0], ...idle.steps[0] });
      const started = workers();
      matching(
        started.map((c) => urls.get(c.getURL())),
        ids
      );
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
      app.off('web-contents-created', onCreated);
      matching(
        created,
        started.map((c) => c.id)
      );
      matching(
        workers().map((c) => c.id),
        started.map((c) => c.id)
      );
      assertViews();
      const runtime = await metrics();
      for (const id of ids) {
        const row = runtime.find((r) => r.pluginId === id);
        assert.equal(row?.runtimeCount, 1, 'Expected one browser Worker per plugin');
        assert.equal(
          row.remoteSessionCount,
          saved.filter(([, pluginId]) => pluginId === id).length,
          'Session count after scrolling'
        );
      }
      for (const id of ids) await invoke('disablePlugin', id);
      await until(
        async () =>
          started.every((c) => c.isDestroyed()) &&
          !workers().length &&
          (await run(() => !document.querySelector('.remote-plugin-widget'))) &&
          (await metrics()).every((row) => row.runtimeCount === 0 && row.remoteSessionCount === 0),
        'Worker, session and Home teardown'
      );
      assertViews();
      matching(
        (await metrics()).map((row) => row.pluginId),
        fixtures.map((plugin) => plugin.id)
      );
      await observe('disabled', {
        createdWebContents: created.length,
        destroyedWorkers: started.length,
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
  assert.deepEqual(await metrics(), []);
  assert.equal(workers().length, 0);
  assert(!win.isFocused());
  assert.deepEqual(crashes, []);
  report('complete', { counts });
  fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
}

benchmark()
  .then(() => app.quit())
  .catch((error) => {
    report('failure', { error: error.stack, views: all().map((c) => [c.id, c.getURL()]) });
    process.exitCode = 1;
    app.quit();
  });
