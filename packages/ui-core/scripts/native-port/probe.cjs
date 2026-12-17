// Build-time only. No desktop preload, application data, network or native API in the page.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const tokens = require('../../tokens/tokens.json');
const [dir] = process.argv.slice(2);
app.setPath('userData', dir);
app.disableHardwareAcceleration();

app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    win.webContents.on('paint', () => {});
    const errors = [];
    win.webContents.on('console-message', (e) => {
      if (e.level === 'error') errors.push(e.message);
    });
    console.log('Measuring Web Components...');
    win.webContents.session.webRequest.onBeforeRequest(({ url }, done) =>
      done({ cancel: !url.startsWith('file:') })
    );
    await win.loadFile(path.join(dir, 'probe.html'));
    const groups = JSON.parse(fs.readFileSync(path.join(dir, 'matrix.json'), 'utf8'));
    const samples = await win.webContents.executeJavaScript(
      `import('./browser.mjs').then(({measure})=>measure(${JSON.stringify(groups)}, ${JSON.stringify(tokens)}))`
    );
    if (errors.length) throw new Error(errors.join('\n'));
    fs.writeFileSync(path.join(dir, 'samples.json'), JSON.stringify(samples));
    win.destroy();
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
