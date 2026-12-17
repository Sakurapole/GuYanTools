// pnpm --dir desktop exec electron test/plugin-platform/capabilities-electron.cjs
const { app, BrowserWindow, clipboard, dialog, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

const desktop = path.resolve(__dirname, '../..');
const profile = fs.mkdtempSync(path.join(tmpdir(), 'gt-capabilities-'));
app.setAppPath(desktop);
const isolated = ['appData', 'userData', 'sessionData'];
for (const key of isolated) app.setPath(key, profile);

// The normal desktop startup also starts clipboard history. Keep it out of this fixture.
clipboard.availableFormats = () => [];
clipboard.readText = () => '';

const consumer = 'smoke.consumer';
const first = 'smoke.first';
const second = 'smoke.second';
const capabilityId = 'text.sample';
const command = consumer + '.probe';

// These functions are written as worker modules and run entirely inside plugin sandboxes.
async function providerWorker(api, capabilityId) {
  const { pluginId } = await api.getContext();
  let lastHandle;
  await api.capabilities.register(capabilityId, async (operation, payload) => {
    if (operation === 'read') {
      if (Object.keys(payload).sort().join(',') !== 'handle,size') throw Error('Unscoped file');
      lastHandle = payload.handle;
      const bytes = await api.capabilities.readGrant(lastHandle, 1, payload.size - 1);
      return Array.from(bytes).join(',');
    }
    if (payload.text === 'invalid-result') return { provider: pluginId, text: 7 };
    if (payload.text === 'check-expiry') {
      if (!lastHandle) throw Error('No prior handoff');
      try {
        await api.capabilities.readGrant(lastHandle, 0, 1);
      } catch (error) {
        if (!String(error).includes('PLUGIN_CAPABILITY_GRANT_DENIED')) throw error;
        return { provider: pluginId, text: 'expired' };
      }
      throw Error('Handle survived completion');
    }
    return { provider: pluginId, text: payload.text.toUpperCase() };
  });
}

async function consumerWorker(api, capabilityId, command) {
  const events = [];
  const caps = api.capabilities;
  caps.onAvailabilityChanged((event) => events.push(event));
  await api.commands.register(command, async ({ action, ...input }) => {
    try {
      if (action === 'events') return events.slice();
      if (action === 'discover') return await caps.discover({ capabilityId, ...input });
      if (action === 'choose') {
        await caps.setDefaultProvider(capabilityId, input.providerPluginId);
        return 'selected';
      }
      if (action === 'file') {
        const grant = await api.files.createDataGrant('read-write');
        try {
          const targetPath = 'sample.bin';
          await api.files.write(grant.id, targetPath, btoa('ABCD'));
          const bytes = await caps.invoke({
            capabilityId,
            operation: 'read',
            payload: { grantId: grant.id, targetPath },
          });
          // The original file grant must still work when the derived handle expires.
          const expiry = await caps.invoke({
            capabilityId,
            operation: 'convert',
            payload: { text: 'check-expiry' },
          });
          return { bytes, expiry, original: atob(await api.files.read(grant.id, targetPath)) };
        } finally {
          await api.files.revoke(grant.id);
        }
      }
      return await caps.invoke({ capabilityId, operation: 'convert', ...input });
    } catch (error) {
      return { error: error.message || String(error) };
    }
  });
}

function fixture(id, worker, extra) {
  const folder = path.join(profile, 'fixtures', id);
  fs.mkdirSync(folder, { recursive: true });
  const manifest = {
    schemaVersion: '1.1',
    id,
    name: id.replaceAll('.', '-'),
    displayName: id,
    version: '1.0.0',
    description: 'Capability IPC fixture',
    pluginApiVersion: '1.0.0',
    hostVersionRange: '>=1.0.0',
    trustLevel: 'sandboxed',
    runtime: 'worker',
    entry: { worker: 'worker.html' },
    permissions: ['commands.execute', 'files.read'],
    capabilities: [],
    contributes: {},
    ...extra,
  };
  fs.writeFileSync(path.join(folder, 'guyantools.plugin.json'), JSON.stringify(manifest));
  fs.writeFileSync(
    path.join(folder, 'worker.html'),
    '<!doctype html><meta charset=utf-8><meta http-equiv=Content-Security-Policy content="default-src \u0027none\u0027; script-src \u0027self\u0027"><script type=module src=worker.js></script>'
  );
  fs.writeFileSync(
    path.join(folder, 'worker.js'),
    'await (' +
      worker.toString() +
      ')(window.pluginAPI, ...' +
      JSON.stringify([capabilityId, command]) +
      ');\nawait window.pluginAPI.lifecycle.ready();\n'
  );
  return { folder, manifest };
}

function provider(id, version) {
  const text = { type: 'string', minLength: 1 };
  return fixture(id, providerWorker, {
    activationEvents: ['onCommand'],
    capabilities: [
      {
        id: capabilityId,
        kind: 'text.service',
        version: '1.0.0',
        operations: ['convert', 'read', 'private'],
        operationContracts: {
          convert: {
            version,
            inputSchema: {
              type: 'object',
              properties: { text },
              required: ['text'],
              additionalProperties: false,
            },
            outputSchema: {
              type: 'object',
              properties: { text, provider: text },
              required: ['text', 'provider'],
            },
          },
          read: { inputSchema: { type: 'file' }, outputSchema: text },
        },
      },
    ],
  });
}
async function until(read, label) {
  for (let i = 0; i < 100; i++) {
    const result = await read();
    if (result) return result;
    await sleep(100);
  }
  throw Error('Timed out waiting for ' + label);
}
app.on('browser-window-created', (_, window) => {
  window.show = window.showInactive = () => {};
  window.webContents.setBackgroundThrottling(false);
});
dialog.showErrorBox = (title, message) => {
  console.error('CAPABILITIES ERROR', title, message);
  app.exit(2);
};
setTimeout(() => {
  console.error('CAPABILITIES TIMEOUT');
  app.exit(3);
}, 55000).unref();
require(path.join(desktop, '.vite/build/index.js'));

async function check() {
  await app.whenReady();
  for (const key of isolated) {
    const resolved = path.resolve(app.getPath(key));
    assert.ok(resolved === profile || resolved.startsWith(profile + path.sep), key);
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
    run((name, ...params) => window.pluginHostApi[name](...params), method, ...args);
  const enable = async ({ folder, manifest }) => {
    await invoke('registerLocalPlugin', folder, manifest.permissions);
    await invoke('enablePlugin', manifest.id);
  };
  const probe = async (input) =>
    (await invoke('executePluginCommand', consumer, command, input)).result;
  const discover = (versionRange) =>
    probe({ action: 'discover', operation: 'convert', versionRange });
  const events = () => probe({ action: 'events' });
  const convert = (text, extra = {}) => probe({ payload: { text }, ...extra });
  await enable(
    fixture(consumer, consumerWorker, {
      permissions: ['commands.execute', 'files.read', 'files.write'],
      dependencies: [
        { capability: capabilityId, operation: 'convert', optional: true, versionRange: '^2.0.0' },
        { capability: capabilityId, operation: 'read', providerPluginId: first, optional: true },
      ],
      contributes: { commands: [{ id: command, title: 'Probe capability IPC' }] },
    })
  );
  assert.deepEqual(await discover('*'), []);
  await enable(provider(first, '2.1.0'));
  await enable(provider(second, '2.4.0'));
  await until(
    async () =>
      (await events()).some(
        (e) => e.available && e.pluginId === second && e.qualifiedId === second + '.' + capabilityId
      ),
    'provider registration'
  );
  const found = await discover('^2.0.0');
  assert.deepEqual(found.map((p) => p.pluginId).sort(), [first, second]);
  assert.deepEqual(found[0].operations, ['convert']);
  assert.deepEqual(
    (await discover('>=2.3.0 <3.0.0')).map((p) => p.pluginId),
    [second]
  );
  assert.deepEqual(await discover('^3.0.0'), []);
  console.log('CAPABILITIES PASS availability, discovery and operation versions');
  assert.match((await convert('abc')).error, /AMBIGUOUS/);
  assert.equal(await probe({ action: 'choose', providerPluginId: first }), 'selected');
  assert.deepEqual(await convert('abc'), { provider: first, text: 'ABC' });
  assert.deepEqual(await convert('xyz', { providerPluginId: second }), {
    provider: second,
    text: 'XYZ',
  });
  assert.match((await convert('abc', { versionRange: '^3.0.0' })).error, /VERSION_MISMATCH/);
  assert.match((await convert(42)).error, /INPUT_INVALID/);
  assert.match((await convert('invalid-result')).error, /OUTPUT_INVALID/);
  assert.match((await convert('abc', { operation: 'private' })).error, /DEPENDENCY_NOT_DECLARED/);
  console.log('CAPABILITIES PASS provider choice, invocation, schema and operation rejection');
  assert.deepEqual(await probe({ action: 'file' }), {
    bytes: '66,67,68',
    expiry: { provider: first, text: 'expired' },
    original: 'ABCD',
  });
  console.log('CAPABILITIES PASS scoped file read and handle expiry');
  await invoke('disablePlugin', first);
  await until(
    async () => (await events()).some((e) => !e.available && e.pluginId === first),
    'provider removal'
  );
  assert.deepEqual(
    (await discover('*')).map((p) => p.pluginId),
    [second]
  );
  assert.match((await convert('abc')).error, /NOT_FOUND/);
  assert.equal(await probe({ action: 'choose', providerPluginId: second }), 'selected');
  assert.deepEqual(await convert('abc'), { provider: second, text: 'ABC' });
  await invoke('disablePlugin', second);
  await invoke('disablePlugin', consumer);
  console.log('CAPABILITIES PASS provider disable, pinned selection and switch');
  app.quit();
}
check().catch((error) => {
  console.error('CAPABILITIES ERROR', error);
  app.exit(1);
});
