// Run node desktop/test/plugin-platform/evolution-electron.cjs after build:app for a three-boot check.
const { app, ipcMain, BrowserWindow, webContents, dialog, clipboard } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const desktop = path.resolve(__dirname, '../..');
if (!process.versions.electron) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'gt-plugin-evolution-'));
  const profile = fs.realpathSync(root);
  assert.equal(path.dirname(profile), fs.realpathSync(tmpdir()));
  assert.match(path.basename(profile), /^gt-plugin-evolution-[a-zA-Z0-9]+$/);
  const env = {
    ...process.env,
    APPDATA: profile,
    LOCALAPPDATA: profile,
    GT_EVOLUTION_PROFILE: profile,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    for (const phase of ['install', 'safe', 'restore']) {
      const args = [
        '--user-data-dir=' + profile,
        '--mute-audio',
        '--disable-background-networking',
        '--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        __filename,
      ];
      if (phase === 'safe') args.push('--plugin-safe-mode');
      const result = require('node:child_process').spawnSync(require('electron'), args, {
        env: { ...env, GT_EVOLUTION_PHASE: phase },
        cwd: desktop,
        timeout: 70000,
        encoding: 'utf8',
        windowsHide: true,
      });
      const messages =
        result.stdout?.split(/\r?\n/).filter((line) => line.includes('EVOLUTION ')) ?? [];
      console.log(messages.join('\n'));
      if (result.status !== 0 || !messages.includes('EVOLUTION DONE ' + phase)) {
        console.error(result.stderr?.slice(-2500), result.error);
        throw Error('Electron verification failed at ' + phase);
      }
    }
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  process.exit(0);
}
app.setAppPath(desktop);
clipboard.availableFormats = () => [];
clipboard.readText = () => '';
const phase = process.env.GT_EVOLUTION_PHASE || 'install';
const profile =
  process.env.GT_EVOLUTION_PROFILE || fs.mkdtempSync(path.join(tmpdir(), 'gt-plugin-evolution-'));
