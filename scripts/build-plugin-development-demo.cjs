const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const pluginRoot = path.join(root, 'examples', 'hello-plugin');
const outputRoot = path.join(root, 'desktop', 'resources', 'plugin-development-demo');
const allowedRoot = path.resolve(root, 'desktop', 'resources');

function run(args, cwd = root) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) throw new Error('PLUGIN_DEMO_BUILD_FAILED: ' + args.join(' '));
}

async function main() {
  run(['run', 'build:ui-vue']);
  run(['--filter', '@guyantools/plugin-sdk', 'run', 'build']);
  run(['--filter', '@guyantools/plugin-vite', 'run', 'build']);
  run(['--filter', '@guyantools/plugin-cli', 'run', 'build']);
  const cli = path.join(root, 'packages', 'plugin-cli', 'dist', 'index.js');
  const built = spawnSync(process.execPath, [cli, 'build'], {
    cwd: pluginRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (built.status !== 0) throw new Error('PLUGIN_DEMO_BUILD_FAILED: hello-plugin');

  const resolvedOutput = path.resolve(outputRoot);
  if (!resolvedOutput.startsWith(allowedRoot + path.sep)) throw new Error('PLUGIN_DEMO_OUTPUT_PATH_INVALID');
  await fs.rm(resolvedOutput, { recursive: true, force: true });
  await fs.mkdir(resolvedOutput, { recursive: true });
  await fs.copyFile(path.join(pluginRoot, 'guyantools.plugin.json'), path.join(resolvedOutput, 'guyantools.plugin.json'));
  await fs.cp(path.join(pluginRoot, 'dist'), path.join(resolvedOutput, 'dist'), { recursive: true });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
