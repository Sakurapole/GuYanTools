// pnpm --dir desktop exec electron test/plugin-platform/workflows-electron.cjs
// Real PluginHost, IPC, command/capability routers, grants and disk I/O. All domain
// providers are generated OFFLINE MOCKS. No codecs, models or user documents.
const { app, BrowserWindow, clipboard, dialog, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');
const desktop = path.resolve(__dirname, '../..');
const profile = fs.mkdtempSync(path.join(tmpdir(), 'gt-workflow-offline-'));
const isolated = [
  'home',
  'appData',
  'userData',
  'sessionData',
  'downloads',
  'documents',
  'desktop',
  'pictures',
  'videos',
  'music',
  'logs',
  'crashDumps',
];
app.setAppPath(desktop);
for (const name of ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA']) process.env[name] = profile;
for (const name of isolated) app.setPath(name, profile);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.on('session-created', (session) => {
  session.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_request, done) => done({ cancel: true })
  );
});
// Main-process HTTP clients use Node networking independently of Chromium.
for (const protocol of ['node:http', 'node:https']) {
  const client = require(protocol);
  client.request = client.get = () => {
    throw Error('Workflow fixture is offline');
  };
}
globalThis.fetch = async () => {
  throw Error('Workflow fixture is offline');
};
clipboard.availableFormats = () => [];
clipboard.readText = () => '';
app.on('browser-window-created', (_, win) => {
  win.show = win.showInactive = () => {};
  win.webContents.setBackgroundThrottling(false);
});
let passed = false;
app.on('before-quit', (event) => {
  if (!passed) {
    event.preventDefault();
    console.error('WORKFLOW ERROR application quit before the checks completed');
    app.exit(1);
  }
});
const actions = [];
let selected;
let decision;
dialog.showOpenDialog = async (options) => {
  const selection = selected;
  selected = undefined;
  assert.ok(selection && options.properties.includes('openDirectory'));
  assert.ok(fs.realpathSync(selection).startsWith(fs.realpathSync(profile) + path.sep));
  return { canceled: false, filePaths: [selection] };
};
dialog.showSaveDialog = async () => ({ canceled: true });
dialog.showMessageBox = async (options) => {
  if (options.message !== '允许工作流写入指定目标？' || !decision) return { response: 0 };
  assert.equal(options.defaultId, 0);
  assert.equal(options.cancelId, 0);
  const current = decision;
  decision = undefined;
  actions.push(options.detail);
  return { response: await current(options) };
};
dialog.showErrorBox = (title, message) => {
  console.error('WORKFLOW ERROR', title, message);
  app.exit(2);
};
const example = (name) =>
  JSON.parse(fs.readFileSync(path.join(desktop, '../examples/workflows', name + '.json'), 'utf8'));
const graphs = ['download-video', 'screenshot-knowledge', 'classify-files'].map(example);
const fixtures = new Map();
// Build each worker manifest from the actual graph and the fixture data policy.
const operations = {
  inspect: { domain: 'downloads' },
  transcode: { domain: 'media', reads: ['source'] },
  thumbnail: { domain: 'media', reads: ['source'] },
  save: { domain: 'files', writes: true },
  notify: { domain: 'notifications' },
  ocr: { domain: 'vision', reads: ['image'] },
  translate: { domain: 'language' },
  classify: { domain: 'files', reads: ['directory'] },
  move: { domain: 'files', reads: ['source'], writes: true },
};
for (const graph of graphs)
  for (const node of graph.nodes) {
    if (!node.pluginId) continue;
    const meta = operations[node.id];
    assert.ok(meta);
    assert.equal(!!node.write, !!meta.writes);
    const entries = fixtures.get(node.pluginId) ?? [];
    entries.push({
      ...meta,
      id: node.id,
      commandId: node.commandId,
      capabilityId: node.capabilityId,
      operation: node.operation,
      arguments: Object.keys(node.inputs ?? {}),
    });
    fixtures.set(node.pluginId, entries);
  }

