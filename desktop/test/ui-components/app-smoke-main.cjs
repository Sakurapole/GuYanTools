const electron = require('electron');
const { app, BrowserWindow } = electron;
const fs = require('node:fs');
const path = require('node:path');
const output = process.argv[2];
app.setPath('appData', path.join(output, 'app-data'));
app.setAppPath(path.resolve(__dirname, '../..'));
app.disableHardwareAcceleration();
// Only change native window presentation; application services, preload and pages remain real.
const Module = require('node:module');
const originalLoad = Module._load;
const offscreenElectron = {
  ...electron,
  BrowserWindow: class extends BrowserWindow {
    constructor(options) { super({ ...options, show: false, webPreferences: { ...options.webPreferences, backgroundThrottling: false, offscreen: true } }); }
  },
};
Module._load = function (name, ...arguments_) {
  return name === 'electron' ? offscreenElectron : originalLoad.call(this, name, ...arguments_);
};
const rendererErrors = [];
const rendererWarnings = [];
// Isolated profile and hidden windows: exercise the production main/preload/renderer chain.
app.on('browser-window-created', (_event, window) => {
  window.show = () => {};
  window.focus = () => {};
  window.webContents.setBackgroundThrottling(false);
  window.webContents.on('console-message', ({ level, message }) => {
    if (/\[Vue warn\]|Failed to resolve component|Extraneous non-props/.test(message)) rendererWarnings.push(message);
    if (level === 'error' && /TypeError|ReferenceError|SyntaxError|Unhandled.*error/i.test(message)) rendererErrors.push(message);
  });
});
require(path.resolve(__dirname, '../../.vite/build/index.js'));
Module._load = originalLoad;

