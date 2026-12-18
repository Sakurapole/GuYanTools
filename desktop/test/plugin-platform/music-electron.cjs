// Run node desktop/test/plugin-platform/music-electron.cjs after the desktop and music example builds.

const electron = require('electron');

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const desktop = path.resolve(__dirname, '../..');
const crypto = require('node:crypto');
const { withMusicPage } = require('./playback-page.cjs');
const { createLegacyMusicFixture } = require('./fixtures/music-legacy/index.cjs');
const dist = path.resolve(desktop, '../examples/music-player/dist');
const manifest = require(path.join(dist, 'guyantools.plugin.json'));
const id = manifest.id;
assert.equal(id, 'guyantools.music-player');
assert.equal(manifest.runtime, 'worker');
assert.equal(manifest.workerRuntime, 'pooled');
assert.equal(manifest.executionApiVersion, 1);
assert.deepEqual(manifest.entry, { worker: 'dist/worker.js' });
assert(manifest.permissions.includes('media.playback'));
const widget = manifest.contributes.widgets.find((w) => w.id === 'player');
assert.equal(widget?.render, 'remote');
assert.equal(widget.remoteUiVersion, 1);
assert.equal(widget.pageId, 'main');
assert(manifest.contributes.pages.some((p) => p.id === 'main'));
// Widget entries are logical bundle keys, not standalone JS files.
if (!process.versions.electron) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-remote-bench-'));
  const env = {
    ...process.env,
    APPDATA: profile,
    LOCALAPPDATA: profile,
    XDG_CONFIG_HOME: profile,
    XDG_CACHE_HOME: profile,
    GUYANTOOLS_USER_DATA: profile,
    GT_BENCH_ROOT: profile,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const sha256 = crypto.createHash('sha256')
      .update(fs.readFileSync(path.join(dist, 'worker.js'))).digest('hex');
    fs.writeFileSync(path.join(profile, 'approved-cohorts.json'),
      JSON.stringify([{ pluginId: manifest.id, sha256, cohort: 'test' }]));
    const child = require('node:child_process').spawnSync(
      electron,
      [
        '--user-data-dir=' + profile,
        '--mute-audio',
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        __filename,
        ...process.argv.slice(2),
      ],
      { cwd: desktop, env, windowsHide: true, timeout: 165000, stdio: 'inherit' }
    );
    if (child.error) throw child.error;
    // Electron may exit with 0 after a failed check followed by a graceful app.quit().
    process.exitCode = child.status === 0 && fs.existsSync(path.join(profile, 'passed')) ? 0 : 1;
  } finally {
    const target = fs.realpathSync(profile);
    assert.equal(path.dirname(target), fs.realpathSync(os.tmpdir()));
    assert.match(path.basename(target), /^gt-remote-bench-[a-zA-Z0-9]+$/);
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
  return;
}
const { app, BrowserWindow, dialog, globalShortcut, ipcMain, webContents } = electron;
const profile = process.env.GT_BENCH_ROOT;
assert(
  profile && /^gt-remote-bench-[a-zA-Z0-9]+$/.test(path.basename(profile)) &&
    !fs.lstatSync(profile).isSymbolicLink(),
  'Launch with node for profile isolation'
);
assert.equal(process.env.GUYANTOOLS_USER_DATA, profile);
assert.equal(path.dirname(fs.realpathSync(profile)), fs.realpathSync(os.tmpdir()));
assert(!app.isPackaged);
const fixture = path.join(profile, 'music-player');
app.setAppPath(desktop);
for (const key of ['appData', 'userData', 'sessionData', 'logs', 'crashDumps'])
  app.setPath(key, profile);