// This function is serialized and executed in a sandboxed browser worker.
async function provider(api, id, entries) {
  const calls = [];
  const config = {};
  await api.commands.register(id + '.fixture', async (input) => {
    if (input.task === 'grant') {
      const grant = await api.files.pickDirectoryGrant(input.mode);
      return grant.id;
    }
    if (input.task === 'revoke') {
      await api.files.revoke(input.id);
      return true;
    }
    if (input.task === 'config') Object.assign(config, input.values);
    return calls;
  });
  const read = async (grant, name) => atob(await api.files.read(grant, name));
  const run = async (entry, p) => {
    calls.push(entry.id);
    const check = (ok) => {
      if (!ok) throw Error('Unexpected mock input ' + entry.id);
    };
    const write = async (name, value) => {
      check(entry.writes && p.write.target && p.write.conflict);
      // Always write the same name. Only the host resolves conflicts.
      await api.files.write(p.write.target, name, btoa(value));
      if (config.failAfterWrite) throw Error('controlled fixture failure');
    };
    switch (entry.id) {
      case 'inspect':
        return {
          mimeType: p.downloadId === 'movie' ? 'video/mp4' : 'text/plain',
          grantId: config.media,
          destinationGrant: config.destination,
        };
      case 'transcode':
        check(p.format === 'mp4' && (await read(p.source, 'clip.txt')) === 'MOCK CLIP');
        return { grantId: p.source };
      case 'thumbnail':
        check((await read(p.source, 'clip.txt')) === 'MOCK CLIP');
        return { grantId: 'mock-thumbnail' };
      case 'save':
        if (id === 'sample.knowledge') {
          check(p.document.body === 'MOCK_TRANSLATION');
          await write('note.md', p.document.body);
          return { id: 'mock-note' };
        }
        check(p.video === config.media && p.thumbnail === 'mock-thumbnail');
        await write('video.txt', 'MOCK VIDEO + THUMBNAIL');
        return { id: 'mock-video' };
      case 'notify':
        check(p.savedId === 'mock-video');
        return true;
      case 'ocr':
        return { text: await read(p.image, 'capture.txt') };
      case 'translate':
        check(p.language === 'zh-CN' && p.text === 'MOCK OCR');
        return { text: 'MOCK_TRANSLATION' };
      case 'classify':
        check((await read(p.directory, 'report.txt')) === 'MOCK REPORT');
        return { count: 1, plan: ['report.txt'] };
      case 'move':
        check(p.plan[0] === 'report.txt');
        await write('classified.txt', await read(p.source, p.plan[0]));
        return { count: 1 };
      default:
        throw Error('Unknown fixture operation');
    }
  };
  for (const entry of entries.filter((e) => e.commandId))
    await api.commands.register(entry.commandId, (p) => run(entry, p));
  for (const cap of new Set(entries.map((e) => e.capabilityId).filter(Boolean)))
    await api.capabilities.register(cap, (op, p) =>
      run(
        entries.find((e) => e.capabilityId === cap && e.operation === op),
        p
      )
    );
  await api.lifecycle.ready();
}
function createProvider(id, entries) {
  const directory = path.join(profile, 'fixtures', id);
  fs.mkdirSync(directory, { recursive: true });
  const permissions = ['commands.execute'];
  if (
    graphs.some(
      (graph) =>
        graph.trigger.event === 'downloads.completed' && graph.nodes.some((n) => n.pluginId === id)
    )
  ) {
    permissions.push('background.run', 'downloads.manage');
  }
  if (entries.some((e) => e.reads)) permissions.push('files.read');
  if (entries.some((e) => e.writes)) permissions.push('files.write');
  if (entries.some((e) => e.writes || e.reads)) permissions.push('system.dialog');
  const commands = [{ id: id + '.fixture', title: 'Offline controls' }];
  const capabilities = [];
  for (const entry of entries) {
    const props = { writes: !!entry.writes, idempotent: !entry.writes };
    if (entry.commandId) {
      commands.push({
        ...props,
        id: entry.commandId,
        title: entry.domain + ' / ' + entry.id,
        visibility: 'automation',
        arguments: entry.arguments.map((name) => ({
          name,
          type: name === 'plan' ? 'array' : name === 'document' ? 'object' : 'string',
          required: true,
        })),
      });
    } else {
      let cap = capabilities.find((c) => c.id === entry.capabilityId);
      if (!cap) {
        cap = {
          id: entry.capabilityId,
          kind: 'mock.' + entry.domain,
          operations: [],
          operationContracts: {},
        };
        capabilities.push(cap);
      }
      cap.operations.push(entry.operation);
      cap.operationContracts[entry.operation] = {
        ...props,
        automation: true,
        providerPermissions: ['files.read'],
        inputSchema: {
          type: 'object',
          properties: Object.fromEntries(entry.arguments.map((name) => [name, { type: 'string' }])),
          required: entry.arguments,
          additionalProperties: false,
        },
        outputSchema: { type: 'object' },
      };
    }
  }
  const manifest = {
    schemaVersion: '1.1',
    id,
    name: id.replaceAll('.', '-'),
    displayName: 'MOCK ' + id,
    version: '1.0.0',
    description: 'Controlled offline test provider',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.0.0',
    trustLevel: 'sandboxed',
    runtime: 'worker',
    entry: { worker: 'worker.html' },
    permissions,
    capabilities,
    contributes: { commands },
  };
  fs.writeFileSync(path.join(directory, 'guyantools.plugin.json'), JSON.stringify(manifest));
  fs.writeFileSync(
    path.join(directory, 'worker.html'),
    '<!doctype html><meta charset=utf-8><meta http-equiv=Content-Security-Policy content="default-src \u0027none\u0027;script-src \u0027self\u0027"><script type=module src=worker.js></script>'
  );
  fs.writeFileSync(
    path.join(directory, 'worker.js'),
    'await (' +
      provider.toString() +
      ')(window.pluginAPI,...' +
      JSON.stringify([id, entries]) +
      ');'
  );
  return { directory, permissions };
}

