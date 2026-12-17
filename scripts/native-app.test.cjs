const assert = require('node:assert/strict');
const child = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const templates = path.join(root, 'native_apps/templates');
const read = file => fs.readFileSync(file, 'utf8');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const payload = Buffer.from([0x4d, 0x5a, 0, 255, 13, 10]);

function fixture(t, real = false) {
  const base = fs.mkdtempSync(path.join(templates, '.test-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(base)), fs.realpathSync(templates));
    fs.rmSync(base, { recursive: true, force: true });
  });
  const native = path.join(base, 'native_apps');
  const resources = path.join(base, 'desktop/resources/native-plugins');
  const cli = path.join(base, 'scripts/native-app.cjs');
  const catalog = path.join(resources, 'catalog.json');
  const calls = [];
  fs.mkdirSync(resources, { recursive: true });
  fs.mkdirSync(path.dirname(cli));
  fs.copyFileSync(path.join(__dirname, 'native-app.cjs'), cli);
  fs.mkdirSync(native);
  const localTemplates = path.join(native, 'templates');
  fs.mkdirSync(localTemplates);
  fs.copyFileSync(path.join(templates, 'guyantools.plugin.json'), path.join(localTemplates, 'guyantools.plugin.json'));
  for (const name of ['native-gpui', 'native-wgpu', 'native-slint']) {
    fs.symlinkSync(path.join(templates, name), path.join(localTemplates, name), 'junction');
  }
  const previous = process.env.CARGO_TARGET_DIR;
  process.env.CARGO_TARGET_DIR = real ? path.resolve(root, previous || 'native_apps/target') : 'mock-target';
  t.after(() => {
    if (previous === undefined) delete process.env.CARGO_TARGET_DIR;
    else process.env.CARGO_TARGET_DIR = previous;
  });
  if (real) {
    fs.symlinkSync(path.join(root, 'native_apps/crates'), path.join(native, 'crates'), 'junction');
  } else {
    t.mock.method(child, 'execFileSync', (program, args, { cwd }) => {
      assert.equal(program, 'cargo');
      assert.equal(cwd, base);
      assert.ok(args.includes('--locked'));
      calls.push(args);
      if (args[0] !== 'build') return;
      const app = path.basename(path.dirname(args[args.indexOf('--manifest-path') + 1]));
      const profile = args.includes('--release') ? 'release' : 'debug';
      const dir = path.join(base, 'mock-target', profile);
      assert.equal(args[args.indexOf('--target-dir') + 1], path.dirname(dir));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'guyantools-' + app + (process.platform === 'win32' ? '.exe' : '')), payload);
    });
  }
  fs.writeFileSync(catalog, JSON.stringify({ version: 1, plugins: [] }));
  const { main } = require(cli);
  const run = (...args) => main(args);
  function create(app, backend) {
    run('create', app, '--backend', backend);
    const id = 'guyantools.' + app;
    const resource = path.join(resources, id);
    const manifest = path.join(resource, 'guyantools.plugin.json');
    return { id, resource, manifest, project: path.join(native, 'apps', app) };
  }
  return { base, native, resources, catalog, calls, run, create };
}

test('all backends generate standalone, unapproved projects with namespaced commands', t => {
  const { create, catalog, calls } = fixture(t);
  const initial = read(catalog);
  for (const backend of ['slint', 'gpui', 'wgpu']) {
    const app = 'demo-' + backend;
    const { id, manifest, project } = create(app, backend);
    const data = JSON.parse(read(manifest));
    assert.equal(data.id, id);
    assert.equal(data.trustLevel, 'sandboxed');
    assert.equal(data.nativeUi.backend, backend);
    assert.equal(data.nativeUi.entry.win32, 'bin/' + app + '.exe');
    assert.deepEqual(data.permissions, ['ui.native-window']);
    assert.deepEqual(data.contributes.commands.map(c => c.id), [id + '.open']);
    for (const file of ['Cargo.toml', 'Cargo.lock']) {
      assert.ok(read(path.join(project, file)).includes('name = "guyantools-' + app + '"'));
    }
    const source = read(path.join(project, 'src/main.rs'));
    assert.ok(source.includes('guyantools_native_ui_kit_' + backend));
    for (const api of ['GuyanApp::preview()', 'GuyanApp::connect()', 'AppEvent::Theme', 'AppEvent::Disconnected', 'id == "open"']) {
      assert.ok(source.includes(api));
    }
  }
  assert.equal(read(catalog), initial);
  assert.equal(calls.length, 0);
});

