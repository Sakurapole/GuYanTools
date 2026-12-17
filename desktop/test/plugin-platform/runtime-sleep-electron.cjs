// Run with Node against an already-built desktop. The shell owns the isolated temp profile.
// node desktop/test/plugin-platform/runtime-sleep-electron.cjs [--idle-ms=5000]
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS entry shared by Node and Electron. */
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, start } = require('./benchmark-shell.cjs');
const { layout } = require('./benchmark-home.cjs');

const group = 'runtime-sleep';
// Electron prepends Chromium switches to argv. Only Node parses user options.
const args = process.versions.electron ? [] : process.argv.slice(2);
assert(
  args.length === 0 || (args.length === 1 && /^--idle-ms=\d+$/.test(args[0])),
  'Usage: node desktop/test/plugin-platform/runtime-sleep-electron.cjs [--idle-ms=5000]'
);
const idleMs = process.versions.electron
  ? Number(process.env.GT_BENCH_GROUP?.split(':')[1])
  : args.length
    ? Number(args[0].split('=')[1])
    : 60000;
const runGroup = group + ':' + idleMs;
assert(
  Number.isInteger(idleMs) && idleMs >= 5000 && idleMs <= 60000,
  'idle-ms must be 5000..60000'
);
if (!process.versions.electron) {
  launch(__filename, runGroup, '');
  console.log('RUNTIME_SLEEP PASS: checks completed and isolated profile removed');
  return;
}
const electron = require('electron');
const { app, webContents } = electron;
/* eslint-enable @typescript-eslint/no-require-imports */
const profile = process.env.GT_BENCH_ROOT;

// Serialized as a standalone ES module, with no shell imports or ambient plugin API.
// Both approved subjects intentionally use the same global and storage keys.
async function activate(api, context, signal) {
  signal.throwIfAborted();
  if (
    typeof WorkerGlobalScope === 'undefined' ||
    !(self instanceof WorkerGlobalScope) ||
    typeof document !== 'undefined' ||
    typeof process !== 'undefined' ||
    typeof require !== 'undefined'
  )
    throw Error('EXPECTED_ISOLATED_WEB_WORKER');
  if (globalThis.__sleepOwner !== undefined) throw Error('WORKER_GLOBAL_REUSED');
  globalThis.__sleepOwner = context.pluginId;
  const live = context.pluginId.endsWith('-live');
  const storeKey = 'lifecycle.probe';
  const saved = await api.storage.get(storeKey);
  if (saved && saved.owner !== context.pluginId) throw Error('STORAGE_OWNER_MISMATCH');
  const state = {
    owner: context.pluginId,
    generation: (saved?.generation ?? 0) + 1,
    counts: saved?.counts ?? {},
  };
  await api.storage.set(storeKey, state);
  signal.throwIfAborted();
  const sessions = new Map();
  let chain = Promise.resolve();
  const base = state.generation * 100;
  async function paint(card) {
    if (!card.visible || signal.aborted || sessions.get(card.sessionId) !== card) return;
    const { instanceId, sessionId } = card;
    await api.remoteUI.send({
      type: 'snapshot',
      sessionId,
      revision: ++card.revision,
      css: '.sleep-card { display:grid; gap:4px; font:inherit; } button { min-height:24px; }',
      root: {
        id: 1,
        tag: 'div',
        props: {
          class: 'sleep-card',
          'data-restorable': !live,
          'data-update-mode': live ? 'live' : 'static',
        },
        children: [
          { id: 2, tag: 'small', text: instanceId },
          { id: 3, tag: 'span', text: state.generation + ':' + (state.counts[instanceId] ?? 0) },
          {
            id: base + 4,
            tag: 'button',
            text: 'Increment',
            props: { 'data-action-key': 'increment' },
            events: { click: base + 11 },
          },
          {
            id: base + 5,
            tag: 'button',
            text: 'Changing action',
            props: { 'data-action-key': 'alternate-' + state.generation },
            events: { click: base + 12 },
          },
        ],
      },
    });
  }
  async function receive(msg) {
    if (signal.aborted) return;
    const { type, sessionId } = msg;
    if (type === 'mount') {
      if (msg.pluginId !== context.pluginId || msg.widgetId !== 'panel' || sessions.has(sessionId))
        throw Error('INVALID_MOUNT');
      const card = {
        sessionId,
        instanceId: msg.instanceId,
        visible: msg.visible,
        revision: 0,
        ack: 0,
      };
      sessions.set(sessionId, card);
      return paint(card);
    }
    const card = sessions.get(sessionId);
    if (!card) return;
    if (type === 'dispose') {
      sessions.delete(sessionId);
      return;
    }
    if (type === 'ack') {
      card.ack = msg.revision;
      return;
    }
    if (type === 'visibility') {
      const show = !card.visible && msg.visible;
      card.visible = msg.visible;
      if (show) await paint(card);
    } else if (type === 'resync') await paint(card);
    else if (type === 'event') {
      const action = msg.bindingId - base;
      if (
        !card.visible ||
        !card.ack ||
        msg.name !== 'click' ||
        ![11, 12].includes(action) ||
        msg.nodeId !== base + action - 7 ||
        globalThis.__sleepOwner !== context.pluginId
      )
        throw Error('STALE_OR_UNACKNOWLEDGED_EVENT');
      // Do not deduplicate in the fixture: duplicated delivery must be observable.
      state.counts[card.instanceId] =
        (state.counts[card.instanceId] ?? 0) + (action === 11 ? 1 : 100);
      await api.storage.set(storeKey, state);
      await paint(card);
    }
  }
  const off = api.remoteUI.onMessage((msg) => {
    chain = chain
      .then(() => receive(msg))
      .catch(async () => {
        if (!signal.aborted && sessions.has(msg.sessionId))
          await api.remoteUI
            .send({ type: 'error', sessionId: msg.sessionId, message: 'LIFECYCLE_FIXTURE_FAILED' })
            .catch(() => {});
      });
  });
  signal.addEventListener(
    'abort',
    () => {
      off();
      sessions.clear();
    },
    { once: true }
  );
  await api.lifecycle.ready();
}

