#!/usr/bin/env node
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const pluginRoot = path.join(root, 'desktop', 'resources', 'model-plugins', 'image-enhancement');
const dist = path.join(pluginRoot, 'dist');
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

async function main() {
  const resolvedRoot = path.resolve(pluginRoot);
  if (!resolvedRoot.startsWith(path.resolve(root, 'desktop', 'resources') + path.sep))
    throw new Error('PLUGIN_OUTPUT_PATH_INVALID');
  await fs.rm(dist, { recursive: true, force: true });
  run(['--filter', '@guyantools/plugin-sdk', 'run', 'build']);
  run(['--filter', '@guyantools/plugin-vite', 'run', 'build']);
  run(['--filter', '@guyantools/plugin-cli', 'run', 'build']);
  const cli = path.join(root, 'packages', 'plugin-cli', 'dist', 'index.js');
  const result = spawnSync(process.execPath, [cli, 'build'], {
    cwd: pluginRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    windowsHide: true,
  });
  if (result.status !== 0) throw new Error('PLUGIN_BUILD_FAILED: image-enhancement');
  await fs.access(path.join(dist, 'worker.js'));
  await fs.access(path.join(dist, 'guyantools.plugin.json'));
  console.log('image-enhancement built');
}

function run(args, cwd = root) {
  const result = spawnSync(pnpm, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    windowsHide: true,
  });
  if (result.status !== 0) throw new Error(`PLUGIN_BUILD_COMMAND_FAILED: ${args.join(' ')}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
