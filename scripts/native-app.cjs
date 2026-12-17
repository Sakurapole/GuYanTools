const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const native = path.join(root, 'native_apps');
const apps = path.join(native, 'apps');
const templates = path.join(native, 'templates');
const resources = path.join(root, 'desktop/resources/native-plugins');
const catalogFile = path.join(resources, 'catalog.json');
const manifestName = 'guyantools.plugin.json';
const backends = ['gpui', 'slint', 'wgpu'];
const runtimes = ['native-ui', 'native-hybrid'];
const usage = 'native-app create <app> --backend <slint|gpui|wgpu> | dev|test|build|package <app> | build-all [--release]';

function checkApp(app) {
  if (typeof app !== 'string' || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(app) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(app)) {
    throw new Error('Invalid native app: ' + app);
  }
}

function catalog() {
  const { version, plugins } = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
  if (version !== 1 || !Array.isArray(plugins) ||
      new Set(plugins.map(plugin => plugin.id)).size !== plugins.length) {
    throw new Error('Invalid native catalog');
  }
  for (const { app, id, backend, runtime } of plugins) {
    checkApp(app);
    if (id !== 'guyantools.' + app || !backends.includes(backend) || !runtimes.includes(runtime)) {
      throw new Error('Invalid catalog entry: ' + id);
    }
  }
  return plugins;
}

function checkPath(file) {
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('Unexpected link: ' + file);
  }
}

function create(app, backend) {
  checkApp(app);
  if (!backends.includes(backend)) throw new Error('Unknown backend: ' + backend);
  const project = path.join(apps, app);
  const resource = path.join(resources, 'guyantools.' + app);
  if (catalog().some(plugin => plugin.app === app) || fs.existsSync(project) || fs.existsSync(resource)) {
    throw new Error('Native app already exists: ' + app);
  }
  const manifest = fs.readFileSync(path.join(templates, manifestName), 'utf8')
    .replaceAll('__app__', app).replaceAll('__backend__', backend);
  const files = ['Cargo.toml', 'Cargo.lock', 'src/main.rs'].map(file => {
    const source = path.join(templates, 'native-' + backend, file);
    return [file, fs.readFileSync(source, 'utf8').replaceAll('guyantools-template-' + backend, 'guyantools-' + app)];
  });
  fs.mkdirSync(apps, { recursive: true });
  fs.mkdirSync(project);
  fs.mkdirSync(resource);
  fs.mkdirSync(path.join(project, 'src'));
  for (const [file, text] of files) fs.writeFileSync(path.join(project, file), text, { flag: 'wx' });
  fs.writeFileSync(path.join(resource, manifestName), manifest, { flag: 'wx' });
  console.log('已创建未批准原生工程。预览请运行 pnpm native-app:dev ' + app);
}