function prepare() {
  assert(
    !app.isPackaged && profile && process.env.GT_BENCH_GROUP === runGroup,
    'Use the Node launcher'
  );
  assert.equal(profile, process.env.GUYANTOOLS_USER_DATA);
  assert.equal(app.commandLine.getSwitchValue('user-data-dir'), profile);
  const root = fs.realpathSync(profile);
  assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(root), /^gt-remote-bench-[a-zA-Z0-9]+$/);
  assert(!fs.lstatSync(profile).isSymbolicLink());
  const write = (file, data) => fs.writeFileSync(file, data, { flag: 'wx' });
  const json = (file, data) => write(file, JSON.stringify(data, null, 2) + '\n');
  const bytes = Buffer.from('export ' + activate.toString() + '\n', 'utf8');
  const approvals = [];
  const fixtures = ['static', 'live', 'unapproved'].map((name) => {
    const id = 'guyantools.sleep-' + name;
    const manifest = {
      schemaVersion: '1.1',
      id,
      name: 'guyantools-sleep-' + name,
      displayName: 'Lifecycle ' + name,
      version: '0.1.0',
      description: 'Offline Worker lifecycle fixture',
      pluginApiVersion: '1.0.0',
      uiApiVersion: '1.0.0',
      hostVersionRange: '>=1.2.0',
      trustLevel: 'sandboxed',
      runtime: 'worker',
      workerRuntime: 'pooled',
      executionApiVersion: 1,
      entry: { worker: 'dist/worker.js' },
      permissions: ['ui.contribute', 'storage.self'],
      capabilities: [],
      activationEvents: ['onWidgetVisible:panel'],
      idleTimeoutMs: idleMs,
      contributes: {
        widgets: [
          {
            id: 'panel',
            title: 'Lifecycle ' + name,
            target: 'home',
            render: 'remote',
            remoteUiVersion: 1,
            entry: 'dist/worker.js',
            layout: 'fixed',
            size: { colSpan: 3, rowSpan: 2 },
          },
        ],
      },
    };
    const directory = path.join(root, id);
    fs.mkdirSync(directory);
    fs.mkdirSync(path.join(directory, 'dist'));
    json(path.join(directory, 'guyantools.plugin.json'), manifest);
    const file = path.join(directory, manifest.entry.worker);
    write(file, bytes);
    const sha256 = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    json(path.join(directory, 'dist/worker.bundle.json'), {
      executionApiVersion: 1,
      workerSha256: sha256,
      assets: {},
      widgets: { panel: manifest.entry.worker },
    });
    if (name !== 'unapproved') approvals.push({ pluginId: manifest.id, sha256, cohort: 'test' });
    return { id, directory, manifest };
  });
  // The desktop reads host policy during startup, not after registerLocalPlugin.
  json(path.join(profile, 'approved-cohorts.json'), approvals);
  return fixtures;
}

