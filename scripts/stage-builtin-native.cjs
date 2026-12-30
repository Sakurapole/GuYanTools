const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');

// Keep cross-compiled programs away from the resources used by a running x64 app.
const windowsArch = process.env.CARGO_BUILD_TARGET === 'aarch64-pc-windows-msvc' ? 'arm64' : 'x64';
const nativeResources =
  windowsArch === 'arm64' ? 'desktop/.vite/package/win32-arm64' : 'desktop/resources';

const builtinApps = {
  'desktop-widgets': {
    files: ['guyantools.plugin.json', 'windows.manifest'],
    entry: 'bin/desktop-widgets.exe',
  },
  'screenshot-native': {
    files: ['guyantools.plugin.json', 'THIRD_PARTY_NOTICES.md'],
    entry: 'bin/screenshot-native.exe',
  },
};

async function stageExecutable(sourceFile, destination, cacheRoot) {
  const existing = await fs.lstat(destination).catch((error) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (existing && !existing.isFile()) throw new Error('BUILTIN_NATIVE_ENTRY_INVALID');
  if (existing && existing.size === (await fs.stat(sourceFile)).size) {
    const [before, after] = await Promise.all([fs.readFile(destination), fs.readFile(sourceFile)]);
    if (before.equals(after)) return;
  }

  const tmp = destination + '.' + process.pid + '.tmp';
  await fs.copyFile(sourceFile, tmp, fs.constants.COPYFILE_EXCL);
  try {
    await fs.rename(tmp, destination);
  } catch (error) {
    try {
      if (!existing || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      // Windows cannot overwrite a loaded executable. Keep the running image
      // outside packaged resources and preserve the canonical launch path.
      await fs.mkdir(cacheRoot, { recursive: true });
      const dir = await fs.mkdtemp(path.join(cacheRoot, 'running-'));
      const previous = path.join(dir, path.basename(destination));
      await fs.rename(destination, previous);
      try {
        await fs.rename(tmp, destination);
      } catch (publishError) {
        await fs.rename(previous, destination);
        throw publishError;
      }
    } finally {
      await fs.unlink(tmp).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      });
    }
  }
}

async function stageBuiltinNative(name) {
  if (process.platform !== 'win32') return;
  const { files, entry } = builtinApps[name];
  const source = path.join(root, 'native_apps', 'apps', name);
  const target = path.join(root, nativeResources, name);
  const cli = path.join(root, 'packages/plugin-cli/dist/index.js');
  const { buildNativePlugin } = await import(pathToFileURL(cli).href);
  // Cargo reports the current artifact. The optional local developer copy may
  // belong to another running instance and must not be used as the build input.
  const { source: binary, manifest } = await buildNativePlugin(source, {
    pluginId: 'guyantools.' + name,
    release: true,
    development: true,
    ...(windowsArch === 'arm64' && {
      // Keep MSVC linker inputs below MAX_PATH and share Slint dependencies.
      targetDir: path.join(root, 'native_apps', 'target'),
      outputRoot: target,
    }),
  });
  if (manifest.nativeUi.entry.win32 !== entry || !(await fs.stat(binary)).size)
    throw new Error('BUILTIN_NATIVE_ENTRY_INVALID: ' + name);
  await fs.mkdir(path.join(target, 'bin'), { recursive: true });
  await stageExecutable(
    binary,
    path.join(target, entry),
    path.join(root, 'desktop', '.cache', name)
  );
  for (const file of files) {
    const dest = path.join(target, file);
    const tmp = dest + '.' + process.pid + '.tmp';
    await fs.copyFile(path.join(source, file), tmp, fs.constants.COPYFILE_EXCL);
    try {
      await fs.rename(tmp, dest);
    } catch (err) {
      await fs.unlink(tmp);
      throw err;
    }
  }
}

module.exports = { builtinApps, stageBuiltinNative, stageExecutable, nativeResources, windowsArch };