test('rejects traversal, device names, unknown flags/backends, catalog collisions and partial overwrites', t => {
  const { run, create, catalog, resources, native } = fixture(t);
  for (const name of ['../bad', '..\\bad', '/bad', 'C:bad', 'nul', 'con', 'bad.', 'a/b', '--release', '']) {
    assert.throws(() => create(name, 'gpui'), /Invalid native app/);
    assert.throws(() => run('package', name), /Invalid native app/);
  }
  assert.throws(() => create('note', 'other'), /Unknown backend/);
  assert.throws(() => run('create', 'note', '--backend', 'gpui', '--trusted'));
  const { project } = create('note', 'slint');
  const file = path.join(project, 'src/main.rs');
  fs.writeFileSync(file, 'do not replace');
  assert.throws(() => create('note', 'wgpu'), /already exists/);
  assert.equal(read(file), 'do not replace');
  fs.mkdirSync(path.join(resources, 'guyantools.other'));
  assert.throws(() => create('other', 'wgpu'), /already exists/);
  assert.ok(!fs.existsSync(path.join(native, 'apps/other')));
  fs.writeFileSync(catalog, JSON.stringify({ version: 1, plugins: [entry('approved')] }));
  assert.throws(() => create('approved', 'slint'), /already exists/);
});

function entry(app) {
  return { id: 'guyantools.' + app, app, backend: 'slint', runtime: 'native-ui' };
}

test('dev explicitly previews, test stays isolated, build and package hash original bytes', t => {
  const { calls, create, run } = fixture(t);
  const { resource, manifest } = create('note', 'slint');
  const bytes = Buffer.from(read(manifest).replaceAll('\n', '\r\n') + '  ');
  fs.writeFileSync(manifest, bytes);
  run('dev', 'note');
  run('test', 'note');
  assert.equal(calls[0][0], 'run');
  assert.deepEqual(calls[0].slice(-2), ['--', '--preview']);
  assert.equal(calls[1][0], 'test');
  assert.ok(!fs.existsSync(path.join(resource, 'bin')));
  for (const command of ['build', 'package']) {
    run(command, 'note');
    assert.equal(calls.at(-1).includes('--release'), command === 'package');
    assert.deepEqual(fs.readFileSync(path.join(resource, 'bin/note.exe')), payload);
    assert.deepEqual(JSON.parse(read(path.join(resource, 'bin/integrity.json'))), {
      manifest: hash(bytes), binary: hash(payload),
    });
  }
});

test('build-all validates all identities before compiling and stages only catalog-approved files', t => {
  const { native, create, run, catalog, calls } = fixture(t);
  const { id, manifest, resource } = create('note', 'slint');
  create('local', 'gpui');
  const plugin = entry('note');
  const approve = plugins => fs.writeFileSync(catalog, JSON.stringify({ version: 1, plugins }));
  approve([plugin]);
  assert.throws(() => run('build-all'), /mismatch/);
  const trusted = { ...JSON.parse(read(manifest)), trustLevel: 'trusted' };
  fs.writeFileSync(manifest, JSON.stringify(trusted));
  for (const list of [[plugin, plugin], [entry('../note')], [{ ...plugin, backend: 'wgpu' }], [{ ...plugin, runtime: 'native-hybrid' }], [plugin, entry('missing')]]) {
    approve(list);
    assert.throws(() => run('build-all', '--release'));
  }
  approve([plugin]);
  fs.writeFileSync(manifest, JSON.stringify({ ...trusted, contributes: { commands: [{ id: 'open' }] } }));
  assert.throws(() => run('build-all'), /mismatch/);
  fs.writeFileSync(manifest, JSON.stringify(trusted));
  assert.equal(calls.length, 0);
  fs.mkdirSync(path.join(resource, 'bin'));
  fs.writeFileSync(path.join(resource, 'bin/old.exe'), 'obsolete');
  run('build-all', '--release');
  const stage = path.join(native, 'target/package/native-plugins');
  assert.deepEqual(fs.readdirSync(stage).sort(), ['catalog.json', id]);
  assert.deepEqual(fs.readdirSync(path.join(stage, id, 'bin')).sort(), ['integrity.json', 'note.exe']);
  assert.equal(read(path.join(stage, id, 'guyantools.plugin.json')), read(manifest));
  assert.deepEqual(JSON.parse(read(path.join(stage, id, 'bin/integrity.json'))), {
    manifest: hash(fs.readFileSync(manifest)), binary: hash(payload),
  });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('--release'));
});

test('both packagers target the same staged resources and screenshot commands remain available', () => {
  const builder = require('../desktop/electron-builder.config.cjs');
  const staged = 'native_apps/target/package/native-plugins';
  assert.ok(builder.win.extraResources.some(r => r.to === 'native-plugins' && r.from === path.join(root, staged)));
  const forge = read(path.join(root, 'desktop/forge.config.ts'));
  assert.ok(forge.includes(staged));
  assert.match(forge, /prePackage:[\s\S]*'build-all', '--release'/);
  const desktop = require('../desktop/package.json').scripts;
  for (const profile of ['debug', 'release']) {
    assert.equal(desktop['build:native-screenshot:' + profile], 'node scripts/build-native-screenshot.cjs ' + profile);
  }
});