function inspect(app, approved) {
  checkApp(app);
  const id = 'guyantools.' + app;
  const project = path.join(apps, app);
  const resource = path.join(resources, id);
  const manifest = path.join(resource, manifestName);
  const bin = path.join(resource, 'bin');
  const binary = path.join(bin, app + '.exe');
  const integrity = path.join(bin, 'integrity.json');
  for (const file of [project, resource, manifest, bin, binary, integrity]) checkPath(file);
  const data = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const ui = data.nativeUi;
  const commands = data.contributes?.commands ?? [];
  if (data.id !== id || data.schemaVersion !== '1.1' || !runtimes.includes(data.runtime) ||
      !backends.includes(ui?.backend) || ui.protocolVersion !== 1 || ui.tokensVersion !== '1.0.0' ||
      ui.entry?.win32 !== 'bin/' + app + '.exe' ||
      !Array.isArray(data.permissions) || !data.permissions.includes('ui.native-window') ||
      !Array.isArray(commands) || commands.some(command => !command?.id?.startsWith(id + '.')) ||
      (approved ? data.trustLevel !== 'trusted' || approved.backend !== ui.backend || approved.runtime !== data.runtime
        : data.trustLevel !== 'sandboxed')) {
    throw new Error('Native manifest mismatch: ' + id);
  }
  return { app, id, backend: ui.backend, project, resource, manifest, bin, binary, integrity };
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function cargoEnv(backend) {
  const env = process.env;
  if (backend !== 'gpui' || process.platform !== 'win32' || env.GPUI_FXC_PATH) return env;

  // Respect GPUI's PATH lookup before falling back to a non-default Windows SDK drive.
  const options = { windowsHide: true, encoding: 'utf8' };
  if (spawnSync('where.exe', ['fxc.exe'], options).status === 0) return env;
  const key = 'HKLM\\SOFTWARE\\Microsoft\\Windows Kits\\Installed Roots';
  const query = spawnSync('reg.exe', ['query', key, '/v', 'KitsRoot10'], options);
  if (query.status !== 0) return env;
  const kits = query.stdout.match(/^\s*KitsRoot10\s+REG_SZ\s+(.+)$/im)?.[1].trim();
  if (!kits) return env;
  const bin = path.join(kits, 'bin');
  try {
    const versions = fs.readdirSync(bin)
      .filter(name => /^\d+(\.\d+){3}$/.test(name))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const version of versions) {
      const compiler = path.join(bin, version, 'x64', 'fxc.exe');
      if (fs.statSync(compiler, { throwIfNoEntry: false })?.isFile()) {
        return { ...env, GPUI_FXC_PATH: compiler };
      }
    }
  } catch {
    // A stale SDK registration should not disable GPUI's own default lookup.
  }
  return env;
}

function cargo(plugin, command, release) {
  const { app, project, bin, binary, integrity, manifest } = plugin;
  const target = path.resolve(root, process.env.CARGO_TARGET_DIR || path.join(project, 'target'));
  const operation = command === 'dev' ? 'run' : command === 'test' ? 'test' : 'build';
  const args = [operation, '--manifest-path', path.join(project, 'Cargo.toml'), '--target-dir', target, '--locked'];
  if (release) args.push('--release');
  if (command === 'dev') args.push('--', '--preview');
  execFileSync('cargo', args, { cwd: root, stdio: 'inherit', env: cargoEnv(plugin.backend) });
  if (operation !== 'build') return;

  const profile = release ? 'release' : 'debug';
  const name = 'guyantools-' + app + (process.platform === 'win32' ? '.exe' : '');
  const source = path.join(target, profile, name);
  fs.mkdirSync(bin, { recursive: true });
  fs.copyFileSync(source, binary);
  const hashes = { manifest: sha256(manifest), binary: sha256(binary) };
  fs.writeFileSync(integrity, JSON.stringify(hashes) + '\n');
  console.log('Synced ' + profile + ' ' + path.relative(root, binary));
}

// Only copy approved resources. A local scaffold or an obsolete binary must not enter a release.
function stage(plugins) {
  const out = path.join(native, 'target/package/native-plugins');
  for (const dir of [path.join(native, 'target'), path.dirname(out), out]) checkPath(dir);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(catalogFile, path.join(out, 'catalog.json'));
  for (const { id, resource, bin, binary, integrity } of plugins) {
    fs.cpSync(resource, path.join(out, id), {
      recursive: true,
      filter(file) {
        checkPath(file);
        return !file.startsWith(bin + path.sep) || file === binary || file === integrity;
      },
    });
  }
}

function main(args) {
  const [command, app, flag, backend] = args;
  for (const dir of [native, apps, path.join(root, 'desktop'), path.dirname(resources), resources, catalogFile]) checkPath(dir);
  if (command === 'create' && args.length === 4 && flag === '--backend') return create(app, backend);
  if (command === 'build-all' && (args.length === 1 || (args.length === 2 && app === '--release'))) {
    const release = app === '--release';
    const plugins = catalog().map(entry => inspect(entry.app, entry));
    for (const plugin of plugins) cargo(plugin, command, release);
    if (release) stage(plugins);
    return;
  }
  if (['dev', 'test', 'build', 'package'].includes(command) && args.length === 2) {
    const plugin = inspect(app, catalog().find(entry => entry.app === app));
    return cargo(plugin, command, command === 'package');
  }
  throw new Error(usage);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = error.status || 1;
  }
}

module.exports = { catalog, main };
