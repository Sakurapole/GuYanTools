// Same shell and isolation boundary as the desktop plugin-platform integration tests. Only desktop integration is stubbed.

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const desktop = path.resolve(__dirname, '../..');
const entry = path.join(desktop, '.vite/build/index.js');
const timeoutMs = 300000;

function checkedRoot(profile) {
  assert(profile, 'Launch with Node for profile isolation');
  const target = fs.realpathSync(profile);
  assert.equal(path.dirname(target), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(target), /^gt-remote-bench-[a-zA-Z0-9]+$/);
  assert(!fs.lstatSync(profile).isSymbolicLink());
  return target;
}

function launch(file, group, output, archive) {
  assert(fs.existsSync(archive ?? entry), 'Missing desktop build: ' + (archive ?? entry));
  const electron = require('electron');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gt-remote-bench-'));
  const env = {
    ...process.env,
    APPDATA: profile,
    LOCALAPPDATA: profile,
    XDG_CONFIG_HOME: profile,
    XDG_CACHE_HOME: profile,
    GUYANTOOLS_USER_DATA: profile,
    GT_BENCH_ROOT: profile,
    GT_BENCH_GROUP: group,
    GT_BENCH_OUTPUT: output,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const root = checkedRoot(profile);
  try {
    const child = require('node:child_process').spawnSync(
      electron,
      [
        '--user-data-dir=' + profile,
        '--mute-audio',
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        file,
        ...process.argv.slice(2),
      ],
      { cwd: desktop, env, windowsHide: true, timeout: timeoutMs + 15000, stdio: 'inherit' }
    );
    if (child.error) throw child.error;
    // Electron may exit with 0 after a failed check followed by a graceful app.quit().
    assert.equal(child.status, 0, group + ' failed (' + child.signal + ')');
    assert(fs.existsSync(path.join(profile, 'passed')), group + ' exited without passing');
  } finally {
    assert.equal(checkedRoot(profile), root);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    assert(!fs.existsSync(root));
  }
}

async function start(electron, profile, { archive, showInactiveWindow } = {}) {
  const root = checkedRoot(profile);
  assert.equal(process.env.GUYANTOOLS_USER_DATA, profile);
  const { app, BrowserWindow, dialog, globalShortcut, ipcMain } = electron;
  app.setAppPath(archive ? path.dirname(path.dirname(archive)) : desktop);
  for (const key of ['appData', 'userData', 'sessionData', 'logs', 'crashDumps'])
    app.setPath(key, profile);
  // Keep the real shell, native child views and plugin IPC. Suppress desktop integration.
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
      (_details, callback) => callback({ cancel: true })
    );
  });
  global.fetch = async () => {
    throw Error('Offline smoke test');
  };
  const { Socket } = require('node:net');
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (
      typeof options?.path !== 'string' &&
      !(typeof options === 'string' && !/^\d+$/.test(options))
    )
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
  });
  app.on('browser-window-created', (_, win) => {
    win.setOpacity(0);
    win.setSkipTaskbar(true);
    win.setFocusable(false);
    win.setIgnoreMouseEvents(true);
    win.webContents.setBackgroundThrottling(false);
    showWithoutFocus.set(win, win.showInactive.bind(win));
    win.show = win.focus = () => {};
    win.showInactive = () => {
      if (showInactiveWindow?.(win)) showWithoutFocus.get(win)();
    };
  });
  dialog.showErrorBox = (title, message) => {
    console.error('REMOTE_BENCH startup', title, message);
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
    console.error('REMOTE_BENCH TIMEOUT');
    app.exit(3);
  }, timeoutMs);
  timeout.unref();
  const Module = require('node:module');
  const originalLoad = Module._load;
  Module._load = function (request, ...args) {
    return request === 'electron' ? isolated : originalLoad.call(this, request, ...args);
  };
  try {
    require(archive ? path.join(archive, '.vite/build/index.js') : entry);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    Module._load = originalLoad;
  }
  await app.whenReady();
  assert.ok(
    [root, path.join(root, 'GuyanTools-dev')].includes(fs.realpathSync(app.getPath('userData')))
  );
  setTimeout(() => ipcMain.emit('splash:enter-app'), 1100);
  const win = await until(
    () =>
      BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('main_window/index.html')
      ),
    'main shell'
  );
  const run = (fn, ...args) => evaluate(win.webContents, fn, ...args);
  const invoke = (method, ...args) =>
    run((method, ...args) => window.pluginHostApi[method](...args), method, ...args);
  await until(() => run(() => !!document.querySelector('.comp-area')), 'home');
  assert.equal(win.getOpacity(), 0);
  win.setContentSize(1200, 820);
  showWithoutFocus.get(win)();
  await until(() => win.isVisible() && run(() => !document.hidden), 'transparent shell');
  assert(!win.isFocused());
  return { win, run, invoke, until, delay };
}
module.exports = { launch, start, entry };
