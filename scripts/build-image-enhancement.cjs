const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..');
const pluginRoot = path.join(repoRoot, 'desktop', 'resources', 'model-plugins', 'image-enhancement');
const cli = path.join(repoRoot, 'packages', 'plugin-cli', 'dist', 'index.js');

function run(command, args) {
  const result = spawnSync(process.execPath, [cli, command, ...args], { cwd: pluginRoot, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('schema', []);
run('build', []);
run('validate', []);
