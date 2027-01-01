/* eslint-disable @typescript-eslint/no-require-imports -- Node launches an isolated Electron test */
// Windows smoke test. Creates only note, clock, controller and Worker cards in a fresh profile.
// Never requests Explorer takeover, real file management, or a wallpaper change.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch, start } = require('./benchmark-shell.cjs');
const group = 'desktop-widgets';
const engine = 'guyantools.desktop-widgets';
const example = 'org.example.desktop-focus';
const monitor = 'org.example.desktop-resources';
const desktop = path.resolve(__dirname, '../..');
const appRoot = process.env.GUYANTOOLS_TEST_DESKTOP_APP_ROOT;
const archive = appRoot && path.resolve(appRoot, 'resources/app.asar');

if (!process.versions.electron) {
  assert.equal(process.platform, 'win32', 'A Windows Explorer session is required');
  const focus = path.resolve(
    process.env.GUYANTOOLS_TEST_FOCUS_DIR || path.join(desktop, '../examples/desktop-focus')
  );
  const resources = path.resolve(
    process.env.GUYANTOOLS_TEST_RESOURCES_DIR || path.join(desktop, '../examples/desktop-resources')
  );
  assert.ok(
    fs.existsSync(path.join(resources, 'dist/worker.js')),
    'Build examples/desktop-resources first'
  );
  process.env.GUYANTOOLS_TEST_RESOURCES_DIR = resources;
  assert.ok(
    fs.existsSync(path.join(focus, 'dist/worker.js')),
    'Build examples/desktop-focus first'
  );
  assert.ok(
    fs.existsSync(
      path.join(appRoot || desktop, 'resources/desktop-widgets/bin/desktop-widgets.exe')
    )
  );
  if (appRoot) process.env.GUYANTOOLS_TEST_DESKTOP_APP_ROOT = path.resolve(appRoot);
  process.env.GUYANTOOLS_TEST_FOCUS_DIR = focus;
  launch(__filename, group, process.env.GUYANTOOLS_TEST_DESKTOP_SHOTS, archive);
  return;
}

