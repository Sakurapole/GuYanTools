import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AutoHotkeyDeclaration } from '@guyantools/plugin-sdk';
import { buildPlugin } from './build.js';
import { validatePlugin } from './validate.js';
import { verifyBundledProcessFiles } from './bundled_processes.js';
import { isNativeManifest, validateNativePlugin } from './native.js';
import { buildNativePlugin } from './native_cargo.js';

function signPackagePayload(
  pluginId: string,
  version: string,
  packageSha256: string,
  privateKeyPem: string
) {
  const key = crypto.createPrivateKey({ key: privateKeyPem, format: 'pem', type: 'pkcs8' });
  const payload = `${pluginId}\n${version}\n${packageSha256.toLowerCase()}`;
  return crypto.sign(null, Buffer.from(payload), key).toString('base64');
}

export async function packPlugin(
  rootPath = process.cwd(),
  onStaged?: (staging: string) => Promise<void>
) {
  const root = path.resolve(rootPath);
  const input = await validatePlugin(root, { checkEntryFiles: false });
  const native = isNativeManifest(input);
  if (native) await buildNativePlugin(root, { release: true });
  else {
    await buildPlugin(root);
    if (input.nativeCore) await validatePlugin(root);
  }
  return packPreparedPlugin(root, onStaged);
}

/** Package an already built production tree, including multi-output splash builds. */
export async function packPreparedPlugin(
  rootPath: string,
  onStaged?: (staging: string) => Promise<void>
) {
  const root = path.resolve(rootPath);
  const input = await validatePlugin(root);
  const native = isNativeManifest(input);
  const staging = await fs.mkdtemp(path.join(root, '.guyantools-pack-'));
  const copy = async (name: string) => {
    const source = path.join(root, name);
    await fs.cp(source, path.join(staging, name), {
      recursive: true,
      filter: async (sourcePath) => {
        if ((await fs.lstat(sourcePath)).isSymbolicLink())
          throw new Error(`PLUGIN_PACK_SYMLINK: ${path.relative(root, sourcePath)}`);
        return (
          !path.relative(root, sourcePath).split(path.sep).includes('node_modules') &&
          !sourcePath.endsWith('.map')
        );
      },
    });
  };
  try {
    if (native) {
      const manifest = await validateNativePlugin(root);
      const { $schema: _schema, ...production } = manifest;
      await fs.writeFile(
        path.join(staging, 'guyantools.plugin.json'),
        JSON.stringify(production, null, 2) + '\n'
      );
      for (const entry of new Set(Object.values(manifest.nativeUi.entry))) await copy(entry);
    } else {
      await copy('dist');
      const autoHotkey: AutoHotkeyDeclaration | undefined = input.autoHotkey;
      for (const script of Object.values(autoHotkey?.scripts ?? {})) await copy(script.path);
      if (input.bundledProcesses) {
        const tools = Object.values(input.bundledProcesses) as {
          platforms: Record<string, string>;
        }[];
        await verifyBundledProcessFiles(root, input, { requireHashes: true });
        for (const entry of new Set(tools.flatMap((tool) => Object.values(tool.platforms))))
          await copy(entry);
      }
      if (input.contributes?.splashAnimations?.some((item: { entry?: string }) => item.entry))
        await copy('splash');
      if (input.nativeCore) {
        const artifacts = input.nativeCore.artifacts as Record<string, { path: string }>;
        for (const entry of new Set(Object.values(artifacts).map((artifact) => artifact.path)))
          await copy(entry);
      }
      await fs.writeFile(
        path.join(staging, 'guyantools.plugin.json'),
        JSON.stringify(input, null, 2) + '\n'
      );
    }
    const manifest = await validatePlugin(staging);
    const manifestSha256 = crypto
      .createHash('sha256')
      .update(await fs.readFile(path.join(staging, 'guyantools.plugin.json')))
      .digest('hex');
    if (!native) await verifyBundledProcessFiles(staging, manifest, { requireHashes: true });
    for (const optional of ['README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
      try {
        await fs.access(path.join(root, optional));
      } catch {
        continue;
      }
      await copy(optional);
    }

    const archive = path.join(root, `${path.basename(root)}.zip`);
    // Create a fresh ZIP rather than updating a previous archive with stale entries.
    const temp = path.join(staging, 'package.zip');
    const entries = await fs.readdir(staging);
    const run = promisify(execFile);
    if (process.platform === 'win32' || process.platform === 'darwin') {
      const tar =
        process.platform === 'win32'
          ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
          : '/usr/bin/tar';
      await run(tar, ['--format', 'zip', '-cf', temp, ...entries], { cwd: staging });
    } else {
      await run('zip', ['-qr', temp, ...entries], { cwd: staging });
    }
    await fs.rename(temp, archive);
    const hash = crypto
      .createHash('sha256')
      .update(await fs.readFile(archive))
      .digest('hex');
    const privateKeyPem = process.env.GUYANTOOLS_PLUGIN_SIGNING_KEY;
    const signaturePayload = privateKeyPem
      ? {
          pluginId: manifest.id,
          version: manifest.version,
          packageSha256: hash,
          algorithm: 'ed25519' as const,
          publicKey: crypto
            .createPublicKey(privateKeyPem)
            .export({ type: 'spki', format: 'pem' })
            .toString(),
          signature: signPackagePayload(manifest.id, manifest.version, hash, privateKeyPem),
          signedAt: new Date().toISOString(),
        }
      : undefined;
    // The signature is detached: embedding an archive's hash in that archive is circular.
    if (signaturePayload)
      await fs.writeFile(
        path.join(root, 'signature.json'),
        `${JSON.stringify(signaturePayload, null, 2)}\n`
      );
    else await fs.rm(path.join(root, 'signature.json'), { force: true });
    await fs.writeFile(
      path.join(root, 'catalog-entry.json'),
      `${JSON.stringify(
        {
          id: manifest.id,
          version: manifest.version,
          manifestSha256,
          hostVersionRange: manifest.hostVersionRange,
          ...(native
            ? {
                name: manifest.displayName,
                runtime: manifest.runtime,
                trustLevel: manifest.trustLevel,
                nativeUi: manifest.nativeUi,
                pluginApiVersion: manifest.pluginApiVersion,
              }
            : {}),
          workerRuntime: manifest.workerRuntime,
          executionApiVersion: manifest.executionApiVersion,
          permissions: manifest.permissions ?? [],
          capabilities: manifest.capabilities ?? [],
          ...(!native ? { bundledProcesses: manifest.bundledProcesses ?? {} } : {}),
          dependencies: manifest.dependencies ?? [],
          archive: path.basename(archive),
          sha256: hash,
          ...(signaturePayload
            ? {
                signature: {
                  algorithm: signaturePayload.algorithm,
                  publicKey: signaturePayload.publicKey,
                  signature: signaturePayload.signature,
                  signedAt: signaturePayload.signedAt,
                },
              }
            : {}),
        },
        null,
        2
      )}\n`
    );
    await onStaged?.(staging);
    return {
      archive,
      sha256: hash,
      manifestSha256,
      signed: Boolean(signaturePayload),
      signature: signaturePayload && {
        algorithm: signaturePayload.algorithm,
        publicKey: signaturePayload.publicKey,
        signature: signaturePayload.signature,
        signedAt: signaturePayload.signedAt,
      },
    };
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}
export async function packNativePlugin(rootPath = process.cwd()) {
  await validateNativePlugin(rootPath, { checkEntryFiles: false });
  return packPlugin(rootPath);
}
