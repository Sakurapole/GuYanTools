import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { buildPlugin, validatePlugin } from '../../../packages/plugin-cli/dist/index.js';
import { packPreparedPlugin } from '../../../packages/plugin-cli/dist/commands/pack.js';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'build');
const sourcePin = process.env.GT_LINK_CANDIDATE ?? root;
const workspace = path.resolve(root, '../..');
const pointer = path.join(process.env.GT_LINK_CANDIDATE ?? out, 'current.json');
const platform = 'win32-x64-msvc';
const target = 'x86_64-pc-windows-msvc';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
const run = (program, args, opts = {}) =>
  execFileSync(program, args, {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    ...opts,
  });
const task = process.argv[2];
if (!['build', 'validate', 'pack'].includes(task)) throw Error('Expected build, validate or pack');
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Requires Windows x64');

async function prepareEngine() {
  const result = run('python', ['-X', 'utf8', 'scripts/engine.py', 'build'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const input = result.trim().split(/\r?\n/).at(-1);
  if (path.dirname(input) !== path.join(root, '.cache', 'engines'))
    throw Error('Invalid engine cache directory');
  const inventory = await read(path.join(input, 'inventory.json'));
  const files = {};
  for (const name of Object.keys(inventory).sort()) {
    const file = path.join(input, name);
    if (!file.startsWith(input + path.sep) || !(await fs.lstat(file)).isFile())
      throw Error('Invalid cached path ' + name);
    const digest = hash(await fs.readFile(file));
    if (digest !== inventory[name]) throw Error('Modified cached component ' + name);
    if (name.startsWith('engine/')) files[name.slice(7)] = digest;
  }
  if (
    !files['LinkDownloader.exe'] ||
    !files['_internal/pan-engine.exe'] ||
    !files['ffmpeg/ffmpeg.exe']
  )
    throw Error('Incomplete engine');
  return { input, digest: hash(JSON.stringify(files)) };
}

async function writeNotices(dir) {
  const vue = path.dirname(createRequire(import.meta.url).resolve('vue/package.json'));
  const sections = [
    await fs.readFile(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8'),
    '## GuYanTools SDK\n\n' + (await fs.readFile(path.join(workspace, 'LICENSE'), 'utf8')),
    '## Vue ' +
      (await read(path.join(vue, 'package.json'))).version +
      '\n\n' +
      (await fs.readFile(path.join(vue, 'LICENSE'), 'utf8')),
  ];
  const metadata = JSON.parse(
    run(
      'cargo',
      [
        'metadata',
        '--manifest-path',
        'native/Cargo.toml',
        '--locked',
        '--offline',
        '--format-version',
        '1',
        '--filter-platform',
        target,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }
    )
  );
  for (const dep of metadata.packages.filter((p) => p.source)) {
    const folder = path.dirname(dep.manifest_path);
    const licenses = (await fs.readdir(folder)).filter((f) =>
      /^license(?:-mit|-unicode)?$/i.test(f)
    );
    if (!licenses.length || !dep.license?.includes('MIT'))
      throw Error('Review license of ' + dep.name);
    for (const file of licenses)
      sections.push(
        '## ' +
          dep.name +
          ' ' +
          dep.version +
          '\n\n' +
          (await fs.readFile(path.join(folder, file), 'utf8'))
      );
  }
  await fs.writeFile(path.join(dir, 'THIRD_PARTY_NOTICES.md'), sections.join('\n\n'));
}

async function assemble() {
  const manifest = await read(path.join(root, 'guyantools.plugin.template.json'));
  const pin = await read(path.join(sourcePin, 'upstream.lock.json'));
  const { input, digest } = await prepareEngine();
  const native = path.join(root, 'native');
  const targetDir = path.resolve(process.env.CARGO_TARGET_DIR || path.join(native, 'target'));
  const flags =
    process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ??
    process.env.RUSTFLAGS?.trim().split(/\s+/).filter(Boolean) ??
    [];
  flags.push(
    '--remap-path-prefix=' + path.resolve(root, '../..') + '=/src',
    '--remap-path-prefix=' + os.homedir() + '=/home/builder',
    '-Clink-arg=/PDBALTPATH:%_PDB%'
  );
  run(
    'cargo',
    [
      'build',
      '--release',
      '--locked',
      '--manifest-path',
      path.join(native, 'Cargo.toml'),
      '--target',
      target,
      '--target-dir',
      targetDir,
    ],
    {
      env: {
        ...process.env,
        LINK_ENGINE_DIGEST: digest,
        CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f'),
      },
    }
  );
  const binary = await fs.readFile(path.join(targetDir, target, 'release', manifest.name + '.exe'));
  const entry = 'native/link-core.exe';
  manifest.nativeCore.artifacts = { [platform]: { path: entry, sha256: hash(binary) } };
  await fs.mkdir(out, { recursive: true });
  // A previous directory may be installed or still running. Never replace it in place.
  const dir = path.join(
    await fs.mkdtemp(path.join(out, pin.commit.slice(0, 8) + '-')),
    'link-downloader'
  );
  const assets = path.join(dir, 'public', 'assets');
  await fs.mkdir(assets, { recursive: true });
  await fs.mkdir(path.join(dir, 'native'));
  await fs.writeFile(path.join(dir, entry), binary);
  const copy = (from, to) =>
    fs.cp(from, to, {
      recursive: true,
      filter: async (file) => {
        if ((await fs.lstat(file)).isSymbolicLink()) throw Error('Unexpected symlink ' + file);
        return true;
      },
    });
  await copy(path.join(root, 'src'), path.join(dir, 'src'));
  await copy(path.join(input, 'engine'), path.join(assets, 'engine'));
  await copy(path.join(input, 'upstream.zip'), path.join(assets, 'upstream.zip'));
  await copy(path.join(input, 'LICENSE'), path.join(dir, 'LICENSE'));
  await copy(path.join(root, 'README.md'), path.join(dir, 'README.md'));
  await writeNotices(dir);
  // Distribute the adapter and exact upstream sources alongside the runtime.
  const sources = [
    'README.md',
    'THIRD_PARTY_NOTICES.md',
    'src',
    'native/src',
    'native/Cargo.toml',
    'native/Cargo.lock',
    'package.json',
    'tsconfig.json',
    'guyantools.plugin.template.json',
  ];
  for (const folder of ['scripts', 'bridge', 'tests'])
    for (const file of await fs.readdir(path.join(root, folder)))
      if (/^[\w.-]+\.(py|mjs)$/.test(file)) sources.push(folder + '/' + file);
  run(path.join(process.env.SystemRoot, 'System32/tar.exe'), [
    '--format',
    'zip',
    '-cf',
    path.join(assets, 'adapter.zip'),
    ...sources,
    '-C',
    sourcePin,
    'upstream.lock.json',
  ]);
  run(path.join(process.env.SystemRoot, 'System32/tar.exe'), [
    '--format',
    'zip',
    '-cf',
    path.join(assets, 'sdk.zip'),
    '-C',
    workspace,
    'LICENSE',
    'native_apps/Cargo.toml',
    'native_apps/crates/runtime-protocol/Cargo.toml',
    'native_apps/crates/runtime-protocol/src',
    'native_apps/crates/runtime-sdk/Cargo.toml',
    'native_apps/crates/runtime-sdk/src/lib.rs',
    'native_apps/crates/runtime-sdk/src/tests.rs',
    ...[
      'generated/remote_components',
      'remote_component_schema',
      'remote_components',
      'remote_motion',
      'remote_ui',
      'remote_vue',
      'remote_vue_renderer',
    ].map((file) => 'packages/plugin-sdk/src/' + file + '.ts'),
  ]);
  await fs.writeFile(
    path.join(dir, 'guyantools.plugin.json'),
    JSON.stringify(manifest, null, 2) + '\n'
  );
  await buildPlugin(dir);
  const bundle = await read(path.join(dir, 'dist/worker.bundle.json'));
  if (
    !bundle.assets['dist/assets/engine/LinkDownloader.exe'] ||
    !bundle.assets['dist/assets/upstream.zip']
  )
    throw Error('The pooled bundle is missing the native distribution');
  await validatePlugin(dir);
  // Only the just-created staging copy. Vite already copied and indexed these files in dist.
  if (path.dirname(path.dirname(dir)) !== out) throw Error('Unexpected build path');
  await fs.rm(path.join(dir, 'public'), { recursive: true, maxRetries: 6 });
  return dir;
}

if (task === 'validate') {
  const { directory } = await read(pointer);
  await validatePlugin(path.join(out, directory));
  console.log('Verified', directory);
} else {
  const dir = await assemble();
  const packed = task === 'pack' ? await packPreparedPlugin(dir) : undefined;
  const result = { directory: path.relative(out, dir), sha256: packed?.sha256 };
  await fs.writeFile(pointer, JSON.stringify(result, null, 2) + '\n');
  console.log('Plugin:', dir);
  if (packed) console.log('ZIP:', packed.archive, packed.sha256);
}
