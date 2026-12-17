const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const output = process.argv[2];
const root = path.resolve(__dirname, '../../..');
const core = path.join(root, 'packages/ui-core/dist');
app.setPath('userData', path.join(output, 'profile'));
app.commandLine.appendSwitch('disable-gpu');

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1100, height: 850, show: false, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, offscreen: true } });
  const errors = [];
  window.webContents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message); });
  try {
    const html = path.join(output, 'components.html');
    fs.writeFileSync(html, `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${pathToFileURL(path.join(core, 'tokens.css'))}"><link rel="stylesheet" href="${pathToFileURL(path.join(core, 'overlay.css'))}"><style>body{margin:24px;background:var(--gt-color-background);color:var(--gt-color-text);font-family:system-ui}#catalog{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}section{min-width:0;padding:8px}section>small{display:block;margin-bottom:8px}gt-scrollbar{height:90px}gt-tree,gt-tree-node-item{width:220px}</style></head><body><h1>Shared UI runtime verification</h1><div id="catalog"></div><script type="module">import {defineCustomElements} from '${pathToFileURL(path.join(core, 'index.js'))}';defineCustomElements();window.uiReady=true;</script></body></html>`);
    await window.loadFile(html);
    window.webContents.focus();
    window.webContents.debugger.attach('1.3');
    const evaluate = async (expression) => {
      const response = await window.webContents.debugger.sendCommand('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
      return response.result.value;
    };
    const checks = fs.readFileSync(path.join(__dirname, 'browser-checks.js'), 'utf8');
    const tags = fs.readdirSync(path.join(core, 'custom-elements')).filter((file) => /^gt-[a-z-]+\.js$/.test(file)).map((file) => file.slice(0, -3));
    await evaluate(`(${checks})(${JSON.stringify(tags)})`);
    for (const theme of ['light', 'dark']) {
      await evaluate(`document.documentElement.className=${JSON.stringify(theme)}; new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      const shot = await window.webContents.debugger.sendCommand('Page.captureScreenshot', { captureBeyondViewport: true });
      fs.writeFileSync(path.join(output, `${theme}.png`), Buffer.from(shot.data, 'base64'));
    }
    if (errors.length) throw new Error(errors.join('\n'));
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, elements: tags.length, checks: await evaluate('window.uiChecks'), themes: ['light', 'dark'], errors }, null, 2));
    window.destroy();
    app.exit(0);
  } catch (error) {
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: false, error: String(error.stack ?? error), errors }, null, 2));
    window.destroy();
    app.exit(1);
  }
});
