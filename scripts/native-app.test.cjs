const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { main } = require('./native-app.cjs');

const apps = path.resolve(__dirname, '../native_apps/apps');

test('repository shortcuts delegate to the standalone CLI with the project directory', async () => {
  const calls = [];
  const invoke = async (args) => calls.push(args);
  await main(['create', 'demo', '--backend', 'slint'], invoke);
  assert.deepEqual(calls.pop(), ['native', 'create', 'demo', '--root', apps, '--backend', 'slint']);
  for (const action of ['test', 'preview', 'dev', 'build', 'package']) {
    await main([action, 'lyric-island'], invoke);
    assert.deepEqual(calls.pop(), ['native', action, '--root', path.join(apps, 'lyric-island')]);
  }
  for (const name of ['../bad', 'nul', 'C:bad', '--release', 'bad.', undefined])
    await assert.rejects(main(['build', name], invoke), /Invalid native app/);
  assert.equal(calls.length, 0);
});

test('manual batch builds delegate both profiles to the CLI and stay independent of desktop packaging', async () => {
  const calls = [];
  const invoke = async (args) => calls.push(args);
  await main(['build-all'], invoke);
  await main(['build-all', '--release'], invoke);
  await assert.rejects(main(['build-all', '--unknown'], invoke), /build-all/);
  assert.deepEqual(calls, [
    ['native', 'build-all', '--root', apps],
    ['native', 'build-all', '--root', apps, '--release'],
  ]);
  const forge = fs.readFileSync(path.resolve(__dirname, '../desktop/forge.config.ts'), 'utf8');
  const { builtinApps } = require('./stage-builtin-native.cjs');
  assert.ok(builtinApps['desktop-widgets']);
  assert.match(forge, /afterCopy: \[[^\]]*copyBuiltinPrograms/);
  assert.match(forge, /checkDesktopResources/);
  assert.doesNotMatch(forge, /native-plugins/);
});
