import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  buildPlugin,
  buildNativePlugin,
  validatePlugin,
} from '../../packages/plugin-cli/dist/index.js';
import { packPreparedPlugin } from '../../packages/plugin-cli/dist/commands/pack.js';
import { builtinIds, manifestName, selectProjects } from './projects.mjs';
import { inspectPackage, hashContents, readJson, sha256 } from './package.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: { only: { type: 'string', multiple: true }, output: { type: 'string' } },
});
const selected = selectProjects(values.only);
const output = path.resolve(values.output ?? path.join(root, 'output/marketplace/' + Date.now()));
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.mkdir(output);
await fs.mkdir(path.join(root, '.cache'), { recursive: true });
const work = await fs.mkdtemp(path.join(root, '.cache/marketplace-build-'));
const platform = process.platform + '-' + process.arch;
const cargoTarget = path.resolve(
  process.env.CARGO_TARGET_DIR || path.join(root, '.cache/marketplace-rust')
);
await fs.mkdir(cargoTarget, { recursive: true });
process.env.CARGO_PROFILE_RELEASE_STRIP ??= 'symbols';
process.env.CARGO_BUILD_JOBS ??= '6';
// Panic locations in optimized Rust binaries also contain absolute build paths.
const remaps = [
  [os.homedir(), '/home/builder'],
  [root, '/src'],
  [cargoTarget, '/target'],
];
const rustFlags =
  process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ??
  process.env.RUSTFLAGS?.trim().split(/\s+/).filter(Boolean) ??
  [];
for (const [from, to] of remaps) rustFlags.push('--remap-path-prefix=' + from + '=' + to);
if (process.platform === 'win32') rustFlags.push('-Clink-arg=/PDBALTPATH:%_PDB%');
process.env.CARGO_ENCODED_RUSTFLAGS = rustFlags.join('\x1f');
const artifacts = [];
const links = [];
const run = (program, args, cwd) =>
  execFileSync(program, args, {
    cwd,
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, CARGO_TARGET_DIR: cargoTarget },
  });
const link = async (from, to) => {
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.symlink(from, to, 'junction');
  links.push(to);
};
const copy = async (from, to, name) => {
  await fs.cp(path.join(from, name), path.join(to, name), {
    recursive: true,
    filter: async (file) => {
      if ((await fs.lstat(file)).isSymbolicLink())
        throw new Error('Unexpected source link: ' + file);
      return true;
    },
  });
};

async function buildNative(project, source, dir) {
  const options = { release: true, outputRoot: dir, targetDir: cargoTarget };
  if (process.platform !== 'win32' || project.windowsArch !== 'arm64')
    return buildNativePlugin(source, options);

  // Only this Cargo invocation targets ARM64. Other projects in the same
  // marketplace batch must retain their own toolchain and compiler flags.
  const previous = process.env.CARGO_BUILD_TARGET;
  const flags = process.env.CARGO_ENCODED_RUSTFLAGS;
  try {
    process.env.CARGO_BUILD_TARGET = 'aarch64-pc-windows-msvc';
    // Installed plugins live outside the directory containing the host's CRT.
    process.env.CARGO_ENCODED_RUSTFLAGS = flags + '\x1f-Ctarget-feature=+crt-static';
    return await buildNativePlugin(source, options);
  } finally {
    if (previous === undefined) delete process.env.CARGO_BUILD_TARGET;
    else process.env.CARGO_BUILD_TARGET = previous;
    process.env.CARGO_ENCODED_RUSTFLAGS = flags;
  }
}