function checkTitlebarRegions() {
  const shell = document.querySelector('.app-shell');
  const dragArea = shell.querySelector('#topbar-container .drag-area');
  // Reproduce a late main.floating contribution without installing a plugin.
  const layer = document.createElement('div');
  layer.className = 'main-window-extensions';
  const item = document.createElement('div');
  item.className = 'main-window-plugin';
  layer.append(item);
  shell.append(layer);
  try {
    const { x, y, width, height } = dragArea.getBoundingClientRect();
    if (!width || !height || getComputedStyle(dragArea).webkitAppRegion !== 'drag') {
      throw new Error('Missing native titlebar drag region');
    }
    // elementFromPoint skips pointer-events:none, but Electron still subtracts no-drag rectangles.
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    const blocked = [...document.body.querySelectorAll('*')].find((el) => {
      if (getComputedStyle(el).webkitAppRegion !== 'no-drag') return false;
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return left <= centerX && centerX < right && top <= centerY && centerY < bottom;
    });
    if (blocked) throw new Error('Native titlebar blocked by ' + blocked.className);
    const controls = [item, shell.querySelector('.home-profile-switcher'), shell.querySelector('.window-btn-group')];
    for (const control of controls) {
      if (getComputedStyle(control).webkitAppRegion !== 'no-drag') {
        throw new Error('Missing no-drag on ' + control.className);
      }
    }
  } finally {
    layer.remove();
  }
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
let timeout = setTimeout(() => { fs.writeFileSync(path.join(output, 'app-smoke.json'), JSON.stringify({ passed: false, error: 'Production application startup timed out' })); app.exit(1); }, 55000);

app.whenReady().then(async () => {
  try {
    let window;
    for (let attempt = 0; attempt < 100; attempt++) {
      window = BrowserWindow.getAllWindows().find((candidate) => /\/index\.html(?:#|$)/.test(candidate.webContents.getURL()));
      if (window && !window.webContents.isLoading()) break;
      await delay(200);
    }
    if (!window) throw new Error('Main application window did not load');
    window.webContents.debugger.attach('1.3');
    const evaluate = async (expression) => {
      const response = await window.webContents.debugger.sendCommand('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
      return response.result.value;
    };
    const result = [];
    const pages = { '/home': '.category-sidebar', '/settings': '.settings-search', '/terminal': '.terminal-page', '/ftp': '.ftp-page', '/todo': '.todo-app', '/ai': '.ai-chat-workspace', '/knowledge': '.knowledge-page', '/webview': '.webview-page', '/script-editor': '.se-root' };
    for (const route of Object.keys(pages)) {
      await evaluate(`location.hash=${JSON.stringify('#' + route)}`);
      await delay(900);
      for (let attempt = 0; attempt < 20; attempt++) {
        if (await evaluate(`Boolean(document.querySelector(${JSON.stringify(pages[route])}))`)) break;
        await delay(100);
      }
      if (!await evaluate(`Boolean(document.querySelector(${JSON.stringify(pages[route])})?.getClientRects().length)`)) throw new Error(`Route content missing or hidden: ${route}`);
      if (route === '/home') await evaluate(`(${checkTitlebarRegions.toString()})()`);
      const snapshot = await evaluate(`(() => { const hosts=[...document.querySelectorAll('*')].filter(e=>e.localName.startsWith('gt-')); return { hash:location.hash, title:document.title, text:document.body.innerText.slice(0,180), hosts:hosts.length, unhydrated:hosts.filter(e=>!e.shadowRoot).map(e=>e.localName), overflow:document.documentElement.scrollWidth>innerWidth+1, vueWarnings:window.__uiWarnings??[] }; })()`);
      if (!snapshot.hosts || snapshot.unhydrated.length) throw new Error(`Unhydrated route ${route}: ${JSON.stringify(snapshot)}`);
      if (snapshot.overflow) throw new Error(`Page overflows viewport: ${route}`);
      result.push({ route, ...snapshot });
      const screenshot = await window.webContents.debugger.sendCommand('Page.captureScreenshot', { captureBeyondViewport: true });
      fs.writeFileSync(path.join(output, `page-${route.replaceAll('/', '_')}.png`), Buffer.from(screenshot.data, 'base64'));
    }
    for (const theme of ['light', 'dark']) {
      await evaluate(`location.hash='#/settings'`); await delay(500);
      await evaluate(`(() => { const select=[...document.querySelectorAll('gt-select')].find(element=>element.options?.some(option=>option.value==='dark')&&element.options?.some(option=>option.value==='light')); if(!select)throw new Error('Theme selector missing');select.dispatchEvent(new CustomEvent('gt-change',{detail:{value:${JSON.stringify(theme)}},bubbles:true,composed:true})); })()`);
      for (let attempt = 0; attempt < 25; attempt++) {
        if (await evaluate(`document.documentElement.classList.contains(${JSON.stringify(theme)})`)) break;
        await delay(100);
      }
      if (!await evaluate(`document.documentElement.classList.contains(${JSON.stringify(theme)})`)) throw new Error(`Theme change did not apply: ${theme}`);
      for (const route of ['/home', '/settings', '/ftp', '/todo', '/ai', '/knowledge']) {
        await evaluate(`location.hash=${JSON.stringify('#' + route)}`); await delay(800);
        const screenshot = await window.webContents.debugger.sendCommand('Page.captureScreenshot', { captureBeyondViewport: true });
        fs.writeFileSync(path.join(output, `${theme}-${route.slice(1)}.png`), Buffer.from(screenshot.data, 'base64'));
      }
    }
    if (rendererErrors.length || rendererWarnings.length) throw new Error(JSON.stringify({ rendererErrors, rendererWarnings }));
    fs.writeFileSync(path.join(output, 'app-smoke.json'), JSON.stringify({ passed: true, profile: app.getPath('userData'), pages: result, themes: ['light', 'dark'], rendererErrors, rendererWarnings }, null, 2));
    clearTimeout(timeout); timeout = undefined;
    app.exit(0);
  } catch (error) {
    clearTimeout(timeout);
    fs.writeFileSync(path.join(output, 'app-smoke.json'), JSON.stringify({ passed: false, error: String(error.stack ?? error) }, null, 2));
    app.exit(1);
  }
});