// This function runs in the Home renderer. Keep actual references so an identical-looking
// replacement DOM or a different logical session cannot pass as a frozen surface.
function installProbe() {
  const viewport = document
    .querySelector('.comp-area')
    .closest('.comp-area-viewport')
    .shadowRoot.querySelector('[part=viewport]');
  const refs = new Map();
  const sessions = new Map();
  const errors = [];
  const off = window.pluginHostApi.onRemoteWidgetFrame((frame) => {
    if (frame.type === 'error') {
      errors.push('frame-error');
      return;
    }
    if (frame.type !== 'snapshot') return;
    const id = frame.root.children?.find((n) => n.tag === 'small')?.text;
    if (!id) return;
    const previous = sessions.get(id);
    if (previous && previous !== frame.sessionId) errors.push('replaced:' + id);
    sessions.set(id, frame.sessionId);
  });
  function card(id) {
    const host = [...document.querySelectorAll('.remote-plugin-widget')].find(
      (el) => el.shadowRoot?.querySelector('small')?.textContent === id
    );
    if (!host) return;
    const root = host.shadowRoot.querySelector('.sleep-card');
    const buttons = [...root.querySelectorAll('button')];
    if (!refs.has(id)) refs.set(id, { host, root });
    const ref = refs.get(id);
    const rect = host.getBoundingClientRect();
    const clip = viewport.getBoundingClientRect();
    return {
      id,
      host,
      buttons,
      root,
      same: ref.host === host && ref.root === root,
      inView:
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > clip.top &&
        rect.top < clip.bottom &&
        rect.right > clip.left &&
        rect.left < clip.right &&
        host.checkVisibility({ visibilityProperty: true }),
      value: root.querySelector('span').textContent,
      connection: host.dataset.connection,
    };
  }
  window.sleepProbe = {
    read(ids) {
      if (errors.length) throw Error('Surface failures: ' + errors.join(','));
      return ids.map((id) => {
        const c = card(id);
        if (!c) return null;
        return {
          same: c.same,
          inView: c.inView,
          value: c.value,
          connection: c.connection,
          tracked: sessions.has(id),
        };
      });
    },
    click(ids, alternate) {
      for (const id of ids) {
        const c = card(id);
        const button = c?.buttons[alternate ? 1 : 0];
        if (
          !c?.inView ||
          !button?.getBoundingClientRect().width ||
          button.disabled ||
          c.host.inert ||
          !button.dataset.actionKey
        )
          throw Error('Unavailable control: ' + id);
        button.click();
      }
    },
    scroll(bottom) {
      if (viewport.scrollHeight <= viewport.clientHeight) throw Error('Home does not overflow');
      viewport.scrollTop = bottom ? viewport.scrollHeight : 0;
    },
    close() {
      off();
      refs.clear();
      sessions.clear();
      delete window.sleepProbe;
    },
  };
}

function homeLayout(a, b) {
  // Fill the tail with local date cards, not additional plugin instances that would
  // acquire new live leases at the bottom and invalidate the offscreen experiment.
  const data = layout(30, [a.manifest, b.manifest, a.manifest]);
  data.categories[0].widgets.slice(3).forEach((item, i) => {
    const col = 1 + (i % 2) * 4;
    const row = 3 + Math.floor(i / 2) * 2;
    Object.assign(item, {
      col,
      row,
      preferredCol: col,
      preferredRow: row,
      sourceType: 'builtin',
      widgetType: 'date',
      widgetConfig: { displayMode: 'today', weekStartsOn: 'monday', showWeekNumber: true },
      colSpan: 4,
      rowSpan: 2,
    });
  });
  return data;
}