async function until(read, label) {
  for (let i = 0; i < 120; i++) {
    const value = await read();
    if (value) return value;
    await sleep(100);
  }
  throw Error('Timeout waiting for ' + label);
}
const root = path.join(profile, 'test-data');
const createDir = (name) => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
async function check() {
  await app.whenReady();
  for (const name of isolated) {
    const full = path.resolve(app.getPath(name));
    assert.ok(full === profile || full.startsWith(profile + path.sep), name);
  }
  setTimeout(() => ipcMain.emit('splash:enter-app'), 1100);
  const win = await until(
    () =>
      BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('main_window/index.html')
      ),
    'main window'
  );
  const run = (fn, ...args) =>
    win.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')');
  await until(() => run(() => !!document.querySelector('.comp-area')), 'home');
  const invoke = (method, ...args) =>
    run((key, ...args) => window.pluginHostApi[key](...args), method, ...args);
  const workflows = (method, ...args) =>
    run((key, ...args) => window.pluginHostApi.workflows[key](...args), method, ...args);
  const control = async (id, input = {}) =>
    (await invoke('executePluginCommand', id, id + '.fixture', input)).result;
  for (const [id, entries] of fixtures) {
    const { directory, permissions } = createProvider(id, entries);
    await invoke('registerLocalPlugin', directory, permissions);
    await invoke('enablePlugin', id);
    assert.deepEqual(await control(id), []);
  }
  console.log(
    'WORKFLOW PASS installed ' +
      fixtures.size +
      ' real sandbox workers (all domain providers are offline mocks)'
  );
  const grant = async (id, dir, mode) => {
    selected = dir;
    const value = await control(id, { task: 'grant', mode });
    assert.equal(selected, undefined);
    assert.equal(typeof value, 'string');
    return value;
  };
  const [download, screenshot, organizer] = graphs;
  const media = createDir('media'),
    captures = createDir('capture'),
    source = createDir('source');
  const videos = createDir('videos'),
    notes = createDir('notes'),
    dest = createDir('dest');
  fs.writeFileSync(path.join(media, 'clip.txt'), 'MOCK CLIP');
  fs.writeFileSync(path.join(captures, 'capture.txt'), 'MOCK OCR');
  fs.writeFileSync(path.join(source, 'report.txt'), 'MOCK REPORT');
  const mediaId = await grant('sample.media', media, 'read');
  const destination = await grant('sample.downloads', videos, 'write');
  await control('sample.downloads', { task: 'config', values: { media: mediaId, destination } });
  const shot = {
    screenshotGrant: await grant('sample.vision', captures, 'read'),
    notebookId: await grant('sample.knowledge', notes, 'write'),
  };
  const dirs = {
    directoryGrant: await grant('sample.organizer', source, 'read'),
    destinationGrant: await grant('sample.organizer', dest, 'write'),
  };
  for (const graph of graphs) {
    const report = await workflows('validate', graph);
    assert.equal(report.valid, true, report.errors.join(','));
    await workflows('saveDefinition', { ...graph, enabled: true });
  }
  const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');
  async function execute(graph, inputs, status = 'succeeded', trial = false) {
    const id = trial
      ? await workflows('trial', graph, inputs)
      : await workflows('run', graph.id, inputs);
    const result = await until(async () => {
      const r = await workflows('getRun', id);
      return r && r.status !== 'running' && r;
    }, graph.id);
    assert.equal(result.status, status, JSON.stringify(result));
    return result;
  }
  const allow = () => {
    decision = () => 1;
  };
  const skipped = await execute(download, { downloadId: 'other' });
  assert.equal(skipped.outputs.isVideo, false);
  assert.ok(skipped.nodes.slice(2).every((n) => n.status === 'skipped'));
  assert.equal(actions.length, 0);
  allow();
  const video = await execute(download, { downloadId: 'movie' });
  assert.deepEqual(video.outputs, { isVideo: true, savedId: 'mock-video' });
  assert.deepEqual(await control('sample.media'), ['transcode', 'thumbnail']);
  assert.deepEqual(await control('sample.notifications'), ['notify']);
  assert.equal(read(videos, 'video.txt'), 'MOCK VIDEO + THUMBNAIL');
  console.log(
    'WORKFLOW PASS download graph via manual input, condition, mock transcode, thumbnail, save and notification'
  );
  allow();
  assert.deepEqual((await execute(screenshot, shot)).outputs, { documentId: 'mock-note' });
  assert.equal(read(notes, 'note.md'), 'MOCK_TRANSLATION');
  assert.deepEqual(await control('sample.vision'), ['ocr']);
  assert.deepEqual(await control('sample.language'), ['translate']);
  console.log(
    'WORKFLOW PASS mock OCR, translation and knowledge save to a temporary Markdown file'
  );
  allow();
  assert.deepEqual((await execute(organizer, dirs)).outputs, { moved: 1 });
  assert.deepEqual(await control('sample.organizer'), ['classify', 'move']);
  assert.equal(read(dest, 'classified.txt'), 'MOCK REPORT');
  assert.equal(read(source, 'report.txt'), 'MOCK REPORT');
  assert.equal(actions.length, 3);
  console.log('WORKFLOW PASS mock classification and move (copy to temp, no deletion)');
  const file = path.join(dest, 'classified.txt');
  fs.writeFileSync(file, 'keep');
  for (const conflict of ['skip', 'rename', 'fail', 'overwrite']) {
    const graph = structuredClone(organizer);
    graph.nodes[1].write.conflict = conflict;
    allow();
    await execute(graph, dirs, conflict === 'fail' ? 'failed' : 'succeeded', true);
    assert.equal(
      read(dest, 'classified.txt'),
      conflict === 'overwrite' ? 'MOCK REPORT' : 'keep',
      conflict
    );
    if (conflict === 'rename') assert.equal(read(dest, 'classified (1).txt'), 'MOCK REPORT');
    assert.ok(!fs.readdirSync(dest).some((name) => name.startsWith('.guyantools-workflow-')));
  }
  console.log('WORKFLOW PASS host conflict policies and output cleanup');
  await control('sample.organizer', { task: 'config', values: { failAfterWrite: true } });
  const snapshot = fs.readdirSync(dest);
  const rollback = structuredClone(organizer);
  rollback.nodes[1].write.conflict = 'rename';
  allow();
  assert.equal((await execute(rollback, dirs, 'failed', true)).error, 'INVOCATION_FAILED');
  assert.deepEqual(fs.readdirSync(dest), snapshot);
  await control('sample.organizer', { task: 'config', values: { failAfterWrite: false } });
  console.log('WORKFLOW PASS failed provider discarded staged data');
  const invalid = async (fields, badStep) => {
    const prompts = actions.length;
    const result = await execute(organizer, { ...dirs, ...fields }, 'failed');
    assert.equal(result.nodes.at(-1).nodeId, badStep);
    assert.equal(actions.length, prompts);
  };
  const foreignFile = structuredClone(organizer);
  foreignFile.nodes[0].inputs.extra = {
    value: { grantId: shot.screenshotGrant, targetPath: 'capture.txt' },
  };
  assert.equal(
    (await execute(foreignFile, dirs, 'failed', true)).nodes[0].error,
    'WORKFLOW_FAILED'
  );
  const traversal = structuredClone(organizer);
  traversal.nodes[0].inputs.extra = {
    value: { grantId: dirs.directoryGrant, targetPath: '../notes/note.md' },
  };
  assert.equal((await execute(traversal, dirs, 'failed', true)).nodes[0].error, 'WORKFLOW_FAILED');
  const forged = structuredClone(organizer);
  forged.nodes[1].inputs.write = {
    value: { target: dirs.destinationGrant, conflict: 'overwrite' },
  };
  assert.equal((await execute(forged, dirs, 'failed', true)).nodes[1].error, 'WORKFLOW_FAILED');
  await invalid({ directoryGrant: shot.screenshotGrant }, 'classify');
  await invalid({ directoryGrant: dirs.destinationGrant }, 'classify');
  await invalid({ destinationGrant: dirs.directoryGrant }, 'move');
  await invalid({ destinationGrant: shot.notebookId }, 'move');
  await invalid({ destinationGrant: dest }, 'move');
  const moves = async () =>
    (await control('sample.organizer')).filter((name) => name === 'move').length;
  const count = await moves();
  decision = () => 0;
  assert.equal((await execute(organizer, dirs, 'failed')).error, 'WRITE_DECLINED');
  decision = async () => {
    await control('sample.organizer', { task: 'revoke', id: dirs.destinationGrant });
    return 1;
  };
  await execute(organizer, dirs, 'failed');
  assert.equal(await moves(), count);
  await control('sample.organizer', { task: 'revoke', id: dirs.directoryGrant });
  await invalid({}, 'classify');
  assert.doesNotMatch(
    JSON.stringify(await workflows('listRuns')),
    /MOCK OCR|MOCK REPORT|MOCK_TRANSLATION/
  );
  console.log(
    'WORKFLOW PASS wrong-owner, access mode, cancellation, revocation and history privacy'
  );
  for (const id of fixtures.keys()) await invoke('disablePlugin', id);
  passed = true;
  app.quit();
}
setTimeout(() => {
  console.error('WORKFLOW TIMEOUT');
  app.exit(3);
}, 75000).unref();
require(path.join(desktop, '.vite/build/index.js'));
check().catch((error) => {
  console.error('WORKFLOW ERROR', error);
  app.exit(1);
});
