const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const profile = process.argv[2] === 'release' ? 'release' : 'debug';
const manifest = path.join(root, 'native_apps/apps/screenshot-native/Cargo.toml');
const targetDir = path.join(root, 'native_apps/apps/screenshot-native/target');
const binaryName =
  process.platform === 'win32'
    ? 'guyantools-screenshot-native.exe'
    : 'guyantools-screenshot-native';
const builtBinary = path.join(targetDir, profile, binaryName);
const outputDir = path.join(
  root,
  'desktop/resources/native-plugins/guyantools.screenshot-native/bin'
);
const outputBinary = path.join(outputDir, 'screenshot-native.exe');
const cargoHome =
  process.env.CARGO_HOME || path.join(require('node:os').tmpdir(), 'guyantools-cargo-direct');
const args = ['build', '--manifest-path', manifest, '--locked', '--offline'];
if (profile === 'release') args.push('--release');

const result = spawnSync('cargo.exe', args, {
  cwd: root,
  env: { ...process.env, CARGO_HOME: cargoHome },
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

if (!fs.existsSync(builtBinary))
  throw new Error(`Native screenshot binary missing: ${builtBinary}`);
fs.mkdirSync(outputDir, { recursive: true });
fs.copyFileSync(builtBinary, outputBinary);
console.log(`Synced ${profile} native screenshot binary to ${path.relative(root, outputBinary)}`);
