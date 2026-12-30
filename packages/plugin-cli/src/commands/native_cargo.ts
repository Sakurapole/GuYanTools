import fs from 'node:fs/promises';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
  checkNativePath,
  nativeAppsRoot,
  validateNativePlugin,
  type NativeManifest,
} from './native.js';

export function cargoEnv(backend: string) {
  const env = process.env;
  if (backend !== 'gpui' || process.platform !== 'win32' || env.GPUI_FXC_PATH) return env;

  // Respect GPUI's PATH lookup before falling back to a non-default Windows SDK drive.
  const options = { windowsHide: true, encoding: 'utf8' as const };
  if (spawnSync('where.exe', ['fxc.exe'], options).status === 0) return env;
  const key = 'HKLM\\SOFTWARE\\Microsoft\\Windows Kits\\Installed Roots';
  const query = spawnSync('reg.exe', ['query', key, '/v', 'KitsRoot10'], options);
  if (query.status !== 0) return env;
  const kits = query.stdout.match(/^\s*KitsRoot10\s+REG_SZ\s+(.+)$/im)?.[1].trim();
  if (!kits) return env;
  const bin = path.join(kits, 'bin');
  try {
    const versions = readdirSync(bin)
      .filter((name) => /^\d+(\.\d+){3}$/.test(name))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const version of versions) {
      const compiler = path.join(bin, version, 'x64', 'fxc.exe');
      if (statSync(compiler, { throwIfNoEntry: false })?.isFile()) {
        return { ...env, GPUI_FXC_PATH: compiler };
      }
    }
  } catch {
    // A stale SDK registration should not disable GPUI's own default lookup.
  }
  return env;
}

function platformEntry(manifest: NativeManifest) {
  const entry = manifest.nativeUi.entry[process.platform];
  if (!entry) throw new Error('PLUGIN_NATIVE_PLATFORM_UNSUPPORTED: ' + process.platform);
  return entry;
}

async function cargo(
  root: string,
  manifest: NativeManifest,
  operation: 'run' | 'test' | 'build',
  release = false,
  target = path.join(root, 'target')
) {
  const entry = platformEntry(manifest);
  const targetDir = path.resolve(process.env.CARGO_TARGET_DIR || target);
  const args = [
    operation,
    '--manifest-path',
    path.join(root, 'Cargo.toml'),
    '--target-dir',
    targetDir,
    '--locked',
  ];
  if (release) args.push('--release');
  if (operation === 'build') args.push('--message-format=json-render-diagnostics');
  if (operation === 'run') args.push('--', '--preview');
  const child = spawn('cargo', args, {
    cwd: root,
    windowsHide: true,
    shell: false,
    env: cargoEnv(manifest.nativeUi.backend),
    stdio: ['ignore', operation === 'build' ? 'pipe' : 'inherit', 'inherit'],
  });
  const binaries: string[] = [];
  if (child.stdout) {
    // The actual Cargo binary can differ from the manifest filename or plugin id.
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const artifact = JSON.parse(line);
        if (
          artifact.reason === 'compiler-artifact' &&
          artifact.executable &&
          artifact.target?.kind?.includes('bin') &&
          path.resolve(artifact.manifest_path) === path.join(root, 'Cargo.toml')
        )
          binaries.push(artifact.executable);
      } catch {
        console.error(line);
      }
    });
  }
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) =>
      code === 0
        ? resolve()
        : reject(new Error('PLUGIN_NATIVE_CARGO_FAILED: ' + operation + ' (' + code + ')'))
    );
  });
  if (operation === 'build' && binaries.length !== 1)
    throw new Error('PLUGIN_NATIVE_BINARY_INVALID: expected one Cargo binary');
  return { entry, targetDir, source: binaries[0] };
}

export async function runNativePlugin(rootPath: string, command: 'test' | 'preview') {
  const root = path.resolve(rootPath);
  const manifest = await validateNativePlugin(root, { checkEntryFiles: false });
  await cargo(root, manifest, command === 'test' ? 'test' : 'run');
}

export async function testNativePlugin(rootPath = process.cwd()) {
  return runNativePlugin(rootPath, 'test');
}

export async function buildNativePlugin(
  rootPath = process.cwd(),
  options: {
    release?: boolean;
    development?: boolean;
    pluginId?: string;
    targetDir?: string;
    outputRoot?: string;
  } = {}
) {
  const root = path.resolve(rootPath);
  const manifest = await validateNativePlugin(root, { checkEntryFiles: false });
  if (options.pluginId && manifest.id !== options.pluginId)
    throw new Error('PLUGIN_NATIVE_DEV_ID_CHANGED');
  const release = options.release === true;
  const { entry, targetDir, source } = await cargo(
    root,
    manifest,
    'build',
    release,
    options.targetDir
  );
  const outputRoot = options.outputRoot ? path.resolve(options.outputRoot) : root;
  await checkNativePath(outputRoot, entry, false);
  const binary = path.join(outputRoot, entry);
  await fs.mkdir(path.dirname(binary), { recursive: true });
  if (options.development) {
    // Keep an installable entry even before first registration. Never overwrite a live EXE.
    await fs
      .copyFile(source, binary, fs.constants.COPYFILE_EXCL)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
  } else {
    await fs.copyFile(source, binary);
  }
  return { manifest, binary, targetDir, source, release };
}

export async function discoverNativePluginRoots(rootPath = nativeAppsRoot()) {
  const root = path.resolve(rootPath);
  const entries = await fs.readdir(root, { withFileTypes: true });
  const projects: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const project = path.join(root, entry.name);
    try {
      const files = await Promise.all([
        fs.lstat(path.join(project, 'guyantools.plugin.json')),
        fs.lstat(path.join(project, 'Cargo.toml')),
      ]);
      if (files.every((file) => file.isFile())) projects.push(project);
    } catch (error) {
      // Ignore non-plugin directories, but never hide access or filesystem failures.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return projects.sort((a, b) => a.localeCompare(b));
}

export async function buildAllNativePlugins(
  rootPath = nativeAppsRoot(),
  options: { release?: boolean } = {}
) {
  const root = path.resolve(rootPath);
  const projects = await discoverNativePluginRoots(root);
  if (!projects.length) throw new Error('PLUGIN_NATIVE_PROJECTS_NOT_FOUND: ' + root);
  // Cargo can reuse dependencies between independent apps. A custom collection owns its cache.
  const targetDir = path.join(root === nativeAppsRoot() ? path.dirname(root) : root, 'target');
  const results = [];
  for (const [index, project] of projects.entries()) {
    const name = path.basename(project);
    console.error(
      `[${index + 1}/${projects.length}] ${options.release ? 'Release' : 'Debug'} · ${name}`
    );
    try {
      results.push(await buildNativePlugin(project, { release: options.release, targetDir }));
    } catch (error) {
      throw new Error(
        `原生插件 ${name} 编译失败，${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      );
    }
  }
  return { root, release: options.release === true, projects: results };
}
