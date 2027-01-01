import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const [command = 'build', arch = process.arch] = process.argv.slice(2);
if (!['build', 'pack', 'validate'].includes(command))
  throw new Error('Expected build, pack or validate');
const targets = { x64: 'x86_64-pc-windows-msvc', arm64: 'aarch64-pc-windows-msvc' };
if (process.platform !== 'win32' || (arch !== 'both' && !Object.hasOwn(targets, arch))) {
  throw new Error('Build on Windows with a Rust x64 or arm64 MSVC target.');
}

const root = import.meta.dirname;
const name = 'bluetooth-audio-receiver';
const stage = path.join(root, 'build', 'win32-' + arch, name);
const cli = path.resolve(root, '../../packages/plugin-cli/dist/index.js');
const options = { windowsHide: true, stdio: 'inherit' };

async function buildCore(cpu) {
  const target = targets[cpu];
  const targetDir = path.resolve(process.env.CARGO_TARGET_DIR || path.join(root, 'native/target'));
  const flags = process.env.CARGO_ENCODED_RUSTFLAGS?.split('\x1f') ?? [];
  if (arch === 'both') {
    const extra = process.env['CARGO_TARGET_' + target.toUpperCase().replaceAll('-', '_') + '_RUSTFLAGS'];
    flags.push(...(extra?.split(/\s+/).filter(Boolean) ?? []), '-Ctarget-feature=+crt-static');
  }
  execFileSync(
    'cargo',
    [
      'build',
      '--locked',
      '--release',
      '--manifest-path',
      'native/Cargo.toml',
      '--target-dir',
      targetDir,
      '--target',
      target,
    ],
    {
      ...options,
      cwd: root,
      env: arch === 'both' ? { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') } : process.env,
    }
  );

  const file = name + '.exe';
  const binary = await readFile(path.join(targetDir, target, 'release', file));
  const sha256 = createHash('sha256').update(binary).digest('hex');
  // The host already adds an installation UUID. Keep the full path short enough for
  // WinRT device enumeration, which can fail at MAX_PATH even when the EXE launches.
  const artifact = 'bin/bt-' + sha256.slice(0, 12) + '.exe';

  // Keep a running local build usable when Windows locks its executable.
  await mkdir(path.dirname(path.join(stage, artifact)), { recursive: true });
  try {
    await writeFile(path.join(stage, artifact), binary, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST' || !(await readFile(path.join(stage, artifact))).equals(binary))
      throw error;
  }
  return { path: artifact, sha256 };
}

if (command !== 'validate') {
  const manifest = JSON.parse(
    await readFile(path.join(root, 'guyantools.plugin.template.json'), 'utf8')
  );
  manifest.nativeCore.artifacts = {};
  for (const cpu of arch === 'both' ? Object.keys(targets) : [arch])
    manifest.nativeCore.artifacts['win32-' + cpu + '-msvc'] = await buildCore(cpu);
  await cp(path.join(root, 'src'), path.join(stage, 'src'), { recursive: true });
  await writeFile(
    path.join(stage, 'guyantools.plugin.json'),
    JSON.stringify(manifest, null, 2) + '\n'
  );
}
execFileSync(process.execPath, [cli, command], { ...options, cwd: stage });
