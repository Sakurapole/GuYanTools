const { app, BrowserWindow, webContents, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {
  PluginManifestResolver,
} = require('../../../desktop/src/main/plugin-host/manifest_resolver.ts');
const {
  PluginContributionAssembler,
} = require('../../../desktop/src/main/plugin-host/contribution_assembler.ts');
const {
  accessMotionProject,
  readMotionSample,
} = require('../../../desktop/src/main/plugin-host/splash_projects.ts');
const createSplash = require('../../../desktop/src/main/windows/splash_window.ts').default;
const pkg = process.argv[2];
const profile = process.argv[3];
app.setPath('userData', profile);
const errors = [];
app.on('browser-window-created', (_, win) => {
  // Exercise the production windows without stealing focus from the user's desktop.
  win.show = win.focus = win.showInactive = () => {};
  win.webContents.setBackgroundThrottling(false);
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') errors.push(e.message.slice(0, 240));
    if (
      e.level === 'error' ||
      (e.level === 'warning' && !e.message.includes('Electron Security Warning'))
    )
      console.log('console', e.level, e.message.slice(0, 205));
  });
});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, why) {
  const deadline = Date.now() + 11000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(60);
  }
  // A hidden owner without a navigation never resolves executeJavaScript.
  const wins = BrowserWindow.getAllWindows().filter(
    (w) => !w.isDestroyed() && w.webContents.getURL()
  );
  for (const w of wins)
    console.log(
      'STATE',
      w.webContents.getURL(),
      await w.webContents
        .executeJavaScript('document.body?.innerText?.slice(-420)')
        .catch(() => null)
    );
  throw new Error(why);
}
async function shot(w, name) {
  if (!process.env.LINEA_SHOTS) return;
  await w.webContents.executeJavaScript(
    'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))'
  );
  await w.webContents.capturePage(undefined, { stayHidden: true });
  await wait(180);
  const photo = await w.webContents.capturePage(undefined, { stayHidden: true });
  fs.writeFileSync(path.join(process.env.LINEA_SHOTS, name + '.png'), photo.toPNG());
}
app
  .whenReady()
  .then(async () => {
    const owner = new BrowserWindow({ show: false, width: 1366, height: 768, frame: false });
    const installed = await new PluginManifestResolver().resolveFromDirectory(pkg);
    const manifest = installed.manifest;
    const actor = {
      ...installed,
      enabled: true,
      status: 'enabled',
      approvedPermissions: manifest.permissions,
    };
    const assembler = new PluginContributionAssembler();
    const [source] = assembler.listSplashAnimationSources([actor]);
    assert.equal(source.editable, true);
    assert.equal(
      assembler.listSplashAnimationSources([{ ...actor, approvedPermissions: ['ui.contribute'] }])
        .length,
      0
    );
    const active = () => BrowserWindow.getAllWindows().find((w) => w !== owner && !w.isDestroyed());
    const run = (s) => active().webContents.executeJavaScript(s);
    assert.equal(source.editorPageId, 'studio');
    assert.equal(manifest.workerRuntime, 'pooled');
    assert.deepEqual(
      manifest.contributes.pages.map((p) => [p.id, p.openMode]),
      [['studio', 'main']]
    );
    assert.deepEqual(fs.readdirSync(path.join(pkg, 'splash')).sort(), [
      'index.html',
      'mark.svg',
      'player.css',
      'player.js',
    ]);
    const contents = () => webContents.getAllWebContents().map((w) => w.id);
    const before = contents();
    const access = (request, active = () => true) =>
      accessMotionProject(owner.webContents.id, source, request, active);
    assert.equal(await access({ action: 'read' }), null);
    await assert.rejects(readMotionSample(source.rootPath, '../parent', 'image'));
    await assert.rejects(readMotionSample(source.rootPath, 'rain', 'image'));
    const data = await access({ action: 'sample', id: 'espejo', type: 'image' });
    assert.deepEqual([...data.slice(0, 4)], [137, 80, 78, 71]);
    assert.deepEqual(contents(), before);
    let enters = 0,
      exits = 0;
    ipcMain.on('splash:enter-app', () => enters++);
    ipcMain.on('splash:exit-finished', () => exits++);
    async function play(label) {
      const splash = createSplash();
      const initial = await splash.create(
        { theme: 'dark', animationMode: 'specific', animationId: source.id },
        owner,
        [source]
      );
      assert.match(initial.webContents.getURL(), /guyantoolsSplash=1/);
      await until(
        () => run('document.querySelector("progress")?.value===10'),
        'plugin should own the first startup stage'
      );
      splash.updateProgress('plugin-host');
      await until(
        () => run('document.querySelector("progress")?.value===52'),
        'missing initial progress'
      );
      assert.equal(await run('typeof window.splashProjectApi.save'), 'undefined');
      assert.equal(await run('typeof window.splashProjectApi.exportFile'), 'undefined');
      await run('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}))');
      await wait(110);
      assert.equal(enters, exits);
      splash.updateProgress('main-window-load');
      await until(() => run('document.querySelector("canvas")?.width>300'), 'no rendered canvas');
      const chroma = () =>
        run(`(()=>{
     const c=document.createElement('canvas');c.width=96;c.height=54;
     const ctx=c.getContext('2d');ctx.drawImage(document.querySelector('canvas'),0,0,96,54);
     const a=ctx.getImageData(0,0,96,54).data;let light=0,color=0;
     for(let i=0;i<a.length;i+=4){light+=a[i+1];color+=Math.abs(a[i]-a[i+2])}
     return [light/5184,color/5184]
   })()`);
      const reduced = await run('matchMedia("(prefers-reduced-motion: reduce)").matches');
      if (!reduced) {
        await until(async () => {
          const [light, color] = await chroma();
          return light > 1 && color < 2;
        }, 'white strokes');
        await shot(active(), label + '-ink');
      }
      await until(async () => (await chroma())[1] > 4, 'color did not appear');
      await wait(260);
      assert.equal(await run('document.querySelector("p").textContent'), '');
      splash.updateProgress('ready');
      await until(() => run('!document.querySelector("button").disabled'), 'missing ready button');
      await shot(active(), label + '-color');
      await run(
        'document.querySelector("button").click();window.dispatchEvent(new KeyboardEvent("keydown",{key:" "}))'
      );
      await until(() => enters === exits + 1, 'enter callback');
      splash.startExit();
      await until(() => exits === enters, 'exit callback');
      await splash.close();
      console.log('Played', label, reduced ? 'reduced motion' : 'full motion', enters, exits);
    }
    await play('rain');
    const settings = {
      duration: 6.5,
      detail: 50,
      thickness: 1,
      showTitle: true,
      title: 'GuYanTools',
      subtitle: '欢迎回来',
      zoom: true,
      position: 'auto',
    };
    const project = {
      version: 1,
      type: 'image',
      name: '自定义.png',
      settings,
      start: 0,
      mime: 'image/png',
    };
    const bytes = Buffer.concat([Buffer.from(JSON.stringify(project) + '\n'), data]);
    assert.equal(await access({ action: 'save', bytes }), true);
    await assert.rejects(access({ action: 'save', bytes: new Uint8Array([1]) }, () => false));
    await assert.rejects(access({ action: 'export', name: 'unknown.txt', bytes }));
    assert.deepEqual(Buffer.from(await access({ action: 'read' })), bytes);
    assert.deepEqual(contents(), before);
    await play('custom');
    assert.deepEqual(errors, []);
    owner.destroy();
    console.log(
      'Passed pooled manifest, media access, saved project, read-only startup, input and cleanup.'
    );
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