let phase = 'bootstrap';
function report(name, values = {}) {
  phase = name;
  console.log('RUNTIME_SLEEP ' + JSON.stringify({ phase, ...values }));
}
async function check() {
  const [a, b, denied] = prepare();
  const { win, run, invoke, delay, until } = await start(electron, profile);
  const ids = ['bench-1', 'bench-2', 'bench-3'];
  const staticIds = [ids[0], ids[2]];
  const read = (selected = ids) => run((list) => window.sleepProbe.read(list), selected);
  const click = (selected, alternate = false) =>
    run((list, alt) => window.sleepProbe.click(list, alt), selected, alternate);
  const scroll = (bottom) => run((end) => window.sleepProbe.scroll(end), bottom);
  const metrics = async (fixture) =>
    (await invoke('listPluginRuntimeMetrics')).find((row) => row.pluginId === fixture.id);
  const suspend = (fixture, value) => invoke('setPluginSuspended', fixture.id, value);
  async function waitFor(fixture, label, predicate, timeout = 15000) {
    const end = performance.now() + timeout;
    let last;
    do {
      last = await metrics(fixture);
      if (last && predicate(last)) return last;
      if (last && ['error', 'restricted'].includes(last.status)) break;
      await delay(150);
    } while (performance.now() < end);
    throw Error(
      label +
        ' ' +
        JSON.stringify({
          pluginId: fixture.id,
          status: last?.status,
          code: last?.lastError,
          runtimes: last?.runtimeCount,
          leases: last?.activation?.leases,
          blockers: last?.activation?.blockers,
          sessions: last?.remoteSessionCount,
          visible: last?.remoteSessions?.map((s) => s.visible),
        })
    );
  }
  const running = (row, n, leases) =>
    row.status === 'running' &&
    row.runtimeCount === 1 &&
    row.remoteSessionCount === n &&
    row.activation?.leases === leases &&
    row.remoteSessions.length === n &&
    row.remoteSessions.every((s) => s.visible && s.firstFrameMs != null);
  const suspended = (row, n) =>
    row.status === 'suspended' &&
    row.runtimeCount === 0 &&
    !row.pool?.contexts.length &&
    row.activation?.leases === 0 &&
    row.remoteSessionCount === n;
  const ready = async (selected, values, connection = 'connected') =>
    until(
      async () => {
        const cards = await read(selected);
        return (
          cards.every(
            (c, i) => c?.tracked && c.inView && c.connection === connection && c.value === values[i]
          ) && cards
        );
      },
      connection + ' ' + selected.join(',') + ' ' + values.join(',')
    );
  const pools = () =>
    webContents
      .getAllWebContents()
      .filter(
        (w) =>
          !w.isDestroyed() &&
          w.getURL().startsWith('data:text/html') &&
          w.getURL().includes('gt-pool')
      );
  report('register', { idleMs, graceMs: 30000 });
  for (const f of [a, b, denied]) {
    const record = await invoke('registerLocalPlugin', f.directory, f.manifest.permissions);
    assert.equal(record.manifest.id, f.id);
    assert.equal(record.manifest.workerRuntime, 'pooled');
    assert.equal(record.manifest.executionApiVersion, 1);
    assert.equal(record.manifest.idleTimeoutMs, idleMs);
    assert.equal(record.enabled, false);
    assert.deepEqual([...record.approvedPermissions].sort(), [...f.manifest.permissions].sort());
  }
  await run((data) => window.homeLayoutApi.importLegacyLayout(data), homeLayout(a, b));
  const loaded = once(win.webContents, 'did-finish-load');
  win.webContents.reload();
  await loaded;
  await until(
    () => run(() => !!document.querySelector('.comp-area') && !document.hidden),
    'reloaded Home'
  );
  const saved = await run(async () =>
    (await window.homeLayoutApi.getHomeLayout()).categories
      .flatMap((c) => c.widgets)
      .filter((w) => w.sourceType === 'plugin')
      .map((w) => [w.id, w.widgetConfig.pluginId])
      .sort()
  );
  assert.deepEqual(saved, [
    [ids[0], a.id],
    [ids[1], b.id],
    [ids[2], a.id],
  ]);
  await run(installProbe);
  const created = [];
  const track = (_event, w) => created.push(w.id);
  app.on('web-contents-created', track);
  report('isolation-veto');
  // Identical worker bytes are not authorization for a third plugin ID.
  await assert.rejects(async () => {
    await invoke('enablePlugin', denied.id);
    assert.equal((await metrics(denied)).runtimeCount, 0, 'Lazy enable started unapproved code');
    await suspend(denied, false);
  }, /ISOLATION_UNAVAILABLE/);
  const blocked = await metrics(denied);
  assert.equal(blocked.runtimeCount, 0);
  assert.equal(blocked.remoteSessionCount, 0);
  assert.equal(created.length, 0, 'Unapproved fixture allocated a dedicated view or pool');
  if ((await invoke('listPlugins')).find((p) => p.manifest.id === denied.id)?.enabled)
    await invoke('disablePlugin', denied.id);

  report('first-commit');
  await invoke('enablePlugin', b.id);
  await waitFor(b, 'live mount', (r) => running(r, 1, 1));
  await invoke('enablePlugin', a.id);
  const initial = await waitFor(a, 'two static ACKs', (r) => running(r, 2, 0));
  assert.equal(initial.activation.activationCount, 1);
  assert.equal(initial.activation.idle, true);
  assert(
    initial.activation.idleDeadline - initial.sampledAt > idleMs - 2000,
    'Static ACK did not start a fresh idle deadline'
  );
  assert(Number.isFinite(initial.activation.idleDeadline));
  const live = await metrics(b);
  assert.equal(live.activation.activationCount, 1);
  assert.equal(live.activation.leases, 1);
  assert.equal(pools().length, 1, 'Expected one shared pool document');
  const broker = pools()[0];
  assert.deepEqual(created, [broker.id], 'Unexpected dedicated WebContents');
  if (initial.pool || live.pool) {
    assert.equal(initial.pool.contexts.length, 1);
    assert.equal(live.pool.contexts.length, 1);
    assert.equal(initial.pool.contexts[0].slotId, live.pool.contexts[0].slotId);
  }
  const first = await ready(ids, ['1:0', '1:0', '1:0']);
  assert(first.every((c) => c.same));
  await assert.rejects(suspend(b, true), 'A live widget must block manual suspension');

  report('visible-idle', { idleMs });
  const frozen = await waitFor(a, 'natural visible sleep', (r) => suspended(r, 2), idleMs + 15000);
  assert(
    frozen.sampledAt >= initial.activation.idleDeadline - 100,
    'Static worker suspended early'
  );
  assert(frozen.remoteSessions.every((s) => s.visible));
  const retained = await ready(staticIds, ['1:0', '1:0'], 'frozen');
  assert(
    retained.every((c) => c.same),
    'Frozen DOM replaced'
  );
  assert(running(await metrics(b), 1, 1), 'Sibling worker lost its lease');
  assert(!broker.isDestroyed());
  await click([ids[1]]);
  await ready([ids[1]], ['1:1']);
  report('cold-concurrent');
  await click(staticIds);
  const restored = await ready(staticIds, ['2:1', '2:1']);
  assert(
    restored.every((c) => c.same),
    'Cold restore replaced the surface root'
  );
  const awake = await waitFor(a, 'coalesced cold activation', (r) => running(r, 2, 0));
  assert.equal(awake.activation.activationCount, 2, 'Duplicate worker activation');
  assert.equal(awake.activation.lastWake, 'onWidgetVisible');
  await delay(300);
  assert.deepEqual(
    (await read()).map((c) => c.value),
    ['2:1', '1:1', '2:1'],
    'Duplicate or crossed cold input'
  );

  report('manual-sleep-changed-key');
  await suspend(a, true);
  await waitFor(a, 'manual suspension', (r) => suspended(r, 2));
  await ready(staticIds, ['2:1', '2:1'], 'frozen');
  await click([ids[0]], true);
  const confirm = await ready([ids[0]], ['3:1'], 'confirm');
  assert(confirm[0].same);
  assert.equal((await read([ids[2]]))[0].connection, 'frozen', 'Sibling rebound without a trigger');
  await click([ids[0]], true);
  await ready([ids[0]], ['3:101']);
  await waitFor(a, 'commit after explicit confirmation', (r) => running(r, 2, 0));
  await suspend(a, true);
  await waitFor(a, 'second retirement', (r) => suspended(r, 2));
  assert((await ready(staticIds, ['3:101', '2:1'], 'frozen')).every((c) => c.same));

  report('offscreen-return', { returnAtMs: 29000 });
  const hidden = (r) => r.remoteSessionCount === 1 && r.remoteSessions[0]?.visible === false;
  const leave = async () => {
    const at = performance.now();
    await scroll(true);
    await waitFor(b, 'live widget fully offscreen', (r) => hidden(r) && r.activation?.leases === 1);
    return at;
  };
  const firstLeave = await leave();
  await delay(Math.max(0, 29000 - (performance.now() - firstLeave)));
  const beforeReturn = await metrics(b);
  assert(hidden(beforeReturn) && beforeReturn.activation.leases === 1, 'Grace ended before 29s');
  await scroll(false);
  await waitFor(b, 'live return before grace expires', (r) => running(r, 1, 1));
  await delay(1400);
  assert(running(await metrics(b), 1, 1), 'Old grace timer fired after return');
  assert((await ready([ids[1]], ['1:1']))[0].same, 'Early return replaced live DOM');
  assert.equal((await metrics(b)).activation.activationCount, 1);

  report('offscreen-expiry', { graceMs: 30000, idleMs });
  const secondLeave = await leave();
  const idle = await waitFor(
    b,
    'grace release',
    (r) => hidden(r) && r.activation?.leases === 0 && r.activation.idle,
    42000
  );
  const graceElapsed = performance.now() - secondLeave;
  assert(graceElapsed >= 29800, 'Grace released too early: ' + graceElapsed);
  assert.equal(idle.runtimeCount, 1, 'Grace bypassed idle countdown');
  const remaining = idle.activation.idleDeadline - idle.sampledAt;
  assert(
    remaining > idleMs - 2000 && remaining <= idleMs + 100,
    'Idle deadline did not start at grace release: ' + remaining
  );
  const asleep = await waitFor(
    b,
    'offscreen idle expiry',
    (r) => suspended(r, 1) && hidden(r),
    idleMs + 15000
  );
  assert(
    asleep.sampledAt >= idle.activation.idleDeadline - 100,
    'Live worker retired before idle deadline'
  );
  report('offscreen-suspended', {
    graceElapsedMs: Math.round(graceElapsed),
    totalElapsedMs: Math.round(performance.now() - secondLeave),
  });
  await scroll(false);
  await ready([ids[1]], ['2:1']);
  await waitFor(b, 'live rebind', (r) => running(r, 1, 1) && r.activation.activationCount === 2);
  await click([ids[1]]);
  await ready([ids[1]], ['2:2']);
  assert((await ready(staticIds, ['3:101', '2:1'], 'frozen')).every((c) => c.same));
  assert(suspended(await metrics(a), 2), 'Revealing a fresh static snapshot woke the worker');
  assert.deepEqual(
    created,
    [broker.id],
    'Independent retirement caused host churn or a dedicated view'
  );
  assert(!broker.isDestroyed());
  app.off('web-contents-created', track);

  report('cleanup');
  await run(() => window.sleepProbe.close());
  for (const f of [a, b]) {
    await invoke('disablePlugin', f.id);
    await waitFor(
      f,
      'retire on disable',
      (r) =>
        r.status === 'disabled' &&
        !r.remoteSessionCount &&
        !r.runtimeCount &&
        !r.activation?.leases &&
        !r.pool?.contexts.length &&
        !r.pool?.queue.length
    );
  }
  await until(
    () => run(() => !document.querySelector('.remote-plugin-widget')),
    'Home surface removal'
  );
  for (const id of ids) await run((key) => window.homeLayoutApi.deleteWidget(key), id);
  for (const f of [a, b, denied]) {
    await invoke('uninstallPlugin', f.id);
    assert.equal(await metrics(f), undefined);
  }
  assert(!win.isFocused());
  report('complete', { approved: 2, denied: 1, homeCards: 3, pooledHosts: 1 });
  fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
}

check()
  .then(() => app.quit())
  .catch((error) => {
    console.error(
      'RUNTIME_SLEEP FAIL',
      phase,
      String(error.message ?? error)
        .replaceAll(profile || '<profile>', '<profile>')
        .slice(0, 600)
    );
    process.exitCode = 1;
    app.quit();
  });