async function prepare(project) {
  const { name, directory, native } = project;
  const source = path.join(root, directory);
  const dir = path.join(work, directory);
  await fs.mkdir(dir, { recursive: true });
  if (native) {
    await copy(source, dir, manifestName);
    await buildNative(project, source, dir);
    return [dir];
  }
  await copy(source, dir, 'src');
  for (const file of [
    'widgets',
    'public',
    'THIRD_PARTY_NOTICES.md',
    'build.mjs',
    manifestName,
    'guyantools.plugin.template.json',
  ]) {
    if (await fs.stat(path.join(source, file)).catch(() => null)) await copy(source, dir, file);
  }
  if (name === 'autohotkey') {
    await copy(source, dir, 'scripts/clock.ahk');
    await copy(source, dir, 'README.md');
  }
  if (name === 'link-downloader') {
    if (platform !== 'win32-x64') throw new Error('Link downloader requires Windows x64');
    for (const file of [
      'native/src',
      'native/Cargo.toml',
      'native/Cargo.lock',
      'README.md',
      'scripts',
      'bridge',
      'tests',
      'package.json',
      'tsconfig.json',
      'upstream.lock.json',
    ])
      await copy(source, dir, file);
    // Reuse the pinned engine inventory. Build and pack a fresh adapter in staging.
    await link(path.join(source, '.cache'), path.join(dir, '.cache'));
    run(process.execPath, ['scripts/build.mjs', 'build'], dir);
    const { directory } = await readJson(path.join(dir, 'build/current.json'));
    const built = path.resolve(dir, 'build', directory);
    if (
      path.dirname(path.dirname(built)) !== path.join(dir, 'build') ||
      path.basename(built) !== name
    )
      throw new Error('Unexpected link downloader staging directory');
    return [built];
  }
  if (name === 'bluetooth-audio-receiver') {
    for (const file of ['native/src', 'native/Cargo.toml', 'native/Cargo.lock'])
      await copy(source, dir, file);
    run(process.execPath, ['build.mjs', 'build', 'both'], dir);
    const built = path.join(dir, 'build', 'win32-both', name);
    await copy(source, built, 'README.md');
    return [built];
  }
  if (name === 'pixi-splash') {
    run(process.execPath, ['build.mjs'], dir);
    const built = (await fs.readdir(path.join(dir, 'dist'), { withFileTypes: true }))
      .filter((item) => item.isDirectory())
      .map((item) => path.join(dir, 'dist', item.name))
      .sort();
    if (built.length !== 6) throw new Error('Expected six Pixi splash plugins');
    for (const folder of built)
      await fs.rename(
        path.join(folder, 'PIXIJSLicense.txt'),
        path.join(folder, 'THIRD_PARTY_NOTICES.md')
      );
    return built;
  }
  if (name === 'linea-splash') {
    const original = path.resolve(process.env.LINEA_ROOT || 'E:/MakePicAndEffects');
    const publicProject = path.join(work, 'linea');
    await link(path.join(original, 'src'), path.join(publicProject, 'src'));
    await copy(original, publicProject, 'public/mark.svg');
    run(
      'python',
      [path.join(import.meta.dirname, 'linea_media.py'), path.join(publicProject, 'public/media')],
      dir
    );
    run(process.execPath, ['build.mjs', publicProject], dir);
    const built = path.join(dir, 'dist/v2/plugin');
    await fs.writeFile(
      path.join(built, 'THIRD_PARTY_NOTICES.md'),
      '映线市场版的雨景与湖景示例由 GuYanTools 程序化绘制，没有使用本地壁纸或音频。\n'
    );
    return [built];
  }
  if (name === 'screen-off' || name === 'download-manager') {
    if (platform !== 'win32-x64') throw new Error(name + ' requires Windows x64 for this release');
    for (const file of ['native/src', 'native/Cargo.toml', 'native/Cargo.lock'])
      await copy(source, dir, file);
    await fs.mkdir(path.join(dir, 'native/target'), { recursive: true });
    if (name === 'screen-off') {
      await copy(source, dir, 'README.md');
      run(process.execPath, ['build.mjs', 'build'], dir);
      return [path.join(dir, 'build', platform, name)];
    }
    await copy(source, dir, 'scripts/build-native-core.mjs');
    run(process.execPath, ['scripts/build-native-core.mjs'], dir);
  }
  if (name.startsWith('music-source-')) {
    await copy(source, dir, 'scripts/prepare-service.mjs');
    await copy(source, dir, 'api/server.mjs');
    if (name === 'music-source-netease')
      for (const file of ['playback-log', 'comments', 'history'])
        await copy(source, dir, 'api/' + file + '.mjs');
    await link(path.join(source, 'api/node_modules'), path.join(dir, 'api/node_modules'));
    await fs.mkdir(path.join(dir, 'bin'));
    run(process.execPath, ['scripts/prepare-service.mjs'], dir);
    const library =
      name === 'music-source-netease'
        ? '@mf-creations/neteasecloudmusicapi'
        : '@yakult-green-tea/qq-music-api';
    const license = await fs.readFile(
      path.join(source, 'api/node_modules', library, 'LICENSE'),
      'utf8'
    );
    await fs.writeFile(path.join(dir, 'THIRD_PARTY_NOTICES.md'), library + '\n\n' + license);
  }
  await buildPlugin(dir);
  return [dir];
}

