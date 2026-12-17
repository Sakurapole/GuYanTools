// Run node desktop/test/plugin-platform/widget-viewport-electron.cjs with existing .vite artifacts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const desktop = path.resolve(__dirname, '../..');
const entry = path.join(desktop, '.vite/build/index.js');
assert.ok(fs.existsSync(entry), 'Missing desktop .vite build');

// Set profile paths before launching Chromium. Only the process that created the directory removes it.
if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'gt-widget-viewport-'));
  const env = {
    ...process.env,
    APPDATA: root,
    LOCALAPPDATA: root,
    XDG_CONFIG_HOME: root,
    XDG_CACHE_HOME: root,
    GUYANTOOLS_USER_DATA: root,
    GT_VIEWPORT_ROOT: root,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const result = require('node:child_process').spawnSync(
      require('electron'),
      [
        '--user-data-dir=' + root,
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        __filename,
      ],
      { cwd: desktop, env, timeout: 115000, stdio: 'inherit', windowsHide: true }
    );
    if (result.error) throw result.error;
    process.exitCode = result.status || (fs.existsSync(path.join(root, 'passed')) ? 0 : 1);
  } finally {
    const target = fs.realpathSync(root);
    assert.equal(path.dirname(target), fs.realpathSync(tmpdir()));
    assert.match(path.basename(target), /^gt-widget-viewport-[a-z0-9]+$/i);
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
    assert.ok(!fs.existsSync(target));
  }
  return;
}
const { app, ipcMain, BrowserWindow, webContents, dialog, globalShortcut } = require('electron');
const profile =
  process.env.GT_VIEWPORT_ROOT ?? fs.mkdtempSync(path.join(tmpdir(), 'gt-widget-viewport-'));
assert.equal(path.dirname(fs.realpathSync(profile)), fs.realpathSync(tmpdir()));
assert.match(path.basename(profile), /^gt-widget-viewport-[a-z0-9]+$/i);
app.setAppPath(desktop);
for (const key of ['appData', 'userData', 'sessionData', 'logs', 'crashDumps'])
  app.setPath(key, profile);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
