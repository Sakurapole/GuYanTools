import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AUTOHOTKEY_SCRIPT_LIMIT,
  type AutoHotkeyDeclaration,
  validateAutoHotkeySource,
  validateNativeCoreDeclaration,
} from '@guyantools/plugin-sdk';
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
  const entries: { kind: string; entry: unknown; digest?: string; isScript?: boolean }[] =
    Object.entries(manifest.entry).map(([kind, entry]) => ({
      kind: manifest.id + '.entry.' + kind,
      entry,
    }));
  const autoHotkey: AutoHotkeyDeclaration | undefined = manifest.autoHotkey;
  for (const [id, script] of Object.entries(autoHotkey?.scripts ?? {}))
    entries.push({
      kind: 'autoHotkey.scripts.' + id,
      entry: script.path,
      digest: script.sha256,
      isScript: true,
    });
  if (manifest.nativeCore !== undefined) {
    const nativeCore: unknown = manifest.nativeCore;
    validateNativeCoreDeclaration(nativeCore);
    for (const [platform, artifact] of Object.entries(nativeCore.artifacts)) {
      entries.push({
        kind: 'nativeCore.' + platform,
        entry: artifact.path,
        digest: artifact.sha256,
      });
    }
  }
  for (const { kind, entry, digest, isScript } of entries) {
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
    if (options.checkEntryFiles === false && !isScript) continue;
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
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) throw new Error(`PLUGIN_ENTRY_INVALID: ${kind} must be a file`);
    if (isScript && (!stat.size || stat.size > AUTOHOTKEY_SCRIPT_LIMIT))
      throw new Error('PLUGIN_AUTOHOTKEY_SIZE_INVALID: ' + kind);
    if (!digest) continue;
    const bytes = await fs.readFile(resolved);
    if (isScript) validateAutoHotkeySource(bytes);
    if (createHash('sha256').update(bytes).digest('hex') !== digest.toLowerCase())
      throw new Error(
        (isScript ? 'PLUGIN_AUTOHOTKEY_HASH_MISMATCH: ' : 'PLUGIN_NATIVE_CORE_HASH_MISMATCH: ') +
          kind
      );
  }
  if (options.checkEntryFiles !== false)
    await validatePooledPackage(
      root,
      manifest.contributes?.widgets,
      manifest.contributes?.desktopWidgets
    );
  return manifest;
}
