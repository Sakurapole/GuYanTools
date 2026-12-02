const fs = require('node:fs');
const path = require('node:path');

const flavor = process.argv[2] === 'release' ? 'release' : 'debug';
if (process.platform !== 'win32') process.exit(0);

const coreRoot = path.resolve(__dirname, '..');
const workspaceRoot = path.resolve(coreRoot, '..');
const source = path.join(coreRoot, 'target', flavor, 'guyantools_terminal_broker.exe');
const target = path.join(workspaceRoot, 'desktop', 'resources', 'guyantools-terminal-broker.exe');

if (!fs.existsSync(source)) {
  throw new Error(`Terminal broker was not built: ${source}`);
}
fs.copyFileSync(source, target);
console.log(`Synced ${flavor} terminal broker to ${target}`);