let blocked = 0;
app.on('session-created', (ses) => {
  ses.enableNetworkEmulation({ offline: true });
  ses.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, cb) => {
      blocked++;
      cb({ cancel: true });
    }
  );
});
const net = require('node:net');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const arg = Array.isArray(args[0]) ? args[0][0] : args[0];
  if ((typeof arg === 'string' && !/^\d+$/.test(arg)) || arg?.path)
    return connect.apply(this, args);
  blocked++;
  throw new Error('Offline viewport test');
};
// No system shortcuts or interactive windows while running the local fixture.
const { clipboard, nativeImage } = require('electron');
clipboard.availableFormats = () => [];
clipboard.readText = clipboard.readHTML = clipboard.readRTF = () => '';
clipboard.readImage = () => nativeImage.createEmpty();
clipboard.readBuffer = () => Buffer.alloc(0);
for (const root of [profile, path.join(profile, 'GuyanTools-dev')]) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, 'guyantools.config.json'),
    JSON.stringify({ features: { multiDeviceClipboard: { enabled: false } } })
  );
}
globalShortcut.register = () => true;
const show = new WeakMap();
app.on('browser-window-created', (_, window) => {
  show.set(window, window.showInactive.bind(window));
  window.show = window.showInactive = window.focus = () => {};
  window.webContents.setBackgroundThrottling(false);
});
dialog.showErrorBox = (title, message) => {
  console.error('VIEWPORT ERROR', title, message);
  app.exit(2);
};
setTimeout(() => {
  console.error('VIEWPORT TIMEOUT');
  app.exit(3);
}, 45000).unref();
const fixture = path.join(profile, 'viewport-fixture');
const id = 'guyantools.viewport-test';
const fixed = { colSpan: 3, rowSpan: 2 };
const sizes = {
  narrow: { colSpan: 2, rowSpan: 2 },
  standard: { colSpan: 3, rowSpan: 2 },
  wide: { colSpan: 4, rowSpan: 3 },
};
const custom = {
  id: 'custom',
  title: 'Surface',
  target: 'home',
  layout: 'fixed',
  render: 'custom',
  entry: 'dist/viewport.html',
  size: fixed,
};
const actions = [{ id: 'next', label: 'Next', commandId: id + '.next' }];
const cards = [
  custom,
  { ...custom, id: 'adaptive', title: 'Adaptive', layout: 'responsive', responsiveSizes: sizes },
  {
    id: 'readout',
    title: 'Readout',
    layout: 'responsive',
    responsiveSizes: sizes,
    target: 'home',
    dataCommandId: id + '.stats',
    actions,
  },
];
const manifest = {
  schemaVersion: '1.1',
  id,
  name: 'viewport-test',
  displayName: 'Viewport test',
  version: '1.0.0',
  pluginApiVersion: '1.0.0',
  uiApiVersion: '1.0.0',
  hostVersionRange: '>=1.0.0',
  trustLevel: 'sandboxed',
  runtime: 'hybrid',
  ui: { theme: 'guyantools', components: '@guyantools/plugin-ui' },
  entry: { ui: 'dist/viewport.html', worker: 'dist/worker.html' },
  permissions: ['ui.contribute', 'commands.execute'],
  capabilities: [],
  contributes: {
    widgets: cards,
    commands: ['next', 'stats'].map((name) => ({
      id: id + '.' + name,
      title: name,
      visibility: 'widget',
    })),
  },
};
fs.mkdirSync(path.join(fixture, 'dist'), { recursive: true });
fs.writeFileSync(path.join(fixture, 'guyantools.plugin.json'), JSON.stringify(manifest));
for (const name of ['viewport', 'worker'])
  fs.writeFileSync(
    path.join(fixture, 'dist', name + '.html'),
    '<!doctype html><html><body><button>Zero</button><output></output><script type=module src=./' +
      name +
      '.js></script></body></html>'
  );
fs.writeFileSync(
  path.join(fixture, 'dist/viewport.js'),
  'const {widget}=await window.pluginAPI.getContext();document.querySelector("output").textContent=widget.instanceId; const button=document.querySelector("button");button.onclick=()=>button.textContent="One";'
);
fs.writeFileSync(
  path.join(fixture, 'dist/worker.js'),
  'let count=0; const api=window.pluginAPI; await api.commands.register("' +
    id +
    '.next",()=>{count++;});await api.commands.register("' +
    id +
    '.stats",()=>({value:count,message:"Local",progress:42}));await api.lifecycle.ready();'
);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = (name, values) => console.log('VIEWPORT ' + name, JSON.stringify(values));
async function until(name, read, timeout = 9000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = await read();
    if (result) return result;
    await delay(60);
  }
  throw new Error('Timed out waiting for ' + name);
}
let win;
const run = (fn, ...args) =>
  win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
const invoke = (method, ...args) =>
  run((method, ...args) => window.pluginHostApi[method](...args), method, ...args);
const views = () =>
  webContents
    .getAllWebContents()
    .filter((w) => !w.isDestroyed() && w.getURL().endsWith('/viewport.html'));
