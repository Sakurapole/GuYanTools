import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import catalog from '../../../resources/native-plugins/catalog.json';
import type { InstalledPluginRecord, PluginManifest } from '@/contracts/plugin_host';
import type { PluginManifestResolver } from './manifest_resolver';

// Vite bundles this allowlist with the host. Never discover executables from user directories.
export const BUILTIN_NATIVE_PLUGIN_IDS = catalog.plugins.map(({ id }) => id);
if (
  catalog.version !== 1 ||
  new Set(BUILTIN_NATIVE_PLUGIN_IDS).size !== catalog.plugins.length ||
  catalog.plugins.some(({ id, app }) => !/^[a-z0-9-]+$/.test(app) || id !== 'guyantools.' + app)
) {
  throw new Error('BUILTIN_NATIVE_CATALOG_INVALID');
}

export function isAllowedBuiltinNativeManifest(manifest: PluginManifest): boolean {
  const entry = catalog.plugins.find(({ id }) => id === manifest.id);
  return (
    !!entry &&
    manifest.trustLevel === 'trusted' &&
    manifest.runtime === entry.runtime &&
    manifest.nativeUi?.backend === entry.backend &&
    manifest.nativeUi.entry.win32 === 'bin/' + entry.app + '.exe'
  );
}

async function digest(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export class BuiltinNativePlugins {
  private readonly approved = new Map<
    string,
    { manifest: PluginManifest; binary: string; digest: string }
  >();

  constructor(
    private readonly root: string,
    private readonly packaged: boolean,
    private readonly resolver: PluginManifestResolver
  ) {}

  private async inspect(id: string) {
    const entry = catalog.plugins.find((plugin) => plugin.id === id);
    if (!entry) throw new Error('BUILTIN_NATIVE_PLUGIN_INVALID: ' + id);
    const pluginRoot = path.join(this.root, id);
    const manifestFile = path.join(pluginRoot, 'guyantools.plugin.json');
    const binary = path.join(pluginRoot, 'bin', entry.app + '.exe');
    const integrity = path.join(pluginRoot, 'bin', 'integrity.json');
    const canonicalRoot = await fs.realpath(this.root);
    for (const file of [manifestFile, binary, ...(this.packaged ? [integrity] : [])]) {
      if (
        (await fs.realpath(file)) !== path.join(canonicalRoot, path.relative(this.root, file)) ||
        !(await fs.lstat(file)).isFile()
      )
        throw new Error('BUILTIN_NATIVE_PATH_INVALID: ' + id);
    }
    const resolved = await this.resolver.resolveFromDirectory(pluginRoot, {
      allowTrustedNative: true,
    });
    if (
      id !== resolved.manifest.id ||
      !isAllowedBuiltinNativeManifest(resolved.manifest) ||
      resolved.resolvedEntryPaths.native?.win32 !== binary
    ) {
      throw new Error('BUILTIN_NATIVE_PLUGIN_INVALID: ' + id);
    }
    const binaryDigest = await digest(binary);
    if (this.packaged) {
      const expected = JSON.parse(await fs.readFile(integrity, 'utf8'));
      if (expected?.manifest !== (await digest(manifestFile)) || expected?.binary !== binaryDigest)
        throw new Error('BUILTIN_NATIVE_INTEGRITY_INVALID: ' + id);
    }
    return { ...resolved, pluginRoot, binary, digest: binaryDigest };
  }

  async register(id: string) {
    this.approved.delete(id);
    try {
      const info = await this.inspect(id);
      this.approved.set(id, { ...info, manifest: structuredClone(info.manifest) });
      return info;
    } catch (error) {
      if (!this.packaged && (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  assertTrusted(record: InstalledPluginRecord) {
    const id = record.manifest.id;
    const approved = this.approved.get(id);
    if (
      !approved ||
      record.installSource.type !== 'builtin' ||
      record.localPath ||
      record.installSource.value !== path.join(this.root, id) ||
      record.resolvedEntryPaths.native?.win32 !== approved.binary ||
      !isDeepStrictEqual(record.manifest, approved.manifest) ||
      !record.approvedPermissions.includes('ui.native-window')
    ) {
      throw new Error('NATIVE_RUNTIME_PERMISSION_DENIED: ' + id);
    }
    return approved;
  }

  async verifyLaunch(record: InstalledPluginRecord) {
    const approved = this.assertTrusted(record);
    const current = await this.inspect(record.manifest.id);
    if (
      current.digest !== approved.digest ||
      !isDeepStrictEqual(current.manifest, approved.manifest)
    )
      throw new Error('BUILTIN_NATIVE_CHANGED: ' + record.manifest.id);
    return current;
  }
}
