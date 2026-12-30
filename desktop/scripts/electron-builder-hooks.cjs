const fs = require('node:fs/promises');
const path = require('node:path');
const { builtinApps } = require('../../scripts/stage-builtin-native.cjs');

// Each process loads its runtime from the executable directory. The screenshot
// process also loads ONNX Runtime, which imports both MSVCP libraries.
const arm64RuntimeFiles = [
  'vcruntime140.dll',
  'resources/vcruntime140.dll',
  'resources/desktop-widgets/bin/vcruntime140.dll',
  'resources/screenshot-native/bin/vcruntime140.dll',
  'resources/screenshot-native/bin/msvcp140.dll',
  'resources/screenshot-native/bin/msvcp140_1.dll',
];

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

async function checkWindowsBinary(file, arch) {
  const handle = await fs.open(file, 'r');
  try {
    const dos = Buffer.alloc(64);
    const pe = Buffer.alloc(6);
    await handle.read(dos, 0, dos.length, 0);
    await handle.read(pe, 0, pe.length, dos.readUInt32LE(0x3c));
    const machine = arch === 'arm64' ? 0xaa64 : 0x8664;
    if (
      dos.readUInt16LE(0) !== 0x5a4d ||
      pe.readUInt32LE(0) !== 0x4550 ||
      pe.readUInt16LE(4) !== machine
    ) {
      throw new Error(`Expected a Windows ${arch} binary: ${file}`);
    }
  } finally {
    await handle.close();
  }
}

async function afterPack({ electronPlatformName, appOutDir, arch }) {
  if (electronPlatformName !== 'win32') return;
  const target = require('electron-builder').Arch[arch];
  if (target !== 'x64' && target !== 'arm64') throw new Error('Unsupported Windows arch: ' + arch);
  const resources = path.join(appOutDir, 'resources');
  const required = [
    'guyantools-terminal-broker.exe',
    `app.asar.unpacked/node_modules/@guyantools/core/multi-platform-core.win32-${target}-msvc.node`,
    ...Object.entries(builtinApps).flatMap(([name, { files, entry }]) =>
      [...files, entry].map((file) => name + '/' + file)
    ),
  ];
  for (const file of required) {
    const stat = await fs.stat(path.join(resources, file));
    if (!stat.isFile() || stat.size === 0) throw new Error('Invalid packaged resource: ' + file);
    if (/\.(exe|node)$/.test(file)) await checkWindowsBinary(path.join(resources, file), target);
  }
  await checkWindowsBinary(path.join(appOutDir, 'GuYanTools.exe'), target);
  if (target === 'arm64') {
    for (const file of arm64RuntimeFiles)
      await checkWindowsBinary(path.join(appOutDir, file), target);
  }
  await checkDesktopResources(appOutDir);
}

module.exports = { afterPack, checkDesktopResources, copyBuiltinPrograms, arm64RuntimeFiles };