const electron = require('electron');
const { app, BrowserWindow } = electron;
const profile = process.env.GT_BENCH_ROOT;
const shots = process.env.GT_BENCH_OUTPUT;
async function check() {
  assert.equal(process.env.GT_BENCH_GROUP, group);
  // Main-window appearance applies after creation and may reset the test shell's opacity.
  app.on('browser-window-created', (_event, browser) => {
    const transparent = browser.setOpacity.bind(browser, 0);
    browser.setOpacity = transparent;
    transparent();
  });
  // Only the temporary Electron process is isolated here. Leave the real
  // browser integration endpoint available to the user's running application.
  const { Server } = require('node:http');
  const listen = Server.prototype.listen;
  Server.prototype.listen = function (...args) {
    if (args[0] === 32145 && args[1] === '127.0.0.1') args[0] = 0;
    return listen.apply(this, args);
  };
  const { win, run, invoke, until, delay } = await start(electron, profile, {
    archive,
    showInactiveWindow: (browser) => browser.webContents.getURL().includes('/desktop_widget.html'),
  }).finally(() => {
    Server.prototype.listen = listen;
  });
  const main = win.webContents;
  if (archive) {
    assert(
      main.getURL().includes('app.asar/.vite/renderer/'),
      'main renderer must come from the archive'
    );
    console.log('Using the packaged main, preload and renderer');
  }
  const windows = () =>
    BrowserWindow.getAllWindows().filter((w) =>
      w.webContents.getURL().includes('/desktop_widget.html')
    );
  const read = () => invoke('desktopControl', { op: 'read' });
  const update = async (action) => {
    const { revision, generation } = await read();
    return invoke('desktopControl', { op: 'apply', generation, revision, action });
  };
  const showText = (text) =>
    until(
      () => run((s) => document.querySelector('.desktop-config')?.innerText.includes(s), text),
      text
    );
  const capture = async (name, contents = main) => {
    if (!shots) return;
    await delay(360);
    await contents.capturePage();
    await delay(240);
    fs.mkdirSync(shots, { recursive: true });
    const image = await contents.capturePage();
    assert(!image.isEmpty());
    fs.writeFileSync(path.join(shots, name + '.png'), image.toPNG(), { flag: 'wx' });
  };
  async function click(label) {
    const point = await run((s) => {
      const el = [
        ...document.querySelectorAll(
          '.desktop-config button,.desktop-config gt-button,.worker-run__actions gt-button'
        ),
      ].find(
        (b) =>
          b.getBoundingClientRect().width > 0 &&
          (b.getAttribute('aria-label') === s ||
            b.innerText.replace(/\s+/g, '') === s.replace(/\s+/g, ''))
      );
      if (!el) return;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }, label);
    assert(point, 'Missing button ' + label);
    tap(main, point);
    await delay(220);
  }
  function tap(contents, point) {
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
      contents.sendInputEvent({ ...point, type, button: 'left', clickCount: 1 });
    }
  }
  const metrics = async (id = example) =>
    (await invoke('listPluginRuntimeMetrics')).find((p) => p.pluginId === id);
  const pinList = () => invoke('desktopPins', { op: 'list' });
  // Optional, outside the normal smoke path. The native idle probe uses
  // GetProcessTimes, so its single-core CPU figures are comparable across PIDs.
  const sampleSeconds = Number(process.env.GUYANTOOLS_TEST_DESKTOP_METRICS_SECONDS || 0);
  const measurements = [];
  async function measure(phase) {
    if (!sampleSeconds) return;
    assert(sampleSeconds >= 1 && sampleSeconds <= 30);
    const { isSlot } = require('./pool-fixture/observe.cjs');
    const execFile = require('node:util').promisify(require('node:child_process').execFile);
    const probe = path.join(desktop, '../native_apps/apps/desktop-widgets/tests/measure_idle.py');
    const byPid = new Map();
    const include = (contents, role) => {
      const pid = contents.getOSProcessId();
      assert(pid > 0);
      const roles = byPid.get(pid) ?? [];
      roles.push(role);
      byPid.set(pid, roles);
    };
    for (const card of windows()) {
      const id = await card.webContents.executeJavaScript(
        'window.desktopWidget.context().then(({widget}) => widget.id)'
      );
      include(card.webContents, id);
    }
    for (const wc of electron.webContents.getAllWebContents()) {
      if (!wc.isDestroyed() && isSlot(wc.getURL())) include(wc, 'pool');
    }
    const values = await Promise.all(
      [...byPid].map(async ([pid, roles]) => {
        const { stdout } = await execFile('python', [probe, String(pid), String(sampleSeconds)], {
          windowsHide: true,
          timeout: (sampleSeconds + 10) * 1000,
        });
        return { roles, ...JSON.parse(stdout) };
      })
    );
    const observation = { phase, windows: windows().length, processes: values };
    console.log('DESKTOP_WEB_SAMPLE', JSON.stringify(observation));
    measurements.push(observation);
  }
  const engineHandles = async () =>
    (await invoke('listNativeRuntimes')).filter((p) => p.pluginId === engine);
  await until(async () => (await engineHandles()).length === 1, 'desktop engine on startup');
  await run(() => {
    window.location.hash = '/desktop-widgets';
  });
  await showText('从第一组桌面图标开始');
  const initial = await read();
  assert.equal(initial.cards.length, 0);
  assert.deepEqual(initial.providers, []);
  assert.equal((await invoke('listContributions')).desktopWidgets.length, 0);
  const addMenu = () => run(() => document.querySelector('.desktop-config .dw-add')?.innerText);
  assert.doesNotMatch(await addMenu(), /动态壁纸|系统资源|时钟|便签/);
  await assert.rejects(update({ key: 'add-wallpaper' }));
  await assert.rejects(
    update({ key: 'add-extension', text: 'guyantools.wallpaper-engine/controls' })
  );
  await capture('settings');
  const external = process.env.GUYANTOOLS_TEST_CARD_PLUGINS;
  const zips = process.env.GUYANTOOLS_TEST_CARD_ZIPS;
  const install = async (source, plugin) => {
    const { id, version, permissions } = plugin;
    if (!zips || id.startsWith('test.')) return invoke('registerLocalPlugin', source, permissions);
    const record = await invoke('installFromZip', path.join(zips, id + '-' + version + '.zip'));
    assert.equal(record.enabled, false);
    assert.equal(record.manifest.id, id);
    assert.equal(record.installSource.type, 'zip');
    assert.deepEqual(record.approvedPermissions, []);
    return invoke('approvePermissions', id, permissions);
  };
  const workerSource = (name) =>
    external ? path.join(external, name) : path.resolve(desktop, '../examples', name);
  const nativeRoot = external
    ? path.join(external, 'wallpaper-engine')
    : path.resolve(desktop, '../native_apps/apps/wallpaper-engine');
  const player = 'guyantools.wallpaper-engine';
  const manifest = JSON.parse(
    fs.readFileSync(path.join(nativeRoot, 'guyantools.plugin.json'), 'utf8')
  );
  assert.equal(manifest.id, player);
  await install(nativeRoot, manifest);
  assert.doesNotMatch(await addMenu(), /动态壁纸/);
  await invoke('enablePlugin', player);
  await until(async () => (await addMenu())?.includes('动态壁纸'), 'separate player registration');
  const installed = await invoke('listPlugins');
  assert(
    installed.some(
      (p) =>
        p.manifest.id === player && p.enabled && p.installSource.type === (zips ? 'zip' : 'local')
    )
  );
  await click('动态壁纸');
  await showText('下一张');
  await capture('wallpaper');
  const wallpaper = (await read()).cards.find(
    (row) => row.card.plugin?.key === player + '/controls'
  ).card;
  assert(!(await invoke('listNativeRuntimes')).some((r) => r.pluginId === player));
  assert.equal(windows().length, 0);
  await run(() => {
    location.hash = '/plugins';
  });
  const findPlayer = () =>
    run((id) => {
      const item = [
        ...document.querySelectorAll('.installed-card, .installed-table tbody tr'),
      ].find((el) => el.innerText.includes(id));
      if (!item || !item.innerText.includes('桌面组件')) return;
      const details = [...item.querySelectorAll('gt-button,button')].find((b) =>
        b.innerText.includes('详情')
      );
      if (!details) return;
      details.scrollIntoView({ block: 'center' });
      const rect = details.getBoundingClientRect();
      const x = Math.round(rect.x + rect.width / 2);
      const y = Math.round(rect.y + rect.height / 2);
      if (!details.contains(document.elementFromPoint(x, y))) return;
      return { point: { x, y }, text: item.innerText };
    }, player);
  const entry = await until(findPlayer, 'installed wallpaper plugin card');
  assert.doesNotMatch(entry.text, /打开应用|切换到窗口/);
  await capture('plugins-installed');
  assert(
    await run(() => {
      const panel = document.querySelector('.plugins-page').getBoundingClientRect();
      const top = document.querySelector('#topbar-container').getBoundingClientRect();
      return (
        panel.top >= top.bottom - 1 && document.querySelector('.page-container').scrollTop === 0
      );
    }),
    'the plugin page header moved behind the title bar'
  );
  // Loading the full catalog can reflow a card while capturePage is pending.
  // Only click once we hit the same detail button at two consecutive samples.
  let lastPoint = entry.point;
  const settled = await until(async () => {
    const current = await findPlayer();
    if (!current) return;
    const stable = current.point.x === lastPoint.x && current.point.y === lastPoint.y;
    lastPoint = current.point;
    return stable && lastPoint;
  }, 'stable detail button position');
  tap(main, settled);
  const manage = await until(
    () =>
      run(() => {
        const button = [
          ...document.querySelectorAll('.plugin-details gt-button,.plugin-details button'),
        ].find((b) => b.innerText.includes('管理组件'));
        if (!button) return;
        return document.querySelector('.plugin-details')?.innerText.includes('动态壁纸');
      }),
    'detail lists the desktop contribution'
  );
  assert(manage);
  await capture('plugins-detail');
  await run(() =>
    [...document.querySelectorAll('.plugin-details gt-button,.plugin-details button')]
      .find((b) => b.innerText.includes('管理组件'))
      .click()
  );
  await showText('添加到桌面');
  await showText('动态壁纸');
  await run(() =>
    document
      .querySelector('.desktop-config gt-tabs')
      .dispatchEvent(new CustomEvent('gt-change', { detail: { value: 'cards' } }))
  );
  await showText('下一张');
  console.log('DESKTOP_PLUGIN_PAGE_PASS installed list, detail, manage, same engine');
  await invoke('disablePlugin', player);
  await until(async () => !(await read()).cards[0].extension.available, 'suspend plugin');
  await showText('插件未连接');
  assert.doesNotMatch(await addMenu(), /动态壁纸/);
  await assert.rejects(
    update({ key: 'extension-action', card: wallpaper.id, text: 'no-such-action' })
  );
  await capture('disabled-player');
  await invoke('enablePlugin', player);
  await showText('下一张');
  assert.equal((await read()).cards[0].card.plugin.instanceId, wallpaper.plugin.instanceId);
  console.log(
    'DESKTOP_CARD_PASS clean install, register, suspend, restore, idle without an extra window or player process'
  );
  const appearance = async (key) => {
    await run(
      (value) =>
        document
          .querySelector('.desktop-config gt-tabs')
          .dispatchEvent(new CustomEvent('gt-change', { detail: { value } })),
      key
    );
  };
  await appearance('settings');
  await showText('双击桌面空白处隐藏组件和图标');
  await showText('系统桌面图标，再次双击恢复');
  // Verify the shipped control without enabling gestures on the user's desktop.
  const gesture = await run(() => {
    const row = [...document.querySelectorAll('.desktop-config .dw-row')].find((element) =>
      element.innerText.includes('双击桌面空白处隐藏组件和图标')
    );
    row?.scrollIntoView({ block: 'center' });
    const control = row?.querySelector('gt-switch');
    return !!control && !control.disabled && control.getBoundingClientRect().width > 0;
  });
  assert(gesture, 'The desktop gesture switch should be available');
  await capture('double-click');
  await appearance('appearance');
  await showText('自定义背景色');
  const colorValue = () => run(() => document.querySelector('.dw-custom-color gt-input')?.value);
  await run(() => {
    document
      .querySelector('.dw-custom-color gt-input')
      .dispatchEvent(new CustomEvent('gt-input', { detail: { value: '3aF' } }));
  });
  await until(async () => (await colorValue()) === '3aF', 'hex color draft');
  assert.equal((await read()).cards[0].card.look, null);
  await click('应用');
  await until(
    async () => (await read()).cards[0].card.look?.customColor === '#33AAFF',
    'custom color in native layout'
  );
  await until(async () => (await colorValue()) === '#33AAFF', 'normalized color response');
  await capture('custom-color');
  await update({ key: 'custom-color', card: wallpaper.id, text: '#112233' });
  await until(async () => (await colorValue()) === '#112233', 'color update from engine');
  await click('紫色');
  await until(async () => {
    const look = (await read()).cards[0].card.look;
    return look?.palette === 2 && !look.customColor;
  }, 'return to color preset');
  await update({ key: 'reset-theme', card: wallpaper.id, confirmed: true });
  assert.equal((await read()).cards[0].card.look, null);
  await appearance('cards');
  await showText('下一张');
  await installWorker('guyantools.desktop-clock', workerSource('desktop-clock'), [
    'ui.contribute',
    'commands.execute',
  ]);
  await until(async () => (await addMenu())?.includes('时钟'), 'clock registration');
  await click('时钟');
  await showText('本机日期');
  await until(
    async () => /^\d\d:\d\d$/.test((await read()).cards[1]?.extension?.view.value),
    'clock data command'
  );
  const pair = await read();
  assert.deepEqual(
    pair.cards.map((c) => c.card.plugin?.key),
    ['guyantools.wallpaper-engine/controls', 'guyantools.desktop-clock/clock']
  );
  const target = pair.monitors.find((m) => m.id !== pair.cards[1].monitor);
  if (target) {
    const moved = await update({ key: 'position', card: pair.cards[1].card.id, text: target.id });
    assert.equal(moved.cards[1].monitor, target.id);
    const number = pair.monitors.findIndex((m) => m.id === target.id) + 1;
    await until(
      () =>
        run((n) => document.querySelector('.dw-title')?.innerText.includes('显示器 ' + n), number),
      'monitor update'
    );
    console.log('Clock on second display', moved.cards[1].bounds);
  }
  await installWorker('guyantools.desktop-notes', workerSource('desktop-notes'), [
    'ui.contribute',
    'commands.execute',
  ]);
  await until(async () => (await addMenu())?.includes('便签'), 'note registration');
  await click('便签');
  await showText('便签内容');
  const note = (await read()).cards.find(
    (c) => c.card.plugin?.key === 'guyantools.desktop-notes/note'
  );
  assert(note);
  await update({
    key: 'save-card',
    card: note.card.id,
    text: '出门清单',
    note: '耳机、钥匙和水杯',
  });
  await showText('出门清单');
  await until(
    async () => (await read()).cards[2].extension.view.body === '耳机、钥匙和水杯',
    'editable card field'
  );
  assert.equal(
    (await read()).cards.find((c) => c.card.id === note.card.id).card.note,
    '耳机、钥匙和水杯'
  );
  await capture('note');
  const originalSize = win.getContentSize();
  for (const [width, height] of [[480, 440], [820, 430], [700, 368], originalSize]) {
    win.setContentSize(width, height);
    await delay(300);
    const measured = await run(() => {
      const panel = document.querySelector('.desktop-config');
      const title = panel.querySelector('.dw-title');
      const top = document.querySelector('#topbar-container');
      const subtitle = top.querySelector('.window-subtitle');
      const barBottom = top.getBoundingClientRect().bottom;
      const bounds = panel.getBoundingClientRect();
      const viewport = document.querySelector('.page-container');
      const header = panel.querySelector('.dw-head h1').getBoundingClientRect();
      const tools = panel.querySelector('.dw-head .dw-tools').getBoundingClientRect();
      const appearance = panel
        .querySelector('.dw-editor > .dw-subhead gt-button')
        .getBoundingClientRect();
      const obscured = [...document.querySelectorAll('.main-window-plugin')].some((item) => {
        const b = item.getBoundingClientRect();
        return (
          b.left < appearance.right &&
          b.right > appearance.left &&
          b.top < appearance.bottom &&
          b.bottom > appearance.top
        );
      });
      const visible = (selector) =>
        panel.querySelector(selector)?.getBoundingClientRect().width > 0;
      const overflow = [
        ...panel.querySelectorAll('.dw-head,.dw-split,.dw-body,.dw-editor,.dw-add,.dw-fields'),
      ]
        .filter((element) => element.scrollWidth > element.clientWidth + 2)
        .map((element) => element.className);
      return {
        width: panel.clientWidth,
        height: panel.clientHeight,
        outerScroll: viewport.scrollTop,
        obscured,
        topOffset: bounds.top - barBottom,
        bottomOffset: bounds.bottom - viewport.getBoundingClientRect().bottom,
        selected: title?.innerText,
        titleClipped:
          (header.height > 0 && header.top < barBottom - 1) ||
          tools.top < barBottom - 1 ||
          top.scrollWidth > top.clientWidth + 1 ||
          subtitle.getBoundingClientRect().height > top.clientHeight + 1,
        picker: visible('.dw-card-picker'),
        pages: visible('.dw-tab-picker'),
        overflow,
      };
    });
    assert.deepEqual(measured.overflow, []);
    assert.equal(measured.outerScroll, 0);
    assert.equal(measured.obscured, false, 'the floating shortcut covers the appearance button');
    assert(
      Math.abs(measured.topOffset) <= 1 && Math.abs(measured.bottomOffset) <= 1,
      'main viewport moved ' + JSON.stringify(measured)
    );
    assert.equal(measured.titleClipped, false);
    assert(measured.selected.includes('出门清单'));
    assert.equal(measured.picker, measured.width <= 545 || measured.height <= 510);
    assert.equal(measured.pages, measured.width <= 545);
    assert.equal((await read()).generation, initial.generation);
    console.log('Main panel fit', width, height, JSON.stringify(measured));
    await capture('main-' + width + '-' + height);
  }
  await click('独立设置窗口');
  assert.equal((await read()).generation, initial.generation);
  assert.equal((await engineHandles()).length, 1);
  async function installWorker(pluginId, source, expectedPermissions) {
    const root = path.join(profile, pluginId);
    const plugin = JSON.parse(fs.readFileSync(path.join(source, 'guyantools.plugin.json'), 'utf8'));
    assert.equal(plugin.id, pluginId);
    assert.deepEqual(plugin.permissions, expectedPermissions);
    fs.mkdirSync(root);
    fs.copyFileSync(
      path.join(source, 'guyantools.plugin.json'),
      path.join(root, 'guyantools.plugin.json')
    );
    fs.cpSync(path.join(source, 'dist'), path.join(root, 'dist'), { recursive: true });
    const registration = install(root, plugin);
    await until(
      () =>
        run(
          (id) =>
            document.querySelector('.worker-run')?.innerText.includes(id) &&
            document.querySelector('.worker-run__actions')?.innerText.includes('受限运行'),
          pluginId
        ),
      'restricted worker prompt'
    );
    await delay(260);
    await click('受限运行');
    await registration;
    await invoke('enablePlugin', pluginId);
  }
  await installWorker('guyantools.desktop-monitor', workerSource('desktop-monitor'), [
    'ui.contribute',
    'commands.execute',
    'system.metrics.read',
  ]);
  await until(async () => (await addMenu())?.includes('系统资源'), 'permissioned usage provider');
  await click('系统资源');
  await until(
    async () => (await read()).cards[3]?.extension?.view.rows?.[0]?.value?.endsWith('%'),
    'visible monitor'
  );
  assert.equal(windows().length, 0);
  const usageProvider = 'guyantools.desktop-monitor';
  const usageId = (await read()).cards[3].card.plugin.instanceId;
  await invoke('approvePermissions', usageProvider, ['ui.contribute', 'commands.execute']);
  await until(
    async () => (await read()).cards[3]?.extension?.view.message?.includes('读取系统资源用量'),
    'resource access revoked'
  );
  await invoke('approvePermissions', usageProvider, ['commands.execute']);
  await until(async () => !(await read()).cards[3].extension.available, 'UI grant revoked');
  await assert.rejects(update({ key: 'add-extension', text: usageProvider + '/usage' }));
  await until(async () => {
    const menu = await addMenu();
    return menu?.includes('收纳盒') && !menu.includes('系统资源');
  }, 'revoked contribution removed from the visible toolbar');
  await invoke('approvePermissions', usageProvider, [
    'ui.contribute',
    'commands.execute',
    'system.metrics.read',
  ]);
  await until(
    async () => (await read()).cards[3]?.extension?.view.rows?.[0]?.value?.endsWith('%'),
    'resource grants restored'
  );
  assert.equal((await read()).cards[3].card.plugin.instanceId, usageId);
  console.log('DESKTOP_GRANT_PASS live metrics and UI revocation, restored instance');
  const { checkWorker, checkRust } = require('./fixtures/desktop-instances.cjs');
  await checkWorker(
    { profile, invoke, installWorker, until, read, windows },
    note.card.plugin.instanceId
  );
  const rustProbe = process.env.GUYANTOOLS_TEST_DESKTOP_RUST_PROBE;
  if (rustProbe) await checkRust({ profile, invoke, read, update, until }, rustProbe);
  await invoke('uninstallPlugin', player);
  await until(
    async () => !(await read()).providers.some((p) => p.key === player + '/controls'),
    'uninstall optional player'
  );
  assert(!(await invoke('listPlugins')).some((p) => p.manifest.id === player));
  await install(nativeRoot, manifest);
  await invoke('enablePlugin', player);
  await until(
    async () => (await read()).cards[0].extension.reconnect === manifest.displayName,
    'new installation requires consent'
  );
  assert.equal((await read()).cards[0].extension.available, false);
  await assert.rejects(update({ key: 'reconnect-extension', card: wallpaper.id }));
  const reconnected = (
    await update({ key: 'reconnect-extension', card: wallpaper.id, confirmed: true })
  ).cards[0];
  assert(reconnected.extension.available);
  assert.notEqual(reconnected.card.plugin.instanceId, wallpaper.plugin.instanceId);
  assert.equal(reconnected.card.title, wallpaper.title);
  await invoke('uninstallPlugin', player);
  await until(
    async () => !(await read()).cards[0].extension.available,
    'disconnect reinstalled card'
  );
  console.log(
    'DESKTOP_RECONNECT_PASS old instance isolated on reinstall and user confirmation required'
  );
  await installWorker(example, process.env.GUYANTOOLS_TEST_FOCUS_DIR, [
    'ui.contribute',
    'commands.execute',
    'storage.self',
  ]);
  const available = (await invoke('listContributions')).desktopWidgets;
  assert.deepEqual(
    available.filter((c) => c.pluginId === example).map((c) => c.contribution.id),
    ['focus', 'summary']
  );
  await click('浏览扩展组件');
  await showText('今日专注');
  await showText('目标进度');
  await capture('extensions');

  // The benchmark shell keeps every test window transparent and non-activating.
  // Expose only the isolated widgets to Chromium's visibility lifecycle.
  async function mounted(n) {
    await until(() => windows().length === n, 'desktop Web window count');
    const pins = await pinList();
    assert.equal(pins.length, n);
    for (const view of windows()) {
      assert.equal(view.isFocusable(), false);
      if (archive) assert(view.webContents.getURL().includes('app.asar/.vite/renderer/'));
      assert(view.isVisible(), 'desktop window was never shown');
      assert(!view.isFocused());
      assert(
        await view.webContents.executeJavaScript(
          '!!window.desktopWidget && !window.pluginHostApi && !window.require'
        )
      );
    }
    return pins;
  }
  const hasCount = (view, count) =>
    view.webContents.executeJavaScript(
      '(document.getElementById("surface")?.shadowRoot?.textContent ?? document.body.innerText).includes(' +
        JSON.stringify(count + ' / 8') +
        ')'
    );
  await click('固定到桌面');
  await mounted(1);
  const remote = windows()[0];
  await until(() => hasCount(remote, 0), 'first remote snapshot');
  const point = await remote.webContents.executeJavaScript(
    '(() => {const r=document.getElementById("surface").shadowRoot.querySelector("button").getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()'
  );
  tap(remote.webContents, point);
  await until(() => hasCount(remote, 1), 'remote button');
  await capture('remote', remote.webContents);
  await measure('focus');
  await click('固定到桌面');
  const [a, b] = await mounted(2);
  assert(
    a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
    'Web widgets overlap'
  );
  const other = windows().find((w) => w !== remote);
  await until(() => hasCount(other, 1), 'declarative view');
  await other.webContents.executeJavaScript(
    'document.getElementById("surface").querySelector("button").click()'
  );
  await until(() => hasCount(remote, 2), 'shared worker state');
  tap(remote.webContents, point);
  await until(
    () => hasCount(other, 3),
    'api.widgets.refresh reaches the matching declarative desktop instance'
  );
  await capture('declarative', other.webContents);
  await measure('focus+summary');

  // The real appearance IPC targets only the isolated profile. Check a
  // material-only update, theme-only update and restoration without a remount.
  const initialAppearance = await run(async () => {
    const { theme, surfaceMode } = (await window.appConfigApi.getConfig()).appearance;
    return { theme, surfaceMode, hash: location.hash };
  });
  const openAppearance = async () => {
    await run(() => {
      location.hash = '/settings';
    });
    await until(
      () => run(() => !!document.querySelector('.settings-surface')),
      'open appearance settings'
    );
    await run(() =>
      document.querySelector('.settings-tile[data-tab="general"] .settings-tile__cover')?.click()
    );
    await until(
      () =>
        run(() => {
          if (document.querySelector('.settings-row gt-select')) return true;
          const general = document.querySelector('.settings-surface summary[aria-label="常规"]');
          if (!general) return false;
          general.click();
          return true;
        }),
      'general settings group'
    );
    await until(
      () =>
        run(() =>
          [...document.querySelectorAll('.settings-row')].some(
            (row) => row.textContent.includes('表面模式') && row.querySelector('gt-select')
          )
        ),
      'surface picker ready'
    );
  };
  const showDesktopPage = async () => {
    await run((hash) => {
      location.hash = hash;
    }, initialAppearance.hash);
    await until(
      () => run(() => !!document.querySelector('.desktop-config')),
      'desktop settings restored'
    );
  };
  await openAppearance();
  const snapshotTheme = (contents) =>
    contents.executeJavaScript(`(() => {
      const html = document.documentElement;
      const style = getComputedStyle(html);
      const body = getComputedStyle(document.body);
      const button = document.querySelector('#surface > button') ??
        document.querySelector('#surface')?.shadowRoot?.querySelector('button');
      const rgba = color => {
        const pixel = document.createElement('canvas').getContext('2d');
        pixel.fillStyle = color;
        pixel.fillRect(0,0,1,1);
        return [...pixel.getImageData(0,0,1,1).data];
      };
      return {
        theme: html.classList.contains('dark') ? 'dark' : html.classList.contains('light') ? 'light' : '',
        surfaceMode: html.classList.contains('surface-acrylic') ? 'acrylic' : html.classList.contains('surface-normal') ? 'normal' : '',
        action: style.getPropertyValue('--theme-action-bg').trim(),
        text: style.getPropertyValue('--theme-ink').trim(),
        fill: body.backgroundColor,
        hovered: button?.matches(':hover'),
        button: button && rgba(getComputedStyle(button).backgroundColor),
        ink: button && getComputedStyle(button).color
      };
    })()`);
  const setAppearance = async ({ theme, surfaceMode }) => {
    for (const [label, value, key] of [
      ['主题模式', theme, 'theme'],
      ['表面模式', surfaceMode, 'surfaceMode'],
    ]) {
      await run(
        async (name, target, property) => {
          const current = (await window.appConfigApi.getConfig()).appearance;
          if (current[property] === target) return;
          const row = [...document.querySelectorAll('.settings-row')].find(
            (item) => item.querySelector('.settings-row__label span')?.textContent === name
          );
          row
            .querySelector('gt-select')
            .dispatchEvent(new CustomEvent('gt-change', { detail: { value: target } }));
        },
        label,
        value,
        key
      );
      await until(
        () =>
          run(
            async (property, target) =>
              (await window.appConfigApi.getConfig()).appearance[property] === target,
            key,
            value
          ),
        'persist ' + label
      );
    }
    const states = await until(
      async () => {
        const values = await Promise.all(
          [main, remote.webContents, other.webContents].map(snapshotTheme)
        );
        return values.every((s) => s.theme === theme && s.surfaceMode === surfaceMode) && values;
      },
      'live desktop appearance ' + theme + '/' + surfaceMode
    );
    const [application, worker, summary] = states;
    assert(application.action && application.text);
    for (const widget of [worker, summary]) {
      assert.equal(widget.action, application.action);
      assert.equal(widget.text, application.text);
      assert.equal(widget.ink, 'rgb(32, 55, 70)');
      // The pointer from the last real click may still hover the remote
      // button. Compare each control with its actual interaction state.
      const expected =
        surfaceMode === 'acrylic'
          ? [102, 204, 255, widget.hovered ? 230 : 199]
          : widget.hovered
            ? [85, 189, 242, 255]
            : [102, 204, 255, 255];
      assert(
        widget.button.every((v, i) => Math.abs(v - expected[i]) <= 1),
        JSON.stringify(widget)
      );
    }
    assert.deepEqual(
      (await pinList()).map((pin) => pin.instanceId),
      [a.instanceId, b.instanceId]
    );
    assert.equal(windows().length, 2);
    assert(await hasCount(other, 3));
    return summary;
  };
  try {
    for (const theme of ['light', 'dark']) {
      const normal = await setAppearance({ theme, surfaceMode: 'normal' });
      await capture(theme + '-normal-web', other.webContents);
      const acrylic = await setAppearance({ theme, surfaceMode: 'acrylic' });
      assert.notEqual(acrylic.fill, normal.fill);
      await capture(theme + '-acrylic-web', other.webContents);
      await capture(theme + '-acrylic-remote', remote.webContents);
      await showDesktopPage();
      const settings = await run(() => {
        const style = getComputedStyle(document.querySelector('.desktop-config'));
        return {
          foreground: style.color,
          action: style.getPropertyValue('--theme-action-bg').trim(),
          material: document.documentElement.classList.contains('surface-acrylic'),
        };
      });
      assert.equal(
        settings.foreground,
        theme === 'dark' ? 'rgb(217, 237, 247)' : 'rgb(30, 70, 90)'
      );
      assert.equal(settings.action, acrylic.action);
      assert(settings.material);
      await capture(theme + '-acrylic-main');
      await openAppearance();
    }
  } finally {
    await setAppearance(initialAppearance);
    await showDesktopPage();
  }
  console.log(
    'DESKTOP_THEME_PASS main, declarative and remote keep live instances across four appearances'
  );

  // Exercise real BrowserWindow bounds and resize events. Only these test
  // process display descriptors change, never the user's display settings.
  const { screen } = electron;
  const originalDisplays = screen.getAllDisplays;
  const actual = originalDisplays.call(screen);
  const display = screen.getDisplayMatching(remote.getBounds());
  const windowsBefore = windows().map((view) => ({ view, bounds: view.getBounds() }));
  console.log(
    'Initial Web bounds',
    windowsBefore.map((w) => w.bounds)
  );

  const notifyDisplay = (d) =>
    screen.emit('display-metrics-changed', {}, d, ['workArea', 'scaleFactor']);
  for (const [width, height] of [
    [560, 482],
    [780, 530],
    [560, 482],
  ]) {
    const area = { x: display.workArea.x + 6, y: display.workArea.y + 8, width, height };
    try {
      const reduced = { ...display, workArea: area };
      screen.getAllDisplays = () => actual.map((d) => (d.id === display.id ? reduced : d));
      for (let i = 0; i < 5; i++) notifyDisplay(reduced);
      await delay(750);
      const [r1, r2] = windowsBefore.map(({ view }) => view.getBounds());
      assert(
        r1.x + r1.width <= r2.x ||
          r2.x + r2.width <= r1.x ||
          r1.y + r1.height <= r2.y ||
          r2.y + r2.height <= r1.y,
        'Web widgets must still fit independently after resolution change'
      );
      for (const { view } of windowsBefore) {
        const r = view.getBounds();
        console.log('Web desktop fitted', r, 'work area', area);
        assert(
          r.x >= area.x - 1 &&
            r.y >= area.y - 1 &&
            r.x + r.width <= area.x + area.width + 1 &&
            r.y + r.height <= area.y + area.height + 1,
          'Web widget outside the reduced desktop'
        );
        assert(await hasCount(view, 3));
      }
    } finally {
      screen.getAllDisplays = originalDisplays;
      notifyDisplay(display);
    }
    await delay(750);
    console.log(
      'Web pin bounds',
      (await pinList()).map(({ x, y, width, height }) => ({ x, y, width, height }))
    );
    for (const { view, bounds } of windowsBefore) {
      const after = view.getBounds();
      console.log('Web desktop recovery', bounds, after);
      for (const field of ['x', 'y', 'width', 'height'])
        assert(Math.abs(after[field] - bounds[field]) <= 1, 'Web restore drift in ' + field);
    }
  }
  console.log('Web display shrink and restore OK');
  const released = () =>
    until(
      async () => !windows().length && !(await metrics())?.remoteSessionCount,
      'release all sessions'
    );
  const restored = async () => {
    const pins = await mounted(2);
    assert.deepEqual(
      pins.map((p) => p.instanceId),
      [a.instanceId, b.instanceId]
    );
    for (const view of windows()) await until(() => hasCount(view, 3), 'restored count');
    assert.equal((await metrics()).remoteSessionCount, 1);
  };
  await update({ key: 'toggle' });
  await released();
  await update({ key: 'toggle' });
  await restored();
  await invoke('disablePlugin', example);
  await released();
  await invoke('enablePlugin', example);
  await restored();
  await invoke('desktopPins', { op: 'remove', pluginId: example, widgetId: 'focus' });
  await until(
    async () => windows().length === 1 && !(await metrics())?.remoteSessionCount,
    'one pin left'
  );
  await invoke('disablePlugin', example);
  await released();
  await installWorker(monitor, process.env.GUYANTOOLS_TEST_RESOURCES_DIR, [
    'ui.contribute',
    'system.metrics.read',
  ]);
  await showText('系统用量');
  await click('固定到桌面');
  const [pin] = await mounted(1);
  assert.equal(pin.pluginId, monitor);
  const usage = async () => {
    const [view] = windows();
    if (!view) return;
    return view.webContents.executeJavaScript(`(() => {
      const root = document.getElementById("surface");
      const surface = root?.shadowRoot;
      if (!surface?.querySelector(".usage")) return;
      return {
        values: [...surface.querySelectorAll(".metric strong")].map((el) => el.textContent),
        label: surface.querySelector("small")?.textContent,
        bars: surface.querySelectorAll(".chart i").length,
        clipped: root.scrollWidth > root.clientWidth || root.scrollHeight > root.clientHeight,
      };
    })()`);
  };
  await until(async () => {
    const data = await usage();
    return data?.values.length === 2 && data.values.every((value) => /^\d+%$/.test(value));
  }, 'real CPU and memory readings in restricted worker');
  const live = await usage();
  assert.equal(live.bars, 48);
  assert.equal(live.clipped, false);
  assert(live.values.every((value) => parseInt(value, 10) <= 100));
  await until(async () => (await usage())?.label !== live.label, 'incremental sampling');
  await measure('usage');
  await capture('resources', windows()[0].webContents);
  await update({ key: 'toggle' });
  await until(
    async () => !windows().length && !(await metrics(monitor))?.remoteSessionCount,
    'release monitor'
  );
  await update({ key: 'toggle' });
  assert.equal((await mounted(1))[0].instanceId, pin.instanceId);
  await until(async () => (await usage())?.values[1].endsWith('%'), 'resume monitor');
  await invoke('disablePlugin', monitor);
  await until(
    async () => !windows().length && !(await metrics(monitor))?.remoteSessionCount,
    'disable monitor'
  );
  assert.equal((await read()).generation, initial.generation);
  if (external) {
    const lyrics = path.join(external, 'desktop-lyrics');
    const declaration = JSON.parse(
      fs.readFileSync(path.join(lyrics, 'guyantools.plugin.json'), 'utf8')
    );
    await install(lyrics, declaration);
    await invoke('enablePlugin', declaration.id);
    await showText('桌面歌词');
    assert(!(await invoke('listNativeRuntimes')).some((r) => r.pluginId === declaration.id));
    await invoke('uninstallPlugin', declaration.id);
    console.log('DESKTOP_LYRICS_PASS independent installation and removal');
  }
  await click('开发桌面组件');
  await until(
    () =>
      run(
        () =>
          location.hash.includes('/plugins/docs?doc=desktop-widgets') &&
          document.querySelector('.plugin-docs')?.innerText.includes('Windows 桌面组件插件接口')
      ),
    'desktop developer documentation'
  );
  await capture('desktop-api');
  await invoke('stopNativeRuntime', engine);
  await until(async () => !(await engineHandles()).length, 'desktop engine shutdown');
  assert(!win.isFocused());
  if (shots && measurements.length)
    fs.writeFileSync(path.join(shots, 'web-samples.json'), JSON.stringify(measurements, null, 2), {
      flag: 'wx',
    });
  fs.writeFileSync(path.join(profile, 'passed'), 'ok', { flag: 'wx' });
  console.log(
    'DESKTOP_WIDGETS PASS route, native bridge, Remote UI, shared commands, live metrics, restore and shutdown'
  );
}
check()
  .then(() => app.quit())
  .catch((error) => {
    console.error('DESKTOP_WIDGETS FAIL', error);
    app.exit(1);
  });
