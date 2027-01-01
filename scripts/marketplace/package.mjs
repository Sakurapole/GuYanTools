import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validatePlugin } from '../../packages/plugin-cli/dist/commands/validate.js';
import { verifyBundledProcessFiles } from '../../packages/plugin-cli/dist/commands/bundled_processes.js';
import { builtinIds, manifestName } from './projects.mjs';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const readJson = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));

export function checkWindowsEntry(binary, platforms) {
  const offset =
    binary.length >= 64 && binary.readUInt16LE(0) === 0x5a4d ? binary.readUInt32LE(0x3c) : 0;
  if (offset < 64 || offset + 6 > binary.length || binary.readUInt32LE(offset) !== 0x4550)
    throw new Error('Invalid Windows PE entry');
  const machine = binary.readUInt16LE(offset + 4);
  const actual = { 0x8664: 'win32-x64', 0xaa64: 'win32-arm64' }[machine];
  if (!actual || platforms?.length !== 1 || platforms[0] !== actual)
    throw new Error('Windows entry does not match the release platform: ' + machine.toString(16));
}

export async function inspectPackage(root, platforms) {
  const manifest = await validatePlugin(root);
  if (builtinIds.has(manifest.id)) throw new Error('Built-in plugin: ' + manifest.id);
  await verifyBundledProcessFiles(root, manifest, { requireHashes: true });
  const allowed = new Set([manifestName, 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'README.md']);
  for (const entry of Object.values(manifest.nativeUi?.entry ?? {})) allowed.add(entry);
  for (const script of Object.values(manifest.autoHotkey?.scripts ?? {})) allowed.add(script.path);
  for (const tool of Object.values(manifest.bundledProcesses ?? {}))
    for (const entry of Object.values(tool.platforms)) allowed.add(entry);
  for (const artifact of Object.values(manifest.nativeCore?.artifacts ?? {}))
    allowed.add(artifact.path);
  const windowsCores = new Map();
  for (const [target, artifact] of Object.entries(manifest.nativeCore?.artifacts ?? {})) {
    if (!/^win32-(x64|arm64)-msvc$/.test(target)) continue;
    windowsCores.set(artifact.path, target.slice(0, -5));
  }
  if (
    windowsCores.size &&
    (windowsCores.size !== platforms?.length ||
      [...windowsCores.values()].some((platform) => !platforms.includes(platform)))
  )
    throw new Error('Native core targets do not match release platforms');
  if (manifest.entry.worker) {
    const bundle = await readJson(path.join(root, 'dist/worker.bundle.json'));
    for (const file of [
      'dist/worker.js',
      'dist/worker.bundle.json',
      'dist/' + manifestName,
      ...Object.keys(bundle.assets),
    ])
      allowed.add(file);
  }
  const splash = manifest.contributes?.splashAnimations ?? [];
  for (const animation of splash)
    if (
      animation.entry &&
      (!/^splash\/[\w.-]+\.html$/.test(animation.entry) ||
        !(await fs.stat(path.join(root, animation.entry))).isFile())
    )
      throw new Error('Invalid splash entry: ' + animation.entry);
  const files = [];
  for (const name of await fs.readdir(root, { recursive: true })) {
    const file = name.split(path.sep).join('/');
    const stat = await fs.lstat(path.join(root, file));
    if (stat.isDirectory()) continue;
    if (
      !stat.isFile() ||
      (!allowed.has(file) &&
        !(splash.length && /^splash\/[\w.-]+\.(html|css|js|svg|png)$/.test(file)))
    )
      throw new Error('Unexpected package file: ' + file);
    if (file.endsWith('.exe')) {
      const binary = await fs.readFile(path.join(root, file));
      if (file === manifest.nativeUi?.entry.win32) checkWindowsEntry(binary, platforms);
      if (windowsCores.has(file)) checkWindowsEntry(binary, [windowsCores.get(file)]);
      for (const local of [os.homedir(), process.cwd()]) {
        if (binary.includes(local) || binary.includes(Buffer.from(local, 'utf16le')))
          throw new Error('Unmapped build path in ' + file);
      }
    }
    if (/\.(?:ahk|json|html|css|svg|md|[cm]?js)$/i.test(file)) {
      const text = await fs.readFile(path.join(root, file), 'utf8');
      if (
        /(?:[A-Z]:[\\/](?:Users|LaityHCode|MakePicAndEffects)[\\/]|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:ghp_|github_pat_)[a-zA-Z0-9_]{30,})/i.test(
          text
        )
      )
        throw new Error('Local path or private material in package file: ' + file);
    }
    files.push(file);
  }
  return files.sort();
}

export async function inspectArchive(folder, item) {
  const { unpackPluginZip } = await import('../../desktop/src/main/plugin-host/zip_installer.ts');
  if (
    item.archive !== item.id + '-' + item.version + '.zip' ||
    !/^[a-z0-9][a-z0-9._+-]*\.zip$/i.test(item.archive) ||
    !/^[a-f0-9]{64}$/.test(item.packageSha256)
  )
    throw new Error('Invalid archive reference');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'gt-release-'));
  try {
    const { root } = await unpackPluginZip(
      path.join(folder, item.archive),
      temp,
      item.packageSha256
    );
    const manifest = await fs.readFile(path.join(root, manifestName), 'utf8');
    const parsed = JSON.parse(manifest);
    if (
      parsed.id !== item.id ||
      parsed.version !== item.version ||
      sha256(manifest) !== item.manifestSha256
    )
      throw new Error('Release manifest mismatch: ' + item.id);
    const files = await inspectPackage(root, item.platforms);
    if ((await hashContents(root, files)) !== item.contentSha256)
      throw new Error('Release contents mismatch: ' + item.id);
    return { ...item, manifest };
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

export async function hashContents(root, files) {
  const hash = createHash('sha256');
  for (const file of files)
    hash.update(file + '\0' + sha256(await fs.readFile(path.join(root, file))) + '\0');
  return hash.digest('hex');
}
