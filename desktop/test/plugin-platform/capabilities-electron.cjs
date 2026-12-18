/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Node/Electron integration runner. */
// node desktop/test/plugin-platform/capabilities-electron.cjs after build:app
const assert = require('node:assert/strict');
const { launch } = require('./benchmark-shell.cjs');
const { fixture, runSuite } = require('./fixtures/pooled-integration/index.cjs');
const group = 'capabilities';

const consumer = 'smoke.consumer';
const first = 'smoke.first';
const second = 'smoke.second';
const capabilityId = 'text.sample';
const command = consumer + '.probe';

// These functions are written as worker modules and run entirely inside plugin sandboxes.
async function providerWorker(api, { pluginId }, capabilityId) {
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
      } catch {
        return { provider: pluginId, text: 'expired' };
      }
      throw Error('Handle survived completion');
    }
    return { provider: pluginId, text: payload.text.toUpperCase() };
  });
}

async function consumerWorker(api, context, capabilityId, command) {
  if (context.pluginId + '.probe' !== command) throw Error('Wrong consumer context');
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

function provider(id, version) {
  const text = { type: 'string', minLength: 1 };
  return fixture(id, providerWorker, [capabilityId], {
    permissions: ['commands.execute', 'files.read'],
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
const caller = fixture(consumer, consumerWorker, [capabilityId, command], {
      permissions: ['commands.execute', 'files.read', 'files.write'],
      dependencies: [
        { capability: capabilityId, operation: 'convert', optional: true, versionRange: '^2.0.0' },
        { capability: capabilityId, operation: 'read', providerPluginId: first, optional: true },
      ],
      contributes: { commands: [{ id: command, title: 'Probe capability IPC' }] },
});
const firstProvider = provider(first, '2.1.0');
const secondProvider = provider(second, '2.4.0');

async function check({ invoke, until, enable }) {
  const probe = async (input) =>
    (await invoke('executePluginCommand', consumer, command, input)).result;
  const discover = (versionRange) =>
    probe({ action: 'discover', operation: 'convert', versionRange });
  const events = () => probe({ action: 'events' });
  const convert = (text, extra = {}) => probe({ payload: { text }, ...extra });
  await enable(caller);
  assert.deepEqual(await discover('*'), []);
  await enable(firstProvider);
  await enable(secondProvider);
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
  assert.equal((await convert('abc')).error, 'INVALID_INPUT');
  assert.equal(await probe({ action: 'choose', providerPluginId: first }), 'selected');
  assert.deepEqual(await convert('abc'), { provider: first, text: 'ABC' });
  assert.deepEqual(await convert('xyz', { providerPluginId: second }), {
    provider: second,
    text: 'XYZ',
  });
  assert.equal((await convert('abc', { versionRange: '^3.0.0' })).error, 'INCOMPATIBLE_HOST');
  assert.equal((await convert(42)).error, 'INVALID_INPUT');
  assert.equal((await convert('invalid-result')).error, 'INVALID_INPUT');
  assert.equal((await convert('abc', { operation: 'private' })).error, 'PERMISSION_DENIED');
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
}

if (!process.versions.electron) launch(__filename, group);
else runSuite(group, [caller, firstProvider, secondProvider], check);