fs.cpSync(dist, path.join(fixture, 'dist'), { recursive: true });
fs.copyFileSync(
  path.join(dist, 'guyantools.plugin.json'),
  path.join(fixture, 'guyantools.plugin.json')
);
const prior = createLegacyMusicFixture(dist, profile);
const audioOrigin = 'https://platform-audio.invalid/';
const packageRoots = [fixture, prior.root].map((root) => pathToFileURL(root + path.sep).href);
const pluginViews = new Set();
const audioViews = new Set();
const matching = (match) => webContents.getAllWebContents().filter(
  (contents) => !contents.isDestroyed() && match(contents.getURL())
);
const poolHosts = () => matching((url) => url.startsWith('data:text/html') && url.includes('gt-pool'));
const outputs = () => matching((url) => url.startsWith(audioOrigin));
function noPrivateViews() {
  assert.deepEqual([...pluginViews], [], 'A package entry opened in a dedicated WebContents');
}

// Keep the real shell, pool, playback service and plugin IPC. Suppress desktop integration.
app.commandLine.appendSwitch('mute-audio');
// Keep the transparent test window eligible for rendering without activating it.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.on('session-created', (session) => {
  session.enableNetworkEmulation({ offline: true });
  session.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    // This origin is handled in-process by the platform audio partition.
    ({ url }, callback) => callback({ cancel: !url.startsWith(audioOrigin) })
  );
});
global.fetch = async () => {
  throw Error('Offline smoke test');
};
const { Socket } = require('node:net');
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof options?.path !== 'string' && !(typeof options === 'string' && !/^\d+$/.test(options)))
    throw Error('Offline smoke test');
  return connect.apply(this, args);
};
const { clipboard, nativeImage } = electron;
clipboard.availableFormats = () => [];
clipboard.readText = clipboard.readHTML = clipboard.readRTF = () => '';
clipboard.readBuffer = () => Buffer.alloc(0);
clipboard.readImage = () => nativeImage.createEmpty();
for (const root of [profile, path.join(profile, 'GuyanTools-dev')]) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, 'guyantools.config.json'),
    JSON.stringify({ features: { multiDeviceClipboard: { enabled: false } } })
  );
}
globalShortcut.register = () => true;
globalShortcut.unregister = globalShortcut.unregisterAll = () => {};
app.setLoginItemSettings = () => {};
const isolated = Object.create(electron);
Object.defineProperty(isolated, 'Tray', {
  value: class extends EventEmitter {
    setToolTip() {}
    destroy() {}
  },
});
const showWithoutFocus = new WeakMap();
app.on('web-contents-created', (_, contents) => {
  contents.setAudioMuted(true);
  // Observe even short-lived navigations; final process counts alone miss them.
  const viewId = contents.id;
  const observe = (url) => {
    if (typeof url !== 'string') return;
    if (packageRoots.some((root) => url.startsWith(root))) pluginViews.add(viewId);
    if (url.startsWith(audioOrigin)) audioViews.add(viewId);
  };
  contents.on('did-start-navigation', (_event, details) => observe(details?.url ?? details));
  contents.on('did-navigate', (_event, url) => observe(url));
  contents.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit')
      console.error('MUSIC renderer exit', contents.id, details.reason);
  });
});
app.on('browser-window-created', (_, win) => {
  win.setOpacity(0);
  win.setSkipTaskbar(true);
  win.setFocusable(false);
  win.setIgnoreMouseEvents(true);
  win.webContents.setBackgroundThrottling(false);
  showWithoutFocus.set(win, win.showInactive.bind(win));
  win.show = win.showInactive = win.focus = () => {};
});
dialog.showErrorBox = (title, message) => {
  console.error('MUSIC startup', title, message);
  app.exit(2);
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(read, label) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const value = await read();
    if (value) return value;
    await delay(100);
  }
  throw Error('Timed out waiting for ' + label);
}
function evaluate(contents, fn, ...args) {
  assert(contents.isAudioMuted(), 'Unmuted WebContents ' + contents.id);
  return contents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
}
const timeout = setTimeout(() => {
  console.error('MUSIC TIMEOUT');
  app.exit(3);
}, 150000);
timeout.unref();
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function (request, ...args) {
  return request === 'electron' ? isolated : originalLoad.call(this, request, ...args);
};
try {
  require(path.join(desktop, '.vite/build/index.js'));
} catch (error) {
  console.error(error);
  app.exit(1);
} finally {
  Module._load = originalLoad;
}
let run, invoke;
async function createCard() {
  const list = () =>
    run(
      async (id) =>
        (await window.homeLayoutApi.getHomeLayout()).categories
          .flatMap((c) => c.widgets)
          .filter((w) => w.widgetConfig?.pluginId === id && w.widgetConfig.widgetId === 'player')
          .map((w) => w.id),
      id
    );
  const before = await list();
  await run(() => {
    document.querySelector('.comp-area').dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 500,
        clientY: 370,
      })
    );
  });
  await until(
    () =>
      run(() => {
        const button = [...document.querySelectorAll('body *')]
          .reverse()
          .find(
            (el) =>
              el.textContent.trim() === '新建组件' &&
              !el.closest('gt-dialog') &&
              el.getBoundingClientRect().width
          );
        button?.click();
        return !!button;
      }),
    'create menu'
  );
  for (const [i, value] of ['plugin', id, widget.id].entries()) {
    await until(
      () =>
        run(
          (index, key) => {
            const form = [...document.querySelectorAll('.widget-size-picker__form')].find(
              (el) => !el.closest('gt-dialog')
            );
            const select = form?.querySelectorAll('gt-select')[index];
            select?.dispatchEvent(new CustomEvent('gt-change', { detail: { value: key } }));
            return !!select;
          },
          i,
          value
        ),
      'picker ' + value
    );
  }
  await delay(160);
  await run(() =>
    [...document.querySelectorAll('.widget-size-picker__footer gt-button:last-child')]
      .find((el) => !el.closest('gt-dialog'))
      .click()
  );
  return until(
    async () => (await list()).find((key) => !before.includes(key)),
    'persist music instance'
  );
}
async function scrollCard(mode) {
  return run((mode) => {
    const area = document.querySelector('.comp-area');
    const viewport = area
      .closest('.comp-area-viewport')
      .shadowRoot.querySelector('[part=viewport]');
    const fixtureName = 'data-music-scroll-fixture';
    let fixture = area.querySelector('[' + fixtureName + ']');
    if (mode === 'partial' && !fixture) {
      fixture = document.createElement('div');
      fixture.setAttribute(fixtureName, '');
      fixture.setAttribute('aria-hidden', 'true');
      fixture.style.cssText = [
        'position:absolute',
        'inset:0 auto auto 0',
        'width:1px',
        'height:' + Math.max(viewport.clientHeight * 4, 2400) + 'px',
        'pointer-events:none',
        'visibility:hidden',
      ].join(';');
      area.appendChild(fixture);
    }
    if (mode !== 'reset' && viewport.scrollHeight <= viewport.clientHeight)
      throw Error('Scroll fixture did not create viewport scroll range');
    const card = document.querySelector('.remote-plugin-widget');
    const box = card.getBoundingClientRect();
    const viewportBox = viewport.getBoundingClientRect();
    const top = viewport.scrollTop + box.top - viewportBox.top;
    const maxScroll = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    if (mode === 'reset') {
      viewport.scrollTop = 0;
      fixture?.remove();
      if (viewport.scrollTop !== 0) throw Error('Viewport did not reset to the top');
      return 0;
    }
    const delta = mode === 'partial' ? Math.max(1, Math.min(40, box.height / 2)) : box.height + 20;
    viewport.scrollTop = Math.min(maxScroll, top + delta);
    if (viewport.scrollTop <= 0) throw Error(mode + ' scroll did not move viewport');
    return viewport.scrollTop;
  }, mode);
}
async function check() {
  await app.whenReady();
  assert.ok(
    app.getPath('userData') === profile || app.getPath('userData').startsWith(profile + path.sep)
  );
  setTimeout(() => ipcMain.emit('splash:enter-app'), 1100);
  const win = await until(
    () =>
      BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('main_window/index.html')
      ),
    'main shell'
  );
  run = (fn, ...args) => evaluate(win.webContents, fn, ...args);
  invoke = (method, ...args) =>
    run((method, ...args) => window.pluginHostApi[method](...args), method, ...args);
  await until(() => run(() => !!document.querySelector('.comp-area')), 'home');
  assert.equal(win.getOpacity(), 0);
  win.setContentSize(1200, 820);
  showWithoutFocus.get(win)();
  await until(() => win.isVisible() && run(() => !document.hidden), 'transparent shell');
  assert(!win.isFocused());
  console.log('MUSIC isolated shell ready');
  const metrics = async () =>
    (await invoke('listPluginRuntimeMetrics')).find((row) => row.pluginId === id);
  const installed = async () => (await invoke('listPlugins')).find((row) => row.manifest.id === id);
  const page = (inspect) => withMusicPage({ run, invoke, until, id }, inspect);
  const withoutPlayback = manifest.permissions.filter((p) => p !== 'media.playback');
  async function expectSessions(count) {
    await until(async () => {
      const row = await metrics();
      return row?.remoteSessionCount === count && row.runtimeCount === 1;
    }, count + ' remote sessions on one pooled runtime');
    noPrivateViews();
  }
  async function expectOutput() {
    const output = await until(() => outputs()[0], 'platform audio output');
    assert.equal(outputs().length, 1);
    assert(output.isAudioMuted(), 'Smoke test must never produce audible output');
    return output;
  }
  async function disable() {
    await invoke('disablePlugin', id);
    await until(async () => {
      const row = await metrics();
      return row?.runtimeCount === 0 && row.remoteSessionCount === 0 && row.processCount === 0 &&
        !outputs().length;
    }, 'released music context, sessions and playback');
    await until(() => run(() => ![...document.querySelectorAll('.remote-plugin-widget')]
      .some((host) => host.shadowRoot?.querySelector('.record'))), 'disabled cards detached');
    // The physical pool can remain warm and can serve unrelated plugins.
    noPrivateViews();
  }
  async function refuseLegacy() {
    // Registration may preserve incompatible metadata. Execution must be
    // explicitly refused, never mistaken for a missing file or a timeout.
    let refused = false;
    try {
      const record = await invoke('registerLocalPlugin', prior.root, prior.manifest.permissions);
      const result = record.status === 'incompatible' ? record : await invoke('enablePlugin', id);
      refused = result.status === 'incompatible';
    } catch (error) {
      assert.match(String(error), /RUNTIME_INCOMPATIBLE|LEGACY_[A-Z_]*(?:BLOCKED|DISABLED|UNSUPPORTED)|MIGRATION_REQUIRED/);
      refused = true;
    }
    assert(refused, 'Legacy HTML runtime was accepted');
    const record = await installed();
    assert(!record?.enabled, 'Legacy music must not run');
    if (record) assert.equal((await metrics()).runtimeCount, 0);
    assert.equal(outputs().length, 0);
    noPrivateViews();
  }
  async function expectDenied() {
    assert(!(await installed()).approvedPermissions.includes('media.playback'));
    await page(async ({ wait }) => {
      const state = await wait((s) => s.disabled && s.text.includes('媒体播放'), 'permission guidance');
      assert(!state.playing && !state.rate);
      assert.equal(state.tracks, 6);
      assert.equal(state.actions.get('track-sunset').props.disabled, true);
      assert.equal(state.actions.get('volume').props.disabled, true);
      assert.equal(outputs().length, 0);
    });
  }

  // Shadow content is painted in the real main window, not a separate card webContents.
  const player = (index = 0, op = 'read', value) =>
    run(
      (index, op, value) => {
        const host = document.querySelectorAll('.remote-plugin-widget')[index];
        const root = host?.shadowRoot;
        const el = root?.querySelector('.record');
        if (!el) return { waiting: host?.parentElement?.textContent || 'no host' };
        const get = (s) => el.querySelector(s);
        const progress = get('.timeline input');
        const level = get('.volume input');
        if (op === 'click') get(value).click();
        if (op === 'range') {
          const slider = get(value.selector);
          slider.focus();
          for (const n of value.steps) {
            slider.valueAsNumber = n;
            slider.dispatchEvent(new Event('input', { bubbles: true }));
          }
          slider.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (op === 'mark') window.__musicElement = el;
        if (op === 'menu') {
          const box = host.getBoundingClientRect();
          host.dispatchEvent(
            new MouseEvent('contextmenu', {
              button: 2,
              bubbles: true,
              cancelable: true,
              clientX: box.x + box.width / 2,
              clientY: box.y + 10,
            })
          );
        }
        if (op === 'transition') {
          const cell = host.closest('.grid-item');
          const original = cell.style.transform;
          cell.style.transform = original + ' translateX(20px)';
          setTimeout(() => (cell.style.transform = original), 320);
        }
        const box = host.getBoundingClientRect();
        const menu = [
          ...document.querySelectorAll('[role=menu],.context-menu-branch,[part=panel]'),
        ].find((m) => m.textContent.includes('编辑组件') && m.offsetWidth);
        const r = menu?.getBoundingClientRect();
        const x = r && Math.max(box.x, r.x) + 6;
        const y = r && Math.max(box.y, r.y) + 6;
        const buttons = [...el.querySelectorAll('button,input')]
          .filter((c) => c.offsetWidth)
          .map((c) => c.getBoundingClientRect());
        const overlap = buttons.some((a, i) =>
          buttons
            .slice(i + 1)
            .some(
              (b) =>
                Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
            )
        );
        return {
          title: get('h1')?.textContent,
          playing: get('.play')?.ariaLabel === '暂停',
          position: progress?.valueAsNumber,
          duration: Number(progress?.max),
          seekable: progress?.disabled === false,
          disabled: get('.play')?.disabled,
          warning: get('.warning')?.textContent.trim(),
          volume: level?.valueAsNumber,
          muted: get('.volume button')?.ariaLabel === '取消静音',
          liked: get('.like')?.getAttribute('aria-pressed') === 'true',
          cover: get('.sleeve')?.naturalWidth,
          overlap,
          buttons: buttons.length,
          same: window.__musicElement === el && el.isConnected,
          menuHit:
            !!r &&
            x < box.right &&
            y < box.bottom &&
            menu.contains(document.elementFromPoint(x, y)),
          box: box.toJSON(),
        };
      },
      index,
      op,
      value
    );
  async function expectCard(index, match, label) {
    let last;
    try {
      return await until(async () => {
        last = await player(index);
        return last.title && match(last) && last;
      }, label);
    } catch (error) {
      console.log('MUSIC card failure', last, await metrics());
      throw error;
    }
  }
  const ids = () =>
    run(
      async (id) =>
        (await window.homeLayoutApi.getHomeLayout()).categories
          .flatMap((c) => c.widgets)
          .filter((w) => w.widgetConfig?.pluginId === id)
          .map((w) => w.id),
      id
    );
  await refuseLegacy();
  await invoke('registerLocalPlugin', fixture, withoutPlayback);
  await invoke('enablePlugin', id);
  await expectDenied();
  assert.equal(audioViews.size, 0, 'Denied activation must not even briefly start playback');
  const audit = await invoke('listAuditEvents', id);
  assert(!audit.some((e) => e.result === 'denied' && /media[.:]playback/.test(e.operation)));
  await invoke('approvePermissions', id, manifest.permissions);
  assert((await installed()).approvedPermissions.includes('media.playback'));
  const first = await createCard();
  await expectCard(0, (s) => s.cover && !s.disabled && !s.playing && s.title === '落日航线', 'approved card');
  assert.deepEqual(await ids(), [first]);
  await expectSessions(1);
  const pool = await until(() => poolHosts()[0], 'shared gt-pool host');
  assert.equal(audioViews.size, 0, 'Approval must not autoplay');
  console.log('MUSIC PASS legacy refusal, pooled upgrade and separate playback consent');
  await player(0, 'mark');
  await player(0, 'click', '.play');
  await expectCard(0, (s) => s.playing && s.seekable && s.duration > 58 && s.position > 0, 'remote playing');
  await expectOutput();
  await player(0, 'click', '.transport button:last-child');
  await expectCard(0, (s) => s.title === '雾林漫步' && s.duration > 65 && s.seekable && s.playing, 'next');
  await player(0, 'click', '.transport button:first-child');
  await expectCard(0, (s) => s.title === '落日航线' && s.duration > 58 && s.seekable && s.playing, 'previous');
  await player(0, 'click', '.like');
  await expectCard(0, (s) => s.liked, 'favorite');
  // Exercise Chromium pointer capture and keyboard input, not just synthetic change events.
  const debuggerClient = win.webContents.debugger;
  debuggerClient.attach('1.3');
  try {
    await debuggerClient.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    const point = await run(() => {
      const host = document.querySelector('.remote-plugin-widget');
      const vol = host.shadowRoot.querySelector('.volume input').getBoundingClientRect();
      const head = host
        .closest('.plugin-widget')
        .querySelector('header strong')
        .getBoundingClientRect();
      return {
        x: vol.x + vol.width / 2,
        y: vol.y + vol.height / 2,
        headerX: head.x + 18,
        headerY: head.y + head.height / 2,
      };
    });
    const mouse = (type, x, y) =>
      debuggerClient.sendCommand('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
      });
    await mouse('mousePressed', point.x - 6, point.y);
    await mouse('mouseMoved', point.x + 7, point.y);
    await mouse('mouseReleased', point.x + 7, point.y);
    const thumb = await expectCard(0, (s) => s.volume > 55 && !s.muted, 'drag volume');
    assert(!(await run(() => !!document.querySelector('.grid-item.is-dragging'))));
    for (const type of ['keyDown', 'keyUp'])
      await debuggerClient.sendCommand('Input.dispatchKeyEvent', {
        type,
        key: 'ArrowLeft',
        code: 'ArrowLeft',
        windowsVirtualKeyCode: 37,
        nativeVirtualKeyCode: 37,
      });
    await expectCard(0, (s) => s.volume === thumb.volume - 1, 'keyboard volume');
    await mouse('mousePressed', point.headerX, point.headerY);
    await until(
      () => run(() => !!document.querySelector('.grid-item.is-dragging')),
      'grid drag active'
    );
    await mouse('mouseMoved', point.headerX + 12, point.headerY + 8);
    await delay(100);
    assert((await player()).same, 'card remains connected during grid drag');
    await mouse('mouseReleased', point.headerX + 12, point.headerY + 8);
    await until(
      () => run(() => !document.querySelector('.grid-item.is-dragging')),
      'grid drag released'
    );
    await delay(350);
    assert((await player()).same, 'same card after grid drop');
    console.log('MUSIC PASS pointer, keyboard volume and grid drag continuity');
  } finally {
    debuggerClient.detach();
  }
  await player(0, 'range', { selector: '.volume input', steps: [52, 36, 47, 37] });
  await player(0, 'range', { selector: '.timeline input', steps: [3, 7, 9, 17] });
  await player(0, 'click', '.volume button');
  await expectCard(
    0,
    (s) => s.muted && s.volume === 37 && s.position >= 17 && s.position < 21,
    'volume seek and mute'
  );
  await player(0, 'click', '.volume button');
  await expectCard(0, (s) => !s.muted && s.position > 17.5, 'progress');
  console.log('MUSIC PASS upgrade, cover, playback, seeking, volume, favorite');
  const screenShot = async (name) => {
    if (!process.env.GT_MUSIC_SCREENSHOTS) return;
    const { x, y, width, height } = (await player()).box;
    const area = {
      x: Math.floor(x) - 6,
      y: Math.floor(y) - 38,
      width: Math.ceil(width) + 12,
      height: Math.ceil(height) + 125,
    };
    const image = await win.webContents.capturePage(area);
    fs.writeFileSync(path.join(process.env.GT_MUSIC_SCREENSHOTS, name + '.png'), image.toPNG());
  };
  await screenShot('playing');
  await player(0, 'menu');
  const before = await expectCard(0, (s) => s.menuHit && s.same, 'menu covers player');
  await delay(1150);
  const under = await player();
  assert(under.menuHit && under.same && under.position > before.position, 'progress under menu');
  await screenShot('menu');
  await run(() => {
    document.body.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, clientX: 3, clientY: 5 })
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.body.click();
  });
  await delay(250);
  assert(!(await player()).menuHit);
  await player(0, 'transition');
  for (let j = 0; j < 7; j++) {
    await delay(80);
    assert((await player()).same, 'retained during CSS transition');
  }
  const [x, y] = win.getPosition();
  for (let j = 0; j <= 10; j++) {
    win.setPosition(x + Math.min(j, 10 - j) * 8, y + Math.min(j, 10 - j) * 6, false);
    await delay(24);
    assert((await player()).same);
  }
  const displays = electron.screen.getAllDisplays();
  for (const display of displays) {
    win.setPosition(display.workArea.x + 10, display.workArea.y + 10, false);
    await delay(300);
    assert((await player()).same, 'retained across displays');
  }
  win.setPosition(x, y, false);
  for (const z of [1.25, 1.5, 1]) {
    win.webContents.setZoomFactor(z);
    await delay(320);
    const state = await player();
    assert(state.same && !state.overlap, 'continuous renderer zoom ' + z);
  }
  console.log(
    'MUSIC screen scale factors',
    displays.map((d) => d.scaleFactor)
  );
  for (const w of [920, 1024, 1025, 1599, 1600, 1280]) {
    win.setContentSize(w, 820);
    await delay(380);
    const state = await player();
    assert(
      state.same && state.buttons >= 6 && !state.overlap,
      'geometry ' + w + JSON.stringify(state)
    );
  }
  const scrolling = await expectOutput();
  const partial = await scrollCard('partial');
  assert(partial > 0, 'Partial scroll did not move the viewport');
  noPrivateViews();
  await delay(260);
  const clipped = await player();
  assert(clipped.same && clipped.playing);
  const out = await scrollCard('out');
  assert(out > partial, 'Card was not scrolled out');
  noPrivateViews();
  await until(async () => (await metrics()).remoteSessions.some((s) => !s.visible), 'offscreen card');
  await delay(400);
  assert.equal((await expectOutput()).id, scrolling.id, 'Scrolling restarted playback');
  const reset = await scrollCard('reset');
  assert.equal(reset, 0, 'Viewport reset did not return to the top');
  assert.equal(await run(() => !document.querySelector('[data-music-scroll-fixture]')), true, 'Scroll fixture was not removed on reset');
  noPrivateViews();
  await until(async () => (await metrics()).remoteSessions.some((s) => s.visible), 'visible card');
  await expectCard(0, (s) => s.playing && s.volume === 37 && s.position > clipped.position, 'resume');
  console.log(
    'MUSIC PASS retained DOM, menu hit, progress, CSS transform, move, breakpoints and scroll'
  );
  const second = await createCard();
  assert.notEqual(second, first);
  await expectCard(
    1,
    (s) => s.playing && s.liked && s.volume === 37 && s.position >= 17,
    'second observes real state'
  );
  await player(1, 'click', '.transport button:last-child');
  await expectCard(0, (s) => s.title === '雾林漫步' && s.playing, 'peer controls first');
  await expectSessions(2);
  await expectCard(1, (s) => s.title === '雾林漫步' && s.seekable && s.position > 0, 'peer decoder');
  const shared = await expectOutput();
  await page(async ({ wait, click }) => {
    const initial = await wait((s) => s.selected === 'track-forest' && s.volume === 37 &&
      s.playing && s.rate > 0, 'shares the second card’s track and volume');
    await expectSessions(3);
    assert.equal((await expectOutput()).id, shared.id, 'Mounting the page replaced the shared output');
    assert.equal(initial.actions.get('favorite-sunset').props['aria-pressed'], true);
    // These are worker frames, not the shell range interpolator: require a new decoder sample.
    await wait((s) => s.position > initial.position + 0.5, 'decoded progress');
    await click('toggle');
    await wait((s) => !s.playing && s.rate === 0, 'paused');
    await expectCard(0, (s) => !s.playing, 'page paused first card');
    await expectCard(1, (s) => !s.playing, 'page paused second card');
    await until(() => !outputs().length, 'paused stream released');
    await click('favorite-forest');
    await expectCard(1, (s) => s.liked, 'page favorite reaches card');
    await click('filter');
    await wait((s) => s.tracks === 2 && s.actions.has('track-forest') &&
      s.actions.has('track-sunset'), 'favorites queue');
    await click('filter');
    await wait((s) => s.tracks === 6, 'unfiltered queue');
    await player(1, 'click', '.play');
    await wait((s) => s.playing && s.rate > 0, 'card resumes page');
  });
  await expectSessions(2);
  const resumed = await expectCard(0, (s) => s.playing && s.seekable, 'page closed during playback');
  await expectCard(1, (s) => s.playing && s.position > resumed.position + 0.5, 'continued after page close');
  await expectOutput();
  assert(poolHosts().some((host) => host.id === pool.id), 'Unexpected pool restart while switching surfaces');
  console.log('MUSIC PASS two cards, single pooled runtime, shared audio and Remote UI page');

  const originalIds = [first, second].sort();
  async function restored() {
    await invoke('enablePlugin', id);
    for (const index of [0, 1]) {
      await expectCard(index, (s) => !s.disabled && s.title === '雾林漫步' && s.volume === 37 &&
        s.liked && !s.muted && !s.playing && s.position === 0, 'restored paused card ' + index);
    }
    await expectSessions(2);
    assert.deepEqual((await ids()).sort(), originalIds);
    assert.equal(outputs().length, 0, 'Restoring preferences must not autoplay');
  }
  await disable();
  await restored();
  await player(0, 'click', '.play');
  await expectCard(1, (s) => s.playing && s.seekable && s.position > 0, 'play before revocation');
  await expectOutput();
  await invoke('approvePermissions', id, withoutPlayback);
  await until(() => !outputs().length, 'permission revocation stops active audio');
  await expectDenied();
  await disable();
  await refuseLegacy();
  assert.deepEqual((await ids()).sort(), originalIds, 'Legacy refusal removed the layout');
  await invoke('registerLocalPlugin', fixture, manifest.permissions);
  await restored();
  await disable();
  await invoke('uninstallPlugin', id);
  await until(async () => !(await metrics()), 'uninstalled');
  noPrivateViews();
  assert(!win.isFocused());
  console.log('MUSIC PASS revocation, teardown, preferences, refused downgrade and uninstall');
  fs.writeFileSync(path.join(profile, 'passed'), 'ok');
  app.quit();
}
check().catch(async (error) => {
  console.error('MUSIC FAIL', error);
  console.error(
    'MUSIC views',
    webContents
      .getAllWebContents()
      .filter((c) => !c.isDestroyed())
      .map((c) => [c.id, c.getURL().split('?')[0].slice(0, 90), c.isAudioMuted()])
  );
  if (invoke) await invoke('disablePlugin', id).catch(() => {});
  process.exitCode = 1;
  app.quit();
});
