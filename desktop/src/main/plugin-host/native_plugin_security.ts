import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { isNativeEntryPath } from '@guyantools/plugin-sdk';
import {
  BUILTIN_NATIVE_FEATURES,
  isBuiltinNativeId,
  type BuiltinNativeId,
} from '@/contracts/builtin_native';
import type { InstalledPluginRecord, PluginDevSession } from '@/contracts/plugin_host';
import { PLUGIN_INSTALL_DIR } from '../constants/paths';

export { BUILTIN_DESKTOP_WIDGETS_PLUGIN_ID } from '@/contracts/desktop_widgets';

export function builtinNativeRoot(id: BuiltinNativeId) {
  const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources');
  return path.join(base, BUILTIN_NATIVE_FEATURES[id].directory);
}

export interface NativePluginExecutable {
  rootPath: string;
  binaryPath: string;
  platform: string;
}

function installRoot(record: InstalledPluginRecord): string {
  const { type, value } = record.installSource;
  if (type === 'local') {
    const source = value ?? record.localPath;
    if (source && path.isAbsolute(source))
      return ['guyantools.plugin.json', 'plugin.json'].includes(path.basename(source))
        ? path.dirname(source)
        : source;
  }
  if (type === 'zip' && record.localPath && path.isAbsolute(record.localPath))
    return record.localPath;
  if (type === 'npm' && record.packageName) {
    const base = path.join(PLUGIN_INSTALL_DIR, 'node_modules');
    const root = path.resolve(base, record.packageName);
    if (root.startsWith(base + path.sep)) return root;
  }
  const id = record.manifest.id;
  if (type === 'builtin' && process.platform === 'win32' && isBuiltinNativeId(id)) {
    const root = builtinNativeRoot(id);
    if (
      value &&
      path.isAbsolute(value) &&
      !path.relative(root, value) &&
      record.manifest.nativeUi?.entry.win32 ===
        'bin/' + BUILTIN_NATIVE_FEATURES[id].directory + '.exe'
    )
      return root;
  }
  if (type === 'git' || type === 'marketplace')
    return path.join(PLUGIN_INSTALL_DIR, 'current', record.manifest.id);
  throw new Error('NATIVE_RUNTIME_SOURCE_INVALID');
}

export async function resolveNativePluginExecutable(
  record: InstalledPluginRecord,
  session?: PluginDevSession | null
): Promise<NativePluginExecutable> {
  if (
    record.manifest.runtime !== 'native-ui' ||
    record.manifest.trustLevel !== 'trusted' ||
    !record.manifest.nativeUi ||
    !record.manifest.permissions.includes('ui.native-window') ||
    !record.approvedPermissions.includes('ui.native-window')
  ) {
    throw new Error('NATIVE_RUNTIME_PERMISSION_DENIED');
  }
  const platform = process.platform;
  const declared = record.manifest.nativeUi.entry[platform];
  const rootPath = path.resolve(installRoot(record));
  const installed = record.resolvedEntryPaths.native?.[platform];
  if (!isNativeEntryPath(declared) || !installed || !path.isAbsolute(installed))
    throw new Error('NATIVE_RUNTIME_ENTRY_UNAVAILABLE');
  if (path.relative(path.resolve(rootPath, declared), installed))
    throw new Error('NATIVE_RUNTIME_PATH_INVALID');
  let resolvedBinary = path.resolve(installed);
  if (session?.nativeEntry) {
    if (
      record.installSource.type !== 'local' ||
      record.manifest.id !== session.pluginId ||
      !isNativeEntryPath(session.nativeEntry) ||
      path.relative(rootPath, path.resolve(session.rootPath))
    )
      throw new Error('NATIVE_DEV_SOURCE_MISMATCH');
    resolvedBinary = path.resolve(rootPath, session.nativeEntry);
  }
  const relative = path.relative(rootPath, resolvedBinary);
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith('..' + path.sep) ||
    path.isAbsolute(relative)
  )
    throw new Error('NATIVE_RUNTIME_PATH_INVALID');
  const [rootReal, binaryReal] = await Promise.all([
    fs.realpath(rootPath),
    fs.realpath(resolvedBinary),
  ]);
  if (
    record.installSource.type === 'builtin' &&
    (path.relative(rootReal, rootPath) || path.relative(binaryReal, resolvedBinary))
  )
    throw new Error('NATIVE_RUNTIME_PATH_INVALID');
  const realRelative = path.relative(rootReal, binaryReal);
  if (
    !realRelative ||
    realRelative === '..' ||
    realRelative.startsWith('..' + path.sep) ||
    path.isAbsolute(realRelative)
  )
    throw new Error('NATIVE_RUNTIME_PATH_INVALID');
  const stats = await fs.lstat(resolvedBinary);
  if (!stats.isFile()) throw new Error('NATIVE_RUNTIME_ENTRY_INVALID');
  return { rootPath: rootReal, binaryPath: binaryReal, platform };
}