assert.equal(path.dirname(fs.realpathSync(profile)), fs.realpathSync(tmpdir()));
assert.match(path.basename(profile), /^gt-plugin-evolution-[a-zA-Z0-9]+$/);
for (const key of ['appData', 'userData', 'sessionData']) app.setPath(key, profile);
const fixture = path.join(profile, 'evolution-fixture');
const source = path.join(desktop, '../examples/hello-plugin');
fs.cpSync(path.join(source, 'dist'), path.join(fixture, 'dist'), { recursive: true });
const manifest = require(path.join(source, 'guyantools.plugin.json'));
const id = manifest.id;
manifest.activationEvents = ['onCommand', 'onWidgetVisible', 'onEvent'];
manifest.idleTimeoutMs = 60000;
manifest.permissions = [
  ...new Set([
    ...manifest.permissions,
    'data.project.read',
    'data.settings.read',
    'background.run',
  ]),
];
manifest.contributes.commands.push(
  { id: id + '.inspect', title: 'Inspect' },
  { id: id + '.onSwitch', title: 'Switch', visibility: 'background' }
);
manifest.contributes.commands.push({
  id: id + '.double',
  title: 'Double',
  visibility: 'automation',
  resultType: 'integer',
  arguments: [{ name: 'count', type: 'integer', required: true, min: 1, max: 8 }],
});
manifest.contributes.aiTools = [
  {
    id: 'double',
    title: 'Double',
    description: 'Double an integer',
    effect: 'read',
    commandId: id + '.double',
  },
];
manifest.contributes.extensions = [
  { id: 'inspect', title: 'Inspect', location: 'statusbar', commandId: id + '.inspect' },
];
manifest.contributes.events = [{ event: 'workspace.changed', commandId: id + '.onSwitch' }];
manifest.contributes.widgets.push({
  id: 'custom',
  title: 'Custom',
  target: 'home',
  render: 'custom',
  entry: 'dist/custom.html',
  layout: 'fixed',
  size: { colSpan: 3, rowSpan: 2 },
});
fs.writeFileSync(path.join(fixture, 'guyantools.plugin.json'), JSON.stringify(manifest));
fs.writeFileSync(
  path.join(fixture, 'dist/custom.html'),
  '<!doctype html><html><body><output>Loading</output><script src="custom.js"></script></body></html>'
);
fs.writeFileSync(
  path.join(fixture, 'dist/custom.js'),
  "window.pluginAPI.getContext().then(c=>document.querySelector('output').textContent=c.widget.instanceId)"
);
fs.appendFileSync(
  path.join(fixture, 'dist/worker.js'),
  `
const api=window.pluginAPI;
let changes=0,switches=0;
await api.commands.register('guyantools.hello-plugin.double', input=>input.count*2);
api.settings.onChanged(()=>changes++);
await api.commands.register('guyantools.hello-plugin.onSwitch',()=>{switches++});
await api.commands.register('guyantools.hello-plugin.inspect',async()=>{
 await api.storage.batch([{type:'set',key:'one',value:1},{type:'delete',key:'two'}]);
 let denied=false;
 try { await api.data.listUsers(0,1); } catch { denied=true; }
 const projects=await api.data.listProjects(0,2);
 return { denied, projects, data:await api.data.getCapabilities(), locale:await api.i18n.getLocale(), workspace:await api.workspace.getCurrent(),name:await api.settings.get('greetingName',{kind:'workspace'}),changes,switches,keys:await api.storage.keys() };
});
`
);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(read, name) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const result = await read();
    if (result) return result;
    await delay(100);
  }
  throw new Error('Timed out: ' + name);
}
app.on('browser-window-created', (_, window) => {
  window.show = window.showInactive = () => {};
  window.webContents.setBackgroundThrottling(false);
});
dialog.showErrorBox = (title, message) => {
  console.error('EVOLUTION ERROR', title, message);
  app.exit(2);
};
setTimeout(() => {
  console.error('EVOLUTION TIMEOUT');
  app.exit(3);
}, 55000).unref();
require(path.join(desktop, '.vite/build/index.js'));
async function check() {
  await app.whenReady();
  assert.ok(
    app.getPath('userData').startsWith(profile + path.sep) || app.getPath('userData') === profile
  );
  setTimeout(() => ipcMain.emit('splash:enter-app'), 1100);
  const win = await until(
    () =>
      BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('main_window/index.html')
      ),
    'main shell'
  );
  const run = (fn, ...args) =>
    win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
  await until(() => run(() => !!document.querySelector('.comp-area')), 'home');
  const invoke = (method, ...args) =>
    run((method, ...args) => window.pluginHostApi[method](...args), method, ...args);
  if (phase !== 'install') {
    const safe = phase === 'safe';
    assert.equal((await invoke('getHostSummary')).safeMode, safe);
    assert.equal((await invoke('listPlugins')).find((p) => p.manifest.id === id)?.enabled, !safe);
    if (safe) {
      await assert.rejects(invoke('enablePlugin', id));
      assert.ok(!(await invoke('listContributions')).widgets.some((w) => w.pluginId === id));
    } else {
      assert.equal((await invoke('getPluginSettings', id)).greetingName, 'global');
      assert.equal(
        (await invoke('executePluginCommand', id, id + '.inspect')).result.name,
        'global'
      );
      assert.ok(
        (await run(() => pluginHostApi.workflows.listDefinitions())).some((d) => d.id === 'sample')
      );
      await until(
        () => webContents.getAllWebContents().find((w) => w.getURL().endsWith('/custom.html')),
        'persisted widget'
      );
    }
    console.log('EVOLUTION DONE ' + phase);
    app.quit();
    return;
  }
  await invoke('registerLocalPlugin', fixture, manifest.permissions);
  await invoke('enablePlugin', id);
  const inspect = async () => (await invoke('executePluginCommand', id, id + '.inspect')).result;
  const metrics = async () =>
    (await invoke('listPluginRuntimeMetrics')).find((r) => r.pluginId === id);
  assert.equal((await metrics()).runtimeCount, 0);
  const [initial] = await Promise.all([inspect(), inspect(), inspect()]);
  assert.equal((await metrics()).runtimeCount, 1);
  await invoke('setPluginSuspended', id, true);
  assert.equal((await metrics()).status, 'suspended');
  await inspect();
  assert.equal((await metrics()).status, 'running');
  console.log('EVOLUTION PASS lazy startup, concurrent wake, suspend, resume');
  assert.ok(initial.denied);
  assert.ok(!initial.data.includes('user.read'));
  assert.ok(initial.data.includes('project.read'));
  assert.ok(['zh', 'en'].includes(initial.locale));
  assert.ok(
    initial.projects.every((item) =>
      Object.keys(item).every((key) => ['id', 'name', 'status'].includes(key))
    )
  );
  console.log('EVOLUTION PASS locale, data filtering, rejected access');
  assert.equal(initial.name, '朋友');
  assert.ok(initial.keys.includes('one'));
  await invoke('setPluginSetting', id, 'greetingName', 'global');
  await invoke('setPluginSetting', id, 'greetingName', 'workspace', { kind: 'workspace' });
  await until(async () => (await inspect()).changes === 2, 'setting notifications');
  assert.equal((await inspect()).name, 'workspace');
  const workspace = await run(() => homeProfileApi.createProfile({ name: 'Sandbox' }));
  await run((key) => homeProfileApi.setActiveProfile(key), workspace.key);
  await until(async () => (await inspect()).switches === 1, 'workspace event');
  assert.equal((await inspect()).workspace.workspaceKey, workspace.key);
  assert.equal((await inspect()).name, 'global');
  await run((key) => homeProfileApi.setActiveProfile(key), initial.workspace.workspaceKey);
  assert.equal((await inspect()).name, 'workspace');
  await invoke('resetPluginSetting', id, 'greetingName', { kind: 'workspace' });
  assert.equal((await inspect()).name, 'global');
  console.log('EVOLUTION PASS settings, events, worker KV, workspace');
  await assert.rejects(invoke('executePluginCommand', id, id + '.stats'));
  await assert.rejects(
    invoke('executeWidgetCommand', id, 'stats', 'not-created', 'load', { colSpan: 2, rowSpan: 2 })
  );
  const workflow = {
    version: 1,
    id: 'sample',
    name: 'Sandbox',
    enabled: true,
    trigger: { type: 'manual' },
    nodes: [
      {
        id: 'run',
        type: 'command',
        pluginId: id,
        commandId: id + '.double',
        inputs: { count: { value: 3 } },
      },
    ],
    outputs: { value: { ref: 'nodes.run' } },
  };
  const automation = (method, ...args) =>
    run((method, ...args) => window.pluginHostApi.workflows[method](...args), method, ...args);
  assert.equal((await automation('validate', workflow)).valid, true);
  await automation('saveDefinition', workflow);
  const runId = await automation('run', 'sample');
  const completed = await until(async () => {
    const r = await automation('getRun', runId);
    return r.status === 'running' ? false : r;
  }, 'workflow');
  assert.equal(completed.status, 'succeeded');
  assert.equal(completed.outputs.value, 6);
  const uiTools = (method, ...args) =>
    run((method, ...args) => window.pluginHostApi.aiTools[method](...args), method, ...args);
  assert.equal((await uiTools('list', id))[0].approved, false);
  await uiTools('setApproval', id, 'double', true);
  assert.equal((await uiTools('list', id))[0].approved, true);
  await uiTools('setApproval', id, 'double', false);
  await assert.rejects(invoke('executePluginCommand', id, id + '.double', { count: 3 }));
  const items = await invoke('listExtensions', 'statusbar', {});
  assert.ok(items.some((item) => item.pluginId === id && item.id === 'inspect'));
  await invoke('executeExtension', id, 'inspect', 'statusbar', {});
  await assert.rejects(invoke('executeExtension', id, 'inspect', 'toolbar', {}));
  console.log('EVOLUTION PASS workflow, AI tool opt-in, UI extension');
  const add = async (widgetId) => {
    await run(() =>
      document
        .querySelector('.comp-area')
        .dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: 500,
            clientY: 370,
          })
        )
    );
    await until(
      () =>
        run(() => {
          const button = [...document.querySelectorAll('body *')]
            .reverse()
            .find(
              (n) =>
                n.textContent.trim() === '新建组件' &&
                !n.closest('gt-dialog') &&
                n.getBoundingClientRect().width
            );
          button?.click();
          return !!button;
        }),
      'create menu'
    );
    const set = (i, value) =>
      run(
        (i, value) => {
          const form = [...document.querySelectorAll('.widget-size-picker__form')].find(
            (el) => !el.closest('gt-dialog')
          );
          const select = form?.querySelectorAll('gt-select')[i];
          select?.dispatchEvent(new CustomEvent('gt-change', { detail: { value } }));
          return !!select;
        },
        i,
        value
      );
    await until(() => set(0, 'plugin'), 'type');
    await until(() => set(1, id), 'plugin');
    await until(() => set(2, widgetId), 'card');
    await delay(160);
    await run(() =>
      [...document.querySelectorAll('.widget-size-picker__footer gt-button:last-child')]
        .find((el) => !el.closest('gt-dialog'))
        .click()
    );
    await delay(480);
    return until(
      () =>
        run(
          async (key) =>
            (await homeLayoutApi.getHomeLayout()).categories
              .flatMap((c) => c.widgets)
              .find((w) => w.widgetConfig?.widgetId === key)?.id,
          widgetId
        ),
      'persist ' + widgetId
    );
  };
  const stats = await add('stats');
  const snapshot = await invoke('executeWidgetCommand', id, 'stats', stats, 'load', {
    colSpan: 4,
    rowSpan: 2,
  });
  assert.equal(snapshot.result.value, 0);
  await assert.rejects(
    invoke('executeWidgetCommand', id, 'greeting', stats, 'action', { colSpan: 3, rowSpan: 2 })
  );
  console.log('EVOLUTION PASS origin policy and instance binding');
  const greeting = await add('greeting');
  await invoke('setPluginSetting', id, 'greetingName', 'Card', {
    kind: 'widget',
    instanceId: greeting,
  });
  const greeted = await invoke('executeWidgetCommand', id, 'greeting', greeting, 'action', {
    colSpan: 3,
    rowSpan: 2,
  });
  assert.match(greeted.result.message, /Card/);
  await until(
    () =>
      run(() =>
        [...document.querySelectorAll('.grid-item .plugin-widget')].some(
          (el) => el.textContent.includes('问候统计') && el.textContent.includes('1')
        )
      ),
    'automatic stats update'
  );
  console.log('EVOLUTION PASS per-instance setting and live stats update');
  const custom = await add('custom');
  const findView = () =>
    webContents.getAllWebContents().find((w) => w.getURL().endsWith('/custom.html'));
  const view = await until(findView, 'custom view');
  await until(
    async () =>
      (await view.executeJavaScript('document.querySelector("output")?.textContent')) === custom,
    'custom context'
  );
  assert.equal(await view.executeJavaScript('typeof window.pluginHostApi'), 'undefined');
  await invoke('disablePlugin', id);
  await until(() => !findView(), 'dispose custom view');
  await assert.rejects(inspect());
  console.log('EVOLUTION PASS custom view, isolation, disable');
  await invoke('enablePlugin', id);
  assert.equal((await invoke('getPluginStateStats', id)).kvKeys > 0, true);
  await until(findView, 'restore custom view');
  assert.equal((await inspect()).name, 'global');
  console.log('EVOLUTION PASS reactivation');
  console.log('EVOLUTION DONE ' + phase);
  app.quit();
}
check().catch((error) => {
  console.error('EVOLUTION ERROR', error);
  app.exit(1);
});
