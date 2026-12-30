const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Arch, Platform, build } = require('electron-builder');

function findArm64Runtime() {
  const redist = process.env.VCToolsRedistDir;
  if (redist) {
    const dir = path.join(redist, 'arm64', 'Microsoft.VC143.CRT');
    if (fs.existsSync(path.join(dir, 'vcruntime140.dll'))) return dir;
  }
  const vswhere = path.join(
    process.env['ProgramFiles(x86)'],
    'Microsoft Visual Studio/Installer/vswhere.exe'
  );
  if (fs.existsSync(vswhere)) {
    const files = execFileSync(
      vswhere,
      [
        '-utf8',
        '-products',
        '*',
        '-version',
        '[17.0,)',
        '-find',
        'VC/Redist/MSVC/*/arm64/Microsoft.VC*.CRT/vcruntime140.dll',
      ],
      { encoding: 'utf8', windowsHide: true }
    );
    const match = files
      .trim()
      .split(/\r?\n/)
      .find((file) => file && fs.existsSync(file));
    if (match) return path.dirname(match);
  }
  throw new Error('Install the MSVC ARM64 build tools and ARM64 redistributable libraries.');
}

async function main() {
  if (process.platform !== 'win32')
    throw new Error('Build the Windows ARM64 installer on Windows.');
  // Both napi-rs and Cargo read this target. Keep it scoped to this build process.
  process.env.CARGO_BUILD_TARGET = 'aarch64-pc-windows-msvc';
  const { prepare } = require('../../scripts/desktop-build.cjs');
  const { arm64RuntimeFiles } = require('./electron-builder-hooks.cjs');
  const config = require('../electron-builder.config.cjs');
  const runtime = findArm64Runtime();
  config.win.extraFiles = arm64RuntimeFiles.map((to) => ({
    from: path.join(runtime, path.basename(to)),
    to,
  }));
  await prepare('dist');
  await build({
    targets: Platform.WINDOWS.createTarget('nsis', Arch.arm64),
    config,
    publish: 'never',
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
