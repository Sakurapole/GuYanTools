/* eslint-disable @typescript-eslint/no-require-imports -- Three separate Electron boots. */
// node desktop/test/plugin-platform/evolution-electron.cjs after build:app
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { tmpdir } = os;
const { launch } = require('./benchmark-shell.cjs');
const { checkedRoot, runSuite } = require('./fixtures/pooled-integration/index.cjs');
const desktop = path.resolve(__dirname, '../..');
const group = 'evolution';
const phases = ['install', 'safe', 'restore'];
const sourceRoot = path.join(desktop, '../examples/hello-plugin');
const baseManifest = require(path.join(sourceRoot, 'guyantools.plugin.json'));
const id = baseManifest.id;
const phase = process.env.GT_EVOLUTION_PHASE;

function launchPhases() {
  const profile = fs.mkdtempSync(path.join(tmpdir(), 'gt-remote-bench-'));
  const root = checkedRoot(profile);
  const env = {
    ...process.env,
    APPDATA: profile,
    LOCALAPPDATA: profile,
    XDG_CONFIG_HOME: profile,
    XDG_CACHE_HOME: profile,
    GUYANTOOLS_USER_DATA: profile,
    GT_BENCH_ROOT: profile,
    GT_BENCH_GROUP: group,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    for (const boot of phases) {
      const args = [
        '--user-data-dir=' + profile,
        '--mute-audio',
        '--disable-background-networking',
        '--disable-sync',
        '--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        __filename,
      ];
      if (boot === 'safe') args.push('--plugin-safe-mode');
      const result = require('node:child_process').spawnSync(require('electron'), args, {
        env: { ...env, GT_EVOLUTION_PHASE: boot },
        cwd: desktop,
        timeout: 70000,
        stdio: 'inherit',
        windowsHide: true,
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, boot);
      assert.equal(fs.readFileSync(path.join(profile, 'passed-' + boot), 'utf8'), 'ok');
    }
  } finally {
    assert.equal(checkedRoot(profile), root);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    assert(!fs.existsSync(root));
  }
}

async function installProbes(api, context) {
  const { pluginId } = context;
  let changes = 0;
  let switches = 0;
  await api.commands.register(pluginId + '.double', (input) => input.count * 2);
  api.settings.onChanged(() => changes++);
  await api.commands.register(pluginId + '.onSwitch', () => { switches++; });
  await api.commands.register(pluginId + '.inspect', async () => {
    await api.storage.batch([{ type: 'set', key: 'one', value: 1 }, { type: 'delete', key: 'two' }]);
    let denied = false;
    try { await api.data.listUsers(0, 1); } catch { denied = true; }
    return {
      denied,
      projects: await api.data.listProjects(0, 2),
      data: await api.data.getCapabilities(),
      locale: await api.i18n.getLocale(),
      workspace: await api.workspace.getCurrent(),
      name: await api.settings.get('greetingName', { kind: 'workspace' }),
      changes,
      switches,
      keys: await api.storage.keys(),
    };
  });
  api.remoteUI.onMessage((message) => {
    if (message.type !== 'mount' || message.widgetId !== 'custom') return;
    return api.remoteUI.send({
      type: 'snapshot',
      sessionId: message.sessionId,
      revision: 1,
      root: { id: 1, tag: 'div', children: [
        { id: 2, tag: 'strong', text: message.instanceId },
        { id: 3, tag: 'small', text: typeof globalThis.pluginHostApi },
        { id: 4, tag: 'span', text: typeof document },
      ] },
    });
  });
}

function createPlugin() {
  const manifest = structuredClone(baseManifest);
  delete manifest.ui;
  delete manifest.uiApiVersion;
  manifest.hostVersionRange = '>=1.2.0';
  manifest.runtime = 'worker';
  manifest.workerRuntime = 'pooled';
  manifest.executionApiVersion = 1;
  manifest.entry = { worker: 'dist/worker.js' };
  manifest.activationEvents = ['onCommand', 'onWidgetVisible', 'onEvent'];
  manifest.idleTimeoutMs = 60000;
  manifest.permissions = [...new Set([
    ...manifest.permissions,
    'data.project.read',
    'data.settings.read',
    'background.run',
  ])];
  manifest.contributes.commands.push(
    { id: id + '.inspect', title: 'Inspect' },
    { id: id + '.onSwitch', title: 'Switch', visibility: 'background' },
    { id: id + '.double', title: 'Double', visibility: 'automation', resultType: 'integer',
      arguments: [{ name: 'count', type: 'integer', required: true, min: 1, max: 8 }] }
  );
  manifest.contributes.aiTools = [{ id: 'double', title: 'Double', description: 'Double an integer', effect: 'read', commandId: id + '.double' }];
  manifest.contributes.extensions = [{ id: 'inspect', title: 'Inspect', location: 'statusbar', commandId: id + '.inspect' }];
  manifest.contributes.events = [{ event: 'workspace.changed', commandId: id + '.onSwitch' }];
  manifest.contributes.widgets.push({
    id: 'custom', title: 'Custom', target: 'home', render: 'remote', remoteUiVersion: 1,
    entry: 'dist/widgets/custom.js', layout: 'fixed', size: { colSpan: 3, rowSpan: 2 },
  });
  assert.equal(manifest.runtime, 'worker');
  assert.notEqual(manifest.runtime, 'ui');
  assert.notEqual(manifest.runtime, 'hybrid');
  assert.equal(manifest.workerRuntime, 'pooled');
  assert.deepEqual(manifest.entry, { worker: 'dist/worker.js' });
  assert(!Object.values(manifest.entry).some((entry) => entry.endsWith('.html')));
  const built = fs.readFileSync(path.join(sourceRoot, 'dist/worker.js'), 'utf8');
  const builtText = built.trimEnd();
  const exportMatch = /export\s*\{\s*il\s+as\s+activate\s*\};\s*$/.exec(builtText);
  assert(exportMatch, 'Expected the built Hello worker export');
  const source = builtText.slice(0, exportMatch.index) + [
    'export async function activate(api, context, signal) {',
    '  await (' + installProbes.toString() + ')(api, context);',
    '  await il(api, context, signal);',
    '}', '',
  ].join('\n');
  return {
    manifest,
    source,
    files: { 'dist/widgets/custom.js': 'export {};\n' },
  };
}

async function check({ profile, run, invoke, enable, until, delay }) {
  const metrics = async () => (await invoke('listPluginRuntimeMetrics')).find((row) => row.pluginId === id);
  const inspect = async () => (await invoke('executePluginCommand', id, id + '.inspect')).result;
  if (phase !== 'install') {
    const safe = phase === 'safe';
    assert.equal((await invoke('getHostSummary')).safeMode, safe);
    assert.equal((await invoke('listPlugins')).find((p) => p.manifest.id === id)?.enabled, !safe);
    if (safe) {
      await assert.rejects(invoke('enablePlugin', id));
      assert.ok(!(await invoke('listContributions')).widgets.some((w) => w.pluginId === id));
    } else {
      assert.equal((await invoke('getPluginSettings', id)).greetingName, 'global');
      assert.equal((await inspect()).name, 'global');
      assert.ok((await run(() => pluginHostApi.workflows.listDefinitions())).some((d) => d.id === 'sample'));
      const view = await until(() => run(() => !!document.querySelector('.remote-plugin-widget')?.shadowRoot), 'persisted widget');
      assert(view);
    }
    return;
  }
  await enable({ manifest: pluginFixture.manifest });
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
  assert(initial.projects.every((item) => Object.keys(item).every((key) => ['id', 'name', 'status'].includes(key))));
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
  const workflow = { version: 1, id: 'sample', name: 'Sandbox', enabled: true, trigger: { type: 'manual' },
    nodes: [{ id: 'run', type: 'command', pluginId: id, commandId: id + '.double', inputs: { count: { value: 3 } } }],
    outputs: { value: { ref: 'nodes.run' } } };
  const automation = (method, ...args) => run((method, ...args) => window.pluginHostApi.workflows[method](...args), method, ...args);
  assert.equal((await automation('validate', workflow)).valid, true);
  await automation('saveDefinition', workflow);
  const runId = await automation('run', 'sample');
  const completed = await until(async () => { const result = await automation('getRun', runId); return result.status === 'running' ? false : result; }, 'workflow');
  assert.equal(completed.status, 'succeeded');
  assert.equal(completed.outputs.value, 6);
  const uiTools = (method, ...args) => run((method, ...args) => window.pluginHostApi.aiTools[method](...args), method, ...args);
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
    await run(() => document.querySelector('.comp-area').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 500, clientY: 370 })));
    await until(() => run(() => { const button = [...document.querySelectorAll('body *')].reverse().find((node) => node.textContent.trim() === '新建组件' && !node.closest('gt-dialog') && node.getBoundingClientRect().width); button?.click(); return !!button; }), 'create menu');
    const set = (index, value) => run((index, value) => { const form = [...document.querySelectorAll('.widget-size-picker__form')].find((el) => !el.closest('gt-dialog')); const select = form?.querySelectorAll('gt-select')[index]; select?.dispatchEvent(new CustomEvent('gt-change', { detail: { value } })); return !!select; }, index, value);
    await until(() => set(0, 'plugin'), 'type'); await until(() => set(1, id), 'plugin'); await until(() => set(2, widgetId), 'widget');
    await delay(160);
    await run(() => [...document.querySelectorAll('.widget-size-picker__footer gt-button:last-child')].find((el) => !el.closest('gt-dialog')).click());
    await delay(480);
    return until(() => run(async (key) => (await homeLayoutApi.getHomeLayout()).categories.flatMap((category) => category.widgets).find((widget) => widget.widgetConfig?.widgetId === key)?.id, widgetId), 'persist ' + widgetId);
  };
  const custom = await add('custom');
  await invoke('disablePlugin', id);
  await until(async () => !(await run(() => document.querySelector('.remote-plugin-widget'))) && (await metrics()).remoteSessionCount === 0, 'dispose remote widget');
  await assert.rejects(inspect());
  assert.equal((await metrics()).runtimeCount, 0);
  console.log('EVOLUTION PASS remote widget, isolation, disable');
  await invoke('enablePlugin', id);
  assert.equal((await invoke('getPluginStateStats', id)).kvKeys > 0, true);
  await until(() => run(() => !!document.querySelector('.remote-plugin-widget')), 'restore remote widget');
  assert.equal((await inspect()).name, 'global');
  console.log('EVOLUTION PASS reactivation');
}

const pluginFixture = createPlugin();
if (!process.versions.electron) launchPhases();
else {
  assert(phases.includes(phase));
  runSuite(group, phase === 'install' ? [pluginFixture] : null, check, 'passed-' + phase);
}
