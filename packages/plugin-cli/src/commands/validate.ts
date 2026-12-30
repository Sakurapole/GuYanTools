import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { validateNativeCoreDeclaration } from '@guyantools/plugin-sdk';
import { validatePooledPackage, validateProductionManifest } from '@guyantools/plugin-vite';
import { isNativeManifest, validateNativePlugin } from './native.js';

export async function validatePlugin(
  rootPath = process.cwd(),
  options: { checkEntryFiles?: boolean } = {}
) {
  const root = path.resolve(rootPath);
  const manifestPath = path.join(root, 'guyantools.plugin.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) as Record<string, any>;
  if (isNativeManifest(manifest)) return validateNativePlugin(root, options, manifest);
  validateProductionManifest(manifest);
  const entries: [string, unknown, string?][] = Object.entries(manifest.entry).map(
    ([kind, entry]) => [manifest.id + '.entry.' + kind, entry]
  );
  if (manifest.nativeCore !== undefined) {
    const nativeCore: unknown = manifest.nativeCore;
    validateNativeCoreDeclaration(nativeCore);
    for (const [platform, artifact] of Object.entries(nativeCore.artifacts)) {
      entries.push(['nativeCore.' + platform, artifact.path, artifact.sha256]);
    }
  }
  for (const [kind, entry, digest] of entries) {
    if (typeof entry !== 'string' || path.isAbsolute(entry))
      throw new Error('PLUGIN_ENTRY_INVALID');
    const resolved = path.resolve(root, entry);
    const relative = path.relative(root, resolved);
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    )
      throw new Error(`PLUGIN_ENTRY_INVALID: ${kind} escapes the plugin root`);
    if (options.checkEntryFiles === false) continue;
    let current = root;
    for (const segment of relative.split(path.sep)) {
      current = path.join(current, segment);
      let stats;
      try {
        stats = await fs.lstat(current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          throw new Error(`PLUGIN_ENTRY_MISSING: ${kind} ${entry}`);
        throw error;
      }
      if (stats.isSymbolicLink()) throw new Error(`PLUGIN_ENTRY_SYMLINK: ${kind} ${entry}`);
    }
    if (!(await fs.stat(resolved)).isFile())
      throw new Error(`PLUGIN_ENTRY_INVALID: ${kind} must be a file`);
    if (
      digest &&
      createHash('sha256')
        .update(await fs.readFile(resolved))
        .digest('hex') !== digest.toLowerCase()
    )
      throw new Error('PLUGIN_NATIVE_CORE_HASH_MISMATCH: ' + kind);
  }
  if (options.checkEntryFiles !== false)
    await validatePooledPackage(root, manifest.contributes?.widgets, manifest.contributes?.desktopWidgets);
  return manifest;
}
