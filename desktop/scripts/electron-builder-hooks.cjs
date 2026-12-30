const fs = require('node:fs/promises');
const path = require('node:path');
const { builtinApps } = require('../../scripts/stage-builtin-native.cjs');

// Forge's extraResource copies a whole directory. Use the same file list as
// electron-builder so a developer's local plugin or cache cannot hitch a ride.
async function copyBuiltinPrograms({ buildPath, platform }) {
  if (platform !== 'win32') return;
  for (const [name, { files, entry }] of Object.entries(builtinApps)) {
    for (const file of [...files, entry]) {
      const to = path.join(path.dirname(buildPath), name, file);
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(path.join(__dirname, '../resources', name, file), to);
    }
  }
}

// Both Windows packagers stage plugin manifests as external resources. Check
// the assembled output, including nested plugins, without a list of example IDs.
async function checkDesktopResources(appOutDir) {
  const resources = path.join(appOutDir, 'resources');
  for (const relative of await fs.readdir(resources, { recursive: true })) {
    const name = path.basename(relative).toLowerCase();
    if (name === 'desktop-plugins' || name === 'native-plugins')
      throw new Error('Unexpected bundled plugin directory: ' + relative);
    if (name !== 'guyantools.plugin.json') continue;
    const manifest = JSON.parse(await fs.readFile(path.join(resources, relative), 'utf8'));
    if (manifest.contributes?.desktopWidgets?.length)
      throw new Error('Desktop plugins must be distributed separately: ' + relative);
  }
}

async function afterPack({ electronPlatformName, appOutDir }) {
  if (electronPlatformName !== 'win32') return;
  const resources = path.join(appOutDir, 'resources');
  const required = [
    'guyantools-terminal-broker.exe',
    'app.asar.unpacked/node_modules/@guyantools/core/multi-platform-core.win32-x64-msvc.node',
    ...Object.entries(builtinApps).flatMap(([name, { files, entry }]) =>
      [...files, entry].map((file) => name + '/' + file)
    ),
  ];
  for (const file of required) {
    const stat = await fs.stat(path.join(resources, file));
    if (!stat.isFile() || stat.size === 0) throw new Error('Invalid packaged resource: ' + file);
  }
  await checkDesktopResources(appOutDir);
}

module.exports = { afterPack, checkDesktopResources, copyBuiltinPrograms };
