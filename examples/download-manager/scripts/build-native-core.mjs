import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const rustTarget = 'x86_64-pc-windows-msvc';
const platform = 'win32-x64-msvc';
const pluginRoot = path.resolve(import.meta.dirname, '..');
const nativeRoot = path.join(pluginRoot, 'native');
const targetDir = path.join(nativeRoot, 'target');

execFileSync(
  'cargo',
  [
    'build',
    '--manifest-path',
    path.join(nativeRoot, 'Cargo.toml'),
    '--release',
    '--target',
    rustTarget,
    '--target-dir',
    targetDir,
    '--bin',
    'download-runner',
  ],
  { cwd: pluginRoot, stdio: 'inherit', windowsHide: true }
);

async function writeAtomically(file, contents) {
  const staged = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(staged, contents, { flag: 'wx' });
    await fs.rename(staged, file);
  } finally {
    await fs.rm(staged, { force: true });
  }
}

const binary = await fs.readFile(
  path.join(targetDir, rustTarget, 'release', 'download-runner.exe')
);
const sha256 = createHash('sha256').update(binary).digest('hex');
// Windows keeps running executables locked. Publish each revision at a stable path of its own.
const artifactPath = path.posix.join('native', platform, sha256, 'download-runner.exe');
const output = path.join(pluginRoot, artifactPath);
await fs.mkdir(path.dirname(output), { recursive: true });

async function artifactMatches() {
  try {
    return (await fs.readFile(output)).equals(binary);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

if (!(await artifactMatches())) {
  try {
    await writeAtomically(output, binary);
  } catch (error) {
    if (!(await artifactMatches())) throw error;
  }
}

const manifestPath = path.join(pluginRoot, 'guyantools.plugin.json');
const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
const artifact = manifest.nativeCore.artifacts[platform];
if (artifact.path !== artifactPath || artifact.sha256 !== sha256) {
  Object.assign(artifact, { path: artifactPath, sha256 });
  await writeAtomically(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}
console.log(JSON.stringify({ output, sha256 }));
