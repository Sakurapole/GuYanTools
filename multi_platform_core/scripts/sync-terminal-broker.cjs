const fs = require('node:fs');
const path = require('node:path');

const flavor = process.argv[2] === 'release' ? 'release' : 'debug';
if (process.platform !== 'win32') process.exit(0);

const coreRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(coreRoot, '..');
const { nativeResources } = require('../../scripts/stage-builtin-native.cjs');
const source = path.join(
  path.resolve(process.env.CARGO_TARGET_DIR || path.join(coreRoot, 'target')),
  process.env.CARGO_BUILD_TARGET || '',
  flavor,
  'guyantools_terminal_broker.exe'
);
const target = path.join(workspaceRoot, nativeResources, 'guyantools-terminal-broker.exe');

if (!fs.existsSync(source)) {
  throw new Error(`Terminal broker was not built: ${source}`);
}
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.copyFileSync(source, target);
console.log(`Synced ${flavor} terminal broker to ${target}`);
