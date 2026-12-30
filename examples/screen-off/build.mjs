import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const command = process.argv[2] ?? 'build';
if (command !== 'build' && command !== 'pack') throw new Error('Expected build or pack');

const rustTarget = {
  x64: 'x86_64-pc-windows-msvc',
  arm64: 'aarch64-pc-windows-msvc',
}[process.arch];
if (process.platform !== 'win32' || !rustTarget) {
  throw new Error('Build this plugin on Windows x64 or arm64 with the matching Rust MSVC target.');
}

const projectRoot = import.meta.dirname;
const platform = `win32-${process.arch}`;
const packageRoot = path.join(projectRoot, 'build', platform, 'screen-off');
const nativeRoot = path.join(projectRoot, 'native');
const targetDir = path.join(nativeRoot, 'target');
const executable = 'bin/screen-off.exe';
const cli = path.resolve(projectRoot, '../../packages/plugin-cli/dist/index.js');

execFileSync(
  'cargo',
  [
    'build',
    '--locked',
    '--release',
    '--manifest-path',
    path.join(nativeRoot, 'Cargo.toml'),
    '--target',
    rustTarget,
    '--target-dir',
    targetDir,
  ],
  { cwd: projectRoot, stdio: 'inherit', windowsHide: true }
);

const binary = await readFile(path.join(targetDir, rustTarget, 'release', 'screen-off.exe'));
const manifest = JSON.parse(
  await readFile(path.join(projectRoot, 'guyantools.plugin.template.json'), 'utf8')
);
manifest.bundledProcesses = {
  'screen-off': {
    platforms: { [platform]: executable },
    sha256: { [platform]: createHash('sha256').update(binary).digest('hex') },
  },
};

await mkdir(path.join(packageRoot, 'src'), { recursive: true });
await mkdir(path.join(packageRoot, 'bin'), { recursive: true });
await writeFile(path.join(packageRoot, executable), binary);
await copyFile(path.join(projectRoot, 'src/worker.ts'), path.join(packageRoot, 'src/worker.ts'));
await copyFile(path.join(projectRoot, 'README.md'), path.join(packageRoot, 'README.md'));
await writeFile(
  path.join(packageRoot, 'guyantools.plugin.json'),
  `${JSON.stringify(manifest, null, 2)}\n`
);

execFileSync(process.execPath, [cli, command], {
  cwd: packageRoot,
  stdio: 'inherit',
  windowsHide: true,
});
