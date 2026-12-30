import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

function isInside(root: string, target: string) {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
  );
}

function processEntries(manifest: Record<string, any>) {
  return Object.entries(manifest.bundledProcesses ?? {}).flatMap(([id, declaration]) =>
    Object.entries((declaration as { platforms?: Record<string, string> }).platforms ?? {}).map(
      ([platform, relativePath]) => ({
        id,
        platform,
        relativePath,
        expectedHash: (declaration as { sha256?: Record<string, string> }).sha256?.[platform],
      })
    )
  );
}

export async function verifyBundledProcessFiles(
  rootPath: string,
  manifest: Record<string, any>,
  options: { requireHashes?: boolean } = {}
) {
  const root = await fs.realpath(path.resolve(rootPath));
  for (const entry of processEntries(manifest)) {
    if (options.requireHashes && !entry.expectedHash)
      throw new Error('PLUGIN_PROCESS_HASH_REQUIRED: ' + entry.id + ' ' + entry.platform);
    const resolved = path.resolve(root, entry.relativePath);
    const extension = entry.platform === 'node-service' ? '.cjs' : '.exe';
    if (!isInside(root, resolved) || !resolved.toLowerCase().endsWith(extension))
      throw new Error('PLUGIN_PROCESS_PATH_DENIED: ' + entry.id);
    const stat = await fs.lstat(resolved).catch(() => undefined);
    if (!stat || !stat.isFile() || stat.isSymbolicLink())
      throw new Error('PLUGIN_PROCESS_BINARY_MISSING: ' + entry.id + ' ' + entry.platform);
    if (entry.expectedHash) {
      const actual = crypto
        .createHash('sha256')
        .update(await fs.readFile(resolved))
        .digest('hex');
      if (actual.toLowerCase() !== entry.expectedHash.toLowerCase())
        throw new Error('PLUGIN_PROCESS_HASH_MISMATCH: ' + entry.id + ' ' + entry.platform);
    }
  }
}