// Opt-in since this links all three UI stacks. Keep Cargo outputs outside the temporary projects.
if (process.env.NATIVE_APP_COMPILE === '1') {
  test('build generated projects against the workspace SDK and kits with --locked', t => {
    const { create, run } = fixture(t, true);
    for (const backend of ['slint', 'gpui', 'wgpu']) {
      const app = 'demo-' + backend;
      const { resource, manifest } = create(app, backend);
      run('build', app);
      const exe = fs.readFileSync(path.join(resource, 'bin', app + '.exe'));
      assert.deepEqual(JSON.parse(read(path.join(resource, 'bin/integrity.json'))), {
        manifest: hash(fs.readFileSync(manifest)), binary: hash(exe),
      });
      run('test', app);
    }
  });
}

test('the legacy screenshot entry and catalog build deliver the current built-ins', t => {
  const real = process.env.NATIVE_APP_COMPILE === '1';
  const { base, native, catalog, resources, run } = fixture(t, real);
  const source = path.join(root, 'desktop/resources/native-plugins');
  fs.copyFileSync(path.join(source, 'catalog.json'), catalog);
  const { plugins } = JSON.parse(read(catalog));
  for (const { app, id } of plugins) {
    fs.mkdirSync(path.join(resources, id));
    fs.copyFileSync(path.join(source, id, 'guyantools.plugin.json'), path.join(resources, id, 'guyantools.plugin.json'));
    if (real) {
      fs.cpSync(path.join(root, 'native_apps/apps', app), path.join(native, 'apps', app), {
        recursive: true, filter: file => path.basename(file) !== 'target',
      });
    }
  }
  const legacy = 'desktop/scripts/build-native-screenshot.cjs';
  fs.mkdirSync(path.join(base, 'desktop/scripts'));
  fs.copyFileSync(path.join(root, legacy), path.join(base, legacy));
  const previous = process.argv;
  try {
    process.argv = [process.execPath, legacy, 'debug'];
    require(path.join(base, legacy));
    assert.ok(fs.existsSync(path.join(resources, 'guyantools.screenshot-native/bin/screenshot-native.exe')));
  } finally { process.argv = previous; }
  run('build-all');
  for (const { id, app } of plugins) {
    const dir = path.join(resources, id);
    assert.deepEqual(JSON.parse(read(path.join(dir, 'bin/integrity.json'))), {
      manifest: hash(fs.readFileSync(path.join(dir, 'guyantools.plugin.json'))),
      binary: hash(fs.readFileSync(path.join(dir, 'bin', app + '.exe'))),
    });
  }
});


test('Windows GPUI prefers explicit FXC, then PATH, then newest installed x64 SDK', { skip: process.platform !== 'win32' }, t => {
  const previous = process.env.GPUI_FXC_PATH;
  t.after(() => {
    if (previous === undefined) delete process.env.GPUI_FXC_PATH;
    else process.env.GPUI_FXC_PATH = previous;
  });
  let onPath = true;
  let kits;
  const probe = t.mock.method(child, 'spawnSync', (program, args) => {
    if (program === 'where.exe') return { status: onPath ? 0 : 1 };
    assert.equal(program, 'reg.exe');
    assert.deepEqual(args, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows Kits\\Installed Roots', '/v', 'KitsRoot10']);
    return { status: 0, stdout: '    KitsRoot10    REG_SZ    ' + kits + '\r\n' };
  });
  const { base, create, run } = fixture(t);
  kits = path.join(base, 'Windows Kits', '10');
  for (const version of ['10.0.9999.0', '10.0.26100.0', '10.0.30000.0']) {
    const arch = version === '10.0.30000.0' ? 'x86' : 'x64';
    const dir = path.join(kits, 'bin', version, arch);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'fxc.exe'), '');
  }
  create('editor', 'gpui');
  const cargoEnv = () => {
    run('test', 'editor');
    return child.execFileSync.mock.calls.at(-1).arguments[2].env;
  };
  process.env.GPUI_FXC_PATH = 'custom.exe';
  assert.equal(cargoEnv().GPUI_FXC_PATH, 'custom.exe');
  assert.equal(probe.mock.callCount(), 0);
  delete process.env.GPUI_FXC_PATH;
  assert.equal(cargoEnv().GPUI_FXC_PATH, undefined);
  assert.equal(probe.mock.callCount(), 1);
  onPath = false;
  const env = cargoEnv();
  assert.equal(env.GPUI_FXC_PATH, path.join(kits, 'bin/10.0.26100.0/x64/fxc.exe'));
  assert.equal(env.Path ?? env.PATH, process.env.PATH);
  assert.equal(process.env.GPUI_FXC_PATH, undefined);
  kits = path.join(base, 'missing');
  assert.equal(cargoEnv().GPUI_FXC_PATH, undefined);
});