async function buildSelected() {
  for (const name of [
    'packages',
    'node_modules',
    'desktop/src',
    'native_apps/crates',
    'native_apps/prototypes',
  ])
    await link(path.join(root, name), path.join(work, name));
  await copy(root, work, 'native_apps/Cargo.toml');
  await copy(root, work, 'LICENSE');
  for (const project of selected) {
    console.log('Building', project.name);
    for (const dir of await prepare(project)) {
      const plugin = await validatePlugin(dir);
      const { id, version } = plugin;
      if (builtinIds.has(id) || artifacts.some((item) => item.id === id))
        throw new Error('Duplicate or built-in plugin: ' + id);
      if (!/^[a-z0-9][a-z0-9.-]+$/.test(id) || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version))
        throw new Error('Invalid release identity: ' + id);
      // The link downloader ships its own GPL license and corresponding sources.
      if (project.name !== 'link-downloader') await copy(root, dir, 'LICENSE');
      const targetPlatform =
        process.platform === 'win32' && project.windowsArch
          ? 'win32-' + project.windowsArch
          : platform;
      const platforms =
        project.name === 'bluetooth-audio-receiver' || project.name === 'autohotkey'
          ? ['win32-x64', 'win32-arm64']
          : project.native || plugin.nativeCore || project.name === 'screen-off'
            ? [targetPlatform]
            : undefined;
      let contentSha256;
      const packed = await packPreparedPlugin(dir, async (staged) => {
        const files = await inspectPackage(staged, platforms);
        contentSha256 = await hashContents(staged, files);
      });
      const archive = id + '-' + version + '.zip';
      const target = path.join(output, archive);
      await fs.copyFile(packed.archive, target, fs.constants.COPYFILE_EXCL);
      if (sha256(await fs.readFile(target)) !== packed.sha256)
        throw new Error('Archive copy failed');
      const entry = {
        id,
        version,
        archive,
        contentSha256,
        packageSha256: packed.sha256,
        manifestSha256: packed.manifestSha256,
        ...(platforms ? { platforms } : {}),
      };
      const meta = await readJson(path.join(dir, 'catalog-entry.json'));
      if (meta.id !== id || meta.version !== version) throw new Error('Packed manifest changed');
      artifacts.push(entry);
      console.log('Ready', id, version, packed.sha256);
    }
  }
  await fs.writeFile(
    path.join(output, 'release.json'),
    JSON.stringify({ artifacts }, null, 2) + '\n',
    { flag: 'wx' }
  );
  console.log('Prepared', artifacts.length, 'plugins in', output);
}

async function disposeStaging() {
  // Only remove this run's mkdtemp tree, after unlinking workspace junctions.
  const location = await fs.realpath(work);
  const cache = await fs.realpath(path.join(root, '.cache'));
  if (
    path.dirname(location) !== cache ||
    !/^marketplace-build-[a-z0-9]{6}$/i.test(path.basename(location))
  )
    throw new Error('Unexpected staging directory');
  for (const item of links.reverse()) await fs.unlink(item);
  await fs.rm(location, { recursive: true, force: true, maxRetries: 3 });
}

try {
  await buildSelected();
} finally {
  await disposeStaging();
}