async function inspect() {
  const result = [];
  for (const clip of win.contentView.children) {
    for (const child of clip.children) {
      const wc = child.webContents;
      if (!wc || wc.isDestroyed() || !wc.getURL().endsWith('/viewport.html')) continue;
      // The page can disappear during a scroll. Never await a dead renderer indefinitely.
      const instance = await Promise.race([
        wc.executeJavaScript('document.querySelector("output")?.textContent'),
        delay(350).then(() => null),
      ]);
      if (!instance || wc.isDestroyed()) continue;
      result.push({
        instance,
        id: wc.id,
        clip: clip.getBounds(),
        inner: child.getBounds(),
        visible: clip.getVisible() && child.getVisible(),
      });
    }
  }
  return result;
}
function geometry() {
  return run(() => {
    const rect = (el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    };
    const area = [...document.querySelectorAll('.comp-area')].find(
      (el) => getComputedStyle(el).visibility === 'visible'
    );
    if (!area) return null;
    const viewport = area.closest('gt-scrollbar')?.shadowRoot?.querySelector('[part=viewport]');
    return {
      width: innerWidth,
      height: innerHeight,
      viewport: viewport && rect(viewport),
      scroll: viewport?.scrollTop,
      extent: viewport?.scrollHeight,
      cards: [...area.querySelectorAll('.plugin-widget')].map((el) => ({
        label: el.querySelector('strong')?.textContent,
        rect: rect(el),
        surface:
          el.querySelector('.custom-plugin-widget') &&
          rect(el.querySelector('.custom-plugin-widget')),
        value: el.querySelector('.plugin-widget__value')?.textContent,
        dragging: el.closest('.grid-item').classList.contains('is-dragging'),
      })),
    };
  });
}
const category = 'viewport-fixtures';
async function seed() {
  await run(
    async (category, cards, id, sizes) => {
      await homeLayoutApi.createCategory({
        id: category,
        label: 'Viewport Lab',
        sortOrder: 1,
        icon: 'star',
      });
      const plan = [
        ['custom', 'fixed', 1, 1],
        ['adaptive', 'adaptive', 4, 1],
        ['readout', 'readout', 7, 1],
      ];
      for (let i = 0; i < 10; i++) plan.push(['custom', 'reserve' + i, 1, 4 + i * 2]);
      for (const [key, label, col, row] of plan) {
        const card = cards.find((c) => c.id === key);
        const size = card.size ?? sizes.standard;
        await homeLayoutApi.createWidget({
          id: 'test-' + label,
          categoryId: category,
          label,
          widgetType: 'plugin',
          sourceType: 'plugin',
          widgetConfig: { pluginId: id, widgetId: key, layout: card.layout },
          responsiveSizes: card.responsiveSizes ?? { narrow: size, standard: size, wide: size },
          col,
          row,
          preferredCol: col,
          preferredRow: row,
          priority: plan.findIndex((r) => r[1] === label) + 1,
          ...size,
          color: '#275271',
          hidden: false,
        });
      }
    },
    category,
    cards,
    id,
    sizes
  );
  const loaded = new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  await until('test category', () =>
    run(() => {
      const item = [...document.querySelectorAll('.category-item')].find((el) =>
        el.textContent.includes('Viewport Lab')
      );
      item?.dispatchEvent(new CustomEvent('gt-click', { bubbles: true }));
      return !!item;
    })
  );
  await until('home grid', async () => (await geometry())?.cards.length >= 3);
}
function matchBounds(grid, native) {
  const { viewport: v } = grid;
  assert.ok(v && grid.extent > v.height, 'test requires scrollable viewport');
  const expected = grid.cards
    .filter((c) => c.surface)
    .flatMap((c) => {
      const r = c.surface,
        x = Math.ceil(Math.max(0, r.x, v.x)),
        y = Math.ceil(Math.max(0, r.y, v.y));
      const width = Math.floor(Math.min(grid.width, v.x + v.width, r.x + r.width)) - x;
      const height = Math.floor(Math.min(grid.height, v.y + v.height, r.y + r.height)) - y;
      if (width <= 0 || height <= 0) return [];
      return [
        {
          instance: 'test-' + c.label,
          clip: { x, y, width, height },
          inner: {
            x: Math.floor(r.x) - x,
            y: Math.floor(r.y) - y,
            width: Math.ceil(r.width),
            height: Math.ceil(r.height),
          },
          visible: true,
        },
      ];
    });
  assert.ok(expected.length >= 2);
  const sort = (a, b) => a.instance.localeCompare(b.instance);
  assert.deepEqual(native.map(({ id, ...view }) => view).sort(sort), expected.sort(sort));
  assert.equal(views().length, expected.length);
}
async function settle(name) {
  const start = Date.now();
  let last;
  const snapshot = await until(name, async () => {
    try {
      const grid = await geometry();
      const native = await inspect();
      matchBounds(grid, native);
      return { grid, native };
    } catch (e) {
      last = e;
      return false;
    }
  }).catch((e) => {
    throw last ?? e;
  });
  report(name, {
    count: snapshot.native.length,
    ms: Date.now() - start,
    scroll: snapshot.grid.scroll,
  });
  return snapshot;
}
async function scroll(top) {
  await run((top) => {
    const area = [...document.querySelectorAll('.comp-area')].find(
      (el) => getComputedStyle(el).visibility === 'visible'
    );
    area.closest('gt-scrollbar').shadowRoot.querySelector('[part=viewport]').scrollTop = top;
  }, top);
  await until('scroll position', async () => Math.abs((await geometry()).scroll - top) < 2);
  return settle('scroll ' + top);
}
async function key(wc, key, code, number) {
  wc.debugger.attach('1.3');
  try {
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    for (const type of ['keyDown', 'keyUp'])
      await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
        type,
        key,
        code,
        windowsVirtualKeyCode: number,
        nativeVirtualKeyCode: number,
        text: type === 'keyDown' && key === 'Enter' ? '\r' : '',
      });
  } finally {
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
    wc.debugger.detach();
  }
}
async function keyboard(native) {
  const wc = webContents.fromId(native.find((v) => v.instance === 'test-fixed').id);
  assert.equal(await wc.executeJavaScript('typeof window.pluginHostApi'), 'undefined');
  assert.equal(await wc.executeJavaScript('typeof window.require'), 'undefined');
  await wc.executeJavaScript('document.querySelector("button").focus()');
  await key(wc, 'Enter', 'Enter', 13);
  await until(
    'custom keyboard',
    async () =>
      (await wc.executeJavaScript('document.querySelector("button").textContent')) === 'One'
  );
  const other = webContents.fromId(native.find((v) => v.instance === 'test-adaptive').id);
  assert.equal(
    await other.executeJavaScript('document.querySelector("button").textContent'),
    'Zero'
  );
  await run(() =>
    document
      .querySelector('.plugin-widget__actions gt-button')
      .shadowRoot.querySelector('button')
      .focus()
  );
  await key(win.webContents, 'Enter', 'Enter', 13);
  await until('declarative keyboard', async () =>
    (await geometry()).cards.some((c) => c.value === '1')
  );
  assert.equal(await run(() => document.querySelector('.plugin-widget progress').value), 42);
  report('keyboard', { custom: 'One', sibling: 'Zero', declarative: 1 });
}
const contextMismatches = [];
async function responsive() {
  for (const [width, mode] of [
    [960, 'narrow'],
    [1040, 'standard'],
    [1710, 'wide'],
    [1400, 'standard'],
  ]) {
    win.setContentSize(width, 720);
    await until('window ' + mode, async () => Math.abs((await geometry()).width - width) < 2);
    await delay(440);
    const { grid, native } = await settle(mode);
    const wc = webContents.fromId(native.find((view) => view.instance === 'test-adaptive').id);
    const context = await wc.executeJavaScript('window.pluginAPI.getContext().then(c=>c.widget)');
    const card = (label) => grid.cards.find((c) => c.label === label).rect;
    const fixedRect = card('fixed');
    const adaptive = card('adaptive');
    const readout = card('readout');
    assert.ok(
      Math.abs(adaptive.width - readout.width) < 1 && Math.abs(adaptive.height - readout.height) < 1
    );
    const unit = (fixedRect.width + 8) / 3;
    assert.ok(
      Math.abs((adaptive.width + 8) / unit - sizes[mode].colSpan) < 0.04,
      'responsive columns'
    );
    assert.ok(
      Math.abs((adaptive.height + 8) / unit - sizes[mode].rowSpan) < 0.04,
      'responsive rows'
    );
    assert.equal(context.widgetId, 'adaptive');
    assert.equal(context.instanceId, 'test-adaptive');
    const expected = sizes[mode];
    assert.deepEqual(
      { colSpan: delivered.colSpan, rowSpan: delivered.rowSpan },
      expected,
      'renderer must deliver responsive grid size'
    );
    if (context.colSpan !== expected.colSpan || context.rowSpan !== expected.rowSpan) {
      contextMismatches.push({
        delivered,
        width,
        viewId: wc.id,
        expected,
        actual: { colSpan: context.colSpan, rowSpan: context.rowSpan },
      });
    }
    report('layout', {
      width,
      mode,
      context,
      viewId: wc.id,
      fixed: Math.round(fixedRect.width),
      adaptive: Math.round(adaptive.width),
      readout: Math.round(readout.width),
    });
  }
}
async function drag() {
  const card = (await geometry()).cards.find((c) => c.label === 'fixed');
  const x = Math.round(card.rect.x + 28),
    y = Math.round(card.rect.y + 16);
  const debug = win.webContents.debugger;
  debug.attach('1.3');
  const mouse = (type, offset = 0) =>
    debug.sendCommand('Input.dispatchMouseEvent', {
      type,
      x: x + offset,
      y,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
    });
  try {
    const start = Date.now();
    await mouse('mousePressed');
    await until('drag begins', async () => (await geometry()).cards.some((c) => c.dragging));
    await until('native views suspended', () => !views().length);
    const hiddenMs = Date.now() - start;
    await mouse('mouseMoved', 60);
    await until('drag position', async () =>
      (await geometry()).cards.some((c) => c.dragging && c.rect.x > card.rect.x + 32)
    );
    assert.equal((await inspect()).length, 0);
    await mouse('mouseMoved');
    await mouse('mouseReleased');
    report('drag', { hiddenMs, travel: 60 });
  } finally {
    debug.detach();
  }
  await until('released', async () => !(await geometry()).cards.some((c) => c.dragging));
  await delay(300);
  await settle('drop');
}
async function overlay() {
  const start = Date.now();
  await run(() => {
    const button = document
      .querySelector('.plugin-widget gt-icon-button[title=卡片菜单]')
      .shadowRoot.querySelector('button');
    button.focus();
  });
  await key(win.webContents, 'Enter', 'Enter', 13);
  await until('card menu', () => run(() => !!document.querySelector('gt-menu[visible]')));
  await until('overlay hides views', () => !views().length);
  const hiddenMs = Date.now() - start;
  assert.equal((await inspect()).length, 0);
  await key(win.webContents, 'Escape', 'Escape', 27);
  await until('escape closes menu', () => run(() => !document.querySelector('gt-menu[visible]')));
  report('overlay', { hiddenMs });
  await settle('escape');
}
async function selectCategory(lab) {
  await run((lab) => {
    const item = [...document.querySelectorAll('.category-item')].find(
      (el) => el.textContent.includes('Viewport Lab') === lab
    );
    item.dispatchEvent(new CustomEvent('gt-click', { bubbles: true }));
  }, lab);
  await until('category transition', () =>
    run(
      (lab) =>
        !document.querySelector('.incoming-page') &&
        document.querySelector('.category-item.active')?.textContent.includes('Viewport Lab') ===
          lab,
      lab
    )
  );
  await until('category switch', async () => (await geometry())?.cards.length > 0 === lab);
}
async function limits() {
  await selectCategory(false);
  await until('hidden category cleanup', () => !views().length);
  const listenerCounts = () => [
    win.listenerCount('resize'),
    win.listenerCount('hide'),
    win.webContents.listenerCount('did-start-navigation'),
  ];
  const beforeListeners = listenerCounts();
  const baseline = win.contentView.children.length;
  const mount = (n) =>
    invoke('mountWidget', {
      pluginId: id,
      widgetId: 'custom',
      instanceId: 'test-reserve' + n,
      colSpan: 3,
      rowSpan: 2,
      bounds: { x: 120 + 120 * (n % 4), y: 160 + 120 * Math.floor(n / 4), width: 100, height: 100 },
    });
  const start = Date.now();
  const results = await Promise.allSettled(Array.from({ length: 9 }, (_, i) => mount(i)));
  const failed = results.findIndex((result) => result.status === 'rejected');
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 8);
  assert.match(String(results[failed].reason), /PLUGIN_WIDGET_VIEW_LIMIT/);
  assert.equal(views().length, 8);
  assert.equal((await inspect()).length, 8);
  const freed = failed === 0 ? 1 : 0;
  await invoke('unmountWidget', 'test-reserve' + freed);
  await until('slot released', () => views().length === 7);
  await mount(failed);
  assert.equal((await inspect()).length, 8);
  report('quota', { requested: 9, accepted: 8, reused: 1, ms: Date.now() - start });
  await invoke('disablePlugin', id);
  await until('disable releases views', () => views().length === 0);
  assert.equal(win.contentView.children.length, baseline);
  assert.deepEqual(listenerCounts(), beforeListeners);
  report('cleanup', {
    views: views().length,
    attachedDelta: win.contentView.children.length - baseline,
    listenerDelta: listenerCounts().map((n, i) => n - beforeListeners[i]),
  });
  await invoke('enablePlugin', id);
  await selectCategory(true);
  await delay(450);
  await settle('restored');
}
// Observe only the fixture size. The original handler still validates and performs the update.
let delivered;
const register = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => {
  if (!['plugin-host:mount-widget', 'plugin-host:widget-bounds'].includes(channel))
    return register(channel, handler);
  return register(channel, async (event, input) => {
    const result = await handler(event, input);
    if (input.pluginId === id && input.instanceId === 'test-adaptive')
      delivered = { channel, colSpan: input.colSpan, rowSpan: input.rowSpan };
    return result;
  });
};
require(entry);
async function check() {
  await app.whenReady();
  for (const key of ['appData', 'sessionData', 'userData'])
    assert.ok(app.getPath(key) === profile || app.getPath(key).startsWith(profile + path.sep), key);
  setTimeout(() => ipcMain.emit('splash:enter-app'), 1100);
  win = await until(
    'main window',
    () =>
      BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('main_window/index.html')
      ),
    25000
  );
  win.setOpacity(0);
  win.setFocusable(false);
  win.setIgnoreMouseEvents(true);
  win.setSkipTaskbar(true);
  win.setMinimumSize(600, 400);
  win.setContentSize(1400, 720);
  show.get(win)();
  await until('home', () => run(() => !!document.querySelector('.comp-area')));
  await invoke('registerLocalPlugin', fixture, manifest.permissions);
  await invoke('enablePlugin', id);
  await seed();
  await until('declarative value', async () =>
    (await geometry())?.cards.some((c) => c.value === '0')
  );
  await until(
    'custom surfaces',
    async () => (await inspect()).filter((v) => v.visible && v.instance).length >= 4
  );
  const initial = await settle('initial');
  await keyboard(initial.native);
  const clipped = await scroll(100);
  const before = initial.native.find((v) => v.instance === 'test-fixed');
  const after = clipped.native.find((v) => v.instance === 'test-fixed');
  assert.equal(before.id, after.id);
  assert.equal(before.inner.height, after.inner.height);
  assert.ok(after.inner.y < -20);
  report('partial', { clip: after.clip, inner: after.inner });
  await scroll(240);
  await scroll(0);
  await responsive();
  await overlay();
  await drag();
  await limits();
  await invoke('disablePlugin', id);
  await until('cleanup', () => !views().length);
  report('offline', { blocked });
  if (contextMismatches.length) report('context mismatch', contextMismatches);
  assert.deepEqual(
    contextMismatches,
    [],
    'widget context must match rendered spans after in-place resize'
  );
  report('PASS', { blocked });
  fs.writeFileSync(path.join(profile, 'passed'), 'ok');
  app.quit();
}
check().catch(async (error) => {
  console.error('VIEWPORT FAIL', error);
  if (win && !win.isDestroyed() && !contextMismatches.length) {
    try {
      const grid = await geometry();
      report('diagnostic', {
        width: grid?.width,
        scroll: grid?.scroll,
        cards: grid?.cards.length,
        views: await inspect(),
      });
    } catch {}
  }
  process.exitCode = 1;
  app.quit();
});
