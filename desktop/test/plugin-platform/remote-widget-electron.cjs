// Run with Node after integrating the desktop Remote UI build.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { start, launch } = require('./benchmark-shell.cjs');
const { layout } = require('./benchmark-home.cjs');
const prepare = require('../../../examples/remote-dashboard/prepare.cjs');

if (!process.versions.electron) {
  launch(__filename, 'dashboard', '');
  return;
}
const electron = require('electron');
const { app, webContents } = electron;
const profile = process.env.GT_BENCH_ROOT;

// Keep references in the isolated test renderer so a remount cannot pass by reproducing the text.
function installProbe() {
  const frames = [];
  const off = window.pluginHostApi.onRemoteWidgetFrame((frame) => {
    const { sessionId, type, revision } = frame;
    const bytes = new TextEncoder().encode(JSON.stringify(frame)).length;
    frames.push({ sessionId, type, revision, bytes });
  });
  const hosts = () => [...document.querySelectorAll('.remote-plugin-widget')];
  const card = (id) =>
    hosts().find((el) => el.shadowRoot?.querySelector('small')?.textContent === id);
  const buttons = (id) => [...card(id).shadowRoot.querySelectorAll('button')];
  const ids = ['bench-1', 'bench-2'];
  const roots = [];
  window.dashboardProbe = {
    frames,
    off,
    card,
    buttons,
    ready: () => ids.every((id) => card(id) && buttons(id).length === 3),
    remember: () =>
      ids.map((id) => {
        const host = card(id);
        roots.push(host.shadowRoot.querySelector('.tasks'));
        const rect = host.getBoundingClientRect();
        return {
          width: rect.width,
          height: rect.height,
          controls: buttons(id).map((button) => {
            const box = button.getBoundingClientRect();
            return {
              label: button.getAttribute('aria-label'),
              top: box.top - rect.top,
              bottom: box.bottom - rect.top,
              usable:
                button.tabIndex === 0 &&
                !button.disabled &&
                box.width > 0 &&
                box.height >= 24 &&
                box.left >= rect.left - 1 &&
                box.right <= rect.right + 1 &&
                box.top >= rect.top - 1 &&
                box.bottom <= rect.bottom + 1,
            };
          }),
        };
      }),
    stable: () =>
      ids.every(
        (id, i) => roots[i].isConnected && roots[i] === card(id)?.shadowRoot.querySelector('.tasks')
      ),
    values: (id) => [
      card(id).shadowRoot.querySelector('[role=status]').textContent,
      ...buttons(id).map((b) => parseInt(b.querySelector('b').textContent, 10)),
    ],
  };
}

async function check() {
  const { win, run, invoke, until, delay } = await start(electron, profile);
  const home = win.webContents;
  const dir = path.join(profile, 'dashboard');
  const otherDir = path.join(profile, 'other');
  const plugin = prepare(dir);
  const other = prepare(otherDir, '-other');
  fs.writeFileSync(
    path.join(profile, 'approved-cohorts.json'),
    JSON.stringify([
      { pluginId: plugin.id, sha256: plugin.workerSha256, cohort: 'test' },
      { pluginId: other.id, sha256: other.workerSha256, cohort: 'test' },
    ])
  );
  const workers = () =>
    webContents.getAllWebContents().filter(
      (w) => !w.isDestroyed() && w.getURL().startsWith('data:text/html') && w.getURL().includes('gt-pool')
    );
  const metrics = async (id) =>
    (await invoke('listPluginRuntimeMetrics')).find((row) => row.pluginId === id);
  await invoke('registerLocalPlugin', dir, plugin.permissions);
  await invoke('registerLocalPlugin', otherDir, other.permissions);
  const seed = layout(2, [plugin]);
  const [first, second] = seed.categories[0].widgets;
  const { narrow, wide } = plugin.contributes.widgets[0].responsiveSizes;
  Object.assign(first, narrow);
  Object.assign(second, wide);
  await run((input) => window.homeLayoutApi.importLegacyLayout(input), seed);
  const loaded = once(home, 'did-finish-load');
  home.reload();
  await loaded;
  await until(() => run(() => !!document.querySelector('.comp-area') && !document.hidden), 'Home');
  await invoke('enablePlugin', other.id);
  await run(installProbe);
  const created = [];
  const track = (_, contents) => created.push(contents.id);
  app.on('web-contents-created', track);
  await invoke('enablePlugin', plugin.id);
  await until(() => run(() => window.dashboardProbe.ready()), 'two dashboard snapshots');
  await delay(300);
  const [worker] = workers();
  assert(worker);
  assert.deepEqual(created, [worker.id], 'one shared browser Worker, no card views');
  assert.equal((await metrics(plugin.id)).remoteSessionCount, 2);
  const sizes = await run(() => window.dashboardProbe.remember());
  assert(
    sizes[0].width < sizes[1].width && sizes[0].height < sizes[1].height,
    JSON.stringify(sizes)
  );
  console.log('REMOTE_WIDGET geometry', JSON.stringify(sizes));
  for (const { controls } of sizes) {
    assert(
      controls.every((c) => c.usable && c.label),
      JSON.stringify(controls)
    );
    assert.equal(new Set(controls.map((c) => c.label)).size, 3);
  }
  const frames = () => run(() => window.dashboardProbe.frames);
  const stable = async () =>
    assert(await run(() => window.dashboardProbe.stable()), 'dashboard remounted');
  const values = (id) => run((id) => window.dashboardProbe.values(id), id);
  const expectValues = async (id, counts) => {
    const expected = ['Completed: ' + counts.reduce((a, b) => a + b, 0), ...counts];
    await until(
      async () => JSON.stringify(await values(id)) === JSON.stringify(expected),
      id + ' ' + expected
    );
  };
  const request = {
    pluginId: plugin.id,
    widgetId: 'panel',
    instanceId: first.id,
    width: 140,
    height: 100,
    ...narrow,
  };
  for (const invalid of [{ instanceId: 'missing-dashboard' }, { pluginId: other.id }]) {
    await assert.rejects(
      invoke('mountRemoteWidget', { ...request, ...invalid }),
      /PLUGIN_WIDGET_INSTANCE_DENIED|OWNER_MISMATCH/
    );
  }
  assert.equal((await metrics(other.id)).remoteSessionCount, 0);
  assert.equal((await metrics(plugin.id)).remoteSessionCount, 2);

  const debug = home.debugger;
  debug.attach('1.3');
  try {
    await debug.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await run(() => window.dashboardProbe.buttons('bench-1')[1].focus());
    for (const type of ['keyDown', 'keyUp'])
      await debug.sendCommand('Input.dispatchKeyEvent', {
        type,
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
        text: type === 'keyDown' ? '\r' : '',
      });
    await expectValues(first.id, [0, 1, 0]);
    await expectValues(second.id, [0, 0, 0]);
    await run(() => window.dashboardProbe.buttons('bench-2')[2].click());
    await expectValues(second.id, [0, 0, 1]);
    await run(() =>
      window.dashboardProbe
        .card('bench-1')
        .closest('.plugin-widget')
        .querySelector('gt-icon-button[title=卡片菜单]')
        .shadowRoot.querySelector('button')
        .click()
    );
    await delay(300);
    const point = await until(
      () =>
        run(() => {
          const edit = [...document.querySelectorAll('[data-gt-overlay=menu] gt-menu-item')].find(
            (el) => el.textContent.includes('编辑组件')
          );
          const box = edit?.shadowRoot?.querySelector('[role=menuitem]')?.getBoundingClientRect();
          if (!box?.width) return false;
          const x = box.x + box.width / 2,
            y = box.y + box.height / 2;
          return edit.contains(document.elementFromPoint(x, y)) && { x, y };
        }),
      'Edit menu item'
    );
    await stable();
    for (const type of ['mousePressed', 'mouseReleased'])
      await debug.sendCommand('Input.dispatchMouseEvent', {
        type,
        ...point,
        button: 'left',
        buttons: type === 'mousePressed' ? 1 : 0,
        clickCount: 1,
      });
    await until(
      () =>
        run(
          () =>
            !!document
              .querySelector('[data-gt-overlay=dialog] .widget-editor__header .close-btn')
              ?.getBoundingClientRect().width
        ),
      'widget editor'
    );
    await stable();
    await run(() =>
      document
        .querySelector('[data-gt-overlay=dialog] .widget-editor__header .close-btn')
        .shadowRoot.querySelector('button')
        .click()
    );
    await until(
      () =>
        run(
          () =>
            !document
              .querySelector('[data-gt-overlay=dialog] .widget-editor__header .close-btn')
              ?.getBoundingClientRect().width
        ),
      'editor close'
    );
  } finally {
    await debug.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
    debug.detach();
  }

  await expectValues(first.id, [0, 1, 0]);
  await expectValues(second.id, [0, 0, 1]);
  await run(async () => {
    const probe = window.dashboardProbe;
    const grid = probe.card('bench-1').closest('.grid-item');
    const motion = grid.animate(
      [{ translate: '0px' }, { translate: '12px' }, { translate: '0px' }],
      { duration: 300 }
    );
    await motion.ready;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (!probe.stable()) throw Error('Root lost during grid motion');
    await motion.finished;
    probe.buttons('bench-1')[0].click();
  });
  await expectValues(first.id, [1, 1, 0]);
  await stable();
  const trace = await frames();
  assert.equal(trace.filter((f) => f.type === 'snapshot').length, 2, 'Unexpected remount');
  const patches = trace.filter((f) => f.type === 'patch');
  assert.equal(patches.length, 3, 'Unexpected input through overlay');
  assert.equal(new Set(patches.map((f) => f.sessionId)).size, 2);
  console.log('REMOTE_WIDGET controls and frames', {
    sizes,
    bytes: trace.map((f) => [f.type, f.bytes]),
  });

  const { sessionId, revision } = patches.at(-1);
  const input = (message) => invoke('sendRemoteWidget', { sessionId, ...message });
  await input({ type: 'resync', revision });
  await until(
    async () =>
      (await frames()).some(
        (f) => f.sessionId === sessionId && f.type === 'snapshot' && f.revision > revision
      ),
    'fresh snapshot'
  );
  await run(() => window.dashboardProbe.buttons('bench-1')[2].click());
  await expectValues(first.id, [1, 1, 1]);
  await stable();
  // Revoke the persisted owner while its shell is still mounted. The next IPC must fail closed.
  await run((id) => window.homeLayoutApi.deleteWidget(id), first.id);
  const visibility = { type: 'visibility', visible: true, interactive: true };
  await assert.rejects(
    input(visibility),
    /OWNER_MISMATCH|PLUGIN_WIDGET_INSTANCE_DENIED|REMOTE_SESSION_DENIED/
  );
  await until(
    () => run(() => !!document.querySelector('.remote-plugin-surface [role=alert]')),
    'isolated failure'
  );
  await assert.rejects(input(visibility), /REMOTE_SESSION_DENIED|PERMISSION_DENIED/);
  assert.equal((await metrics(plugin.id)).remoteSessionCount, 1);
  await run(() => window.dashboardProbe.buttons('bench-2')[0].click());
  await expectValues(second.id, [1, 0, 1]);
  assert.deepEqual(created, [worker.id]);
  app.off('web-contents-created', track);
  await run(() => {
    window.dashboardProbe.off();
    delete window.dashboardProbe;
  });
  await invoke('disablePlugin', plugin.id);
  await until(
    async () =>
      (await metrics(plugin.id)).remoteSessionCount === 0 &&
      (await metrics(plugin.id)).runtimeCount === 0 &&
      (await run(() => !document.querySelector('.remote-plugin-widget'))),
    'plugin sessions and Home release'
  );
  assert(!worker.isDestroyed(), 'Shared pool host was destroyed while sibling plugin remained enabled');
  await invoke('disablePlugin', other.id);
  await until(
    async () =>
      (await metrics(plugin.id)).runtimeCount === 0 &&
      (await metrics(other.id)).runtimeCount === 0 &&
      (await metrics(plugin.id)).remoteSessionCount === 0 &&
      (await metrics(other.id)).remoteSessionCount === 0,
    'shared worker bindings release after sibling disable'
  );
  assert(!worker.isDestroyed(), 'Warm shared pool host was unexpectedly destroyed');
  const stopped = await metrics(plugin.id);
  assert.equal(stopped.remoteSessionCount, 0);
  assert.equal(stopped.runtimeCount, 0);
  await run((id) => window.homeLayoutApi.deleteWidget(id), second.id);
  for (const id of [plugin.id, other.id]) {
    await invoke('uninstallPlugin', id);
    assert.equal(await metrics(id), undefined);
  }
  assert(!win.isFocused());
  console.log('REMOTE_WIDGET PASS keyboard, menus, session isolation, resync and cleanup');
  fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
}
check()
  .then(() => app.quit())
  .catch((error) => {
    console.error('REMOTE_WIDGET FAIL', error);
    process.exitCode = 1;
    app.quit();
  });
