#!/usr/bin/env node
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const outputRoot = path.join(root, 'desktop', 'resources', 'knowledge-plugins');
const plugins = ['knowledge-excalidraw', 'knowledge-drawio', 'knowledge-text'];
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

function run(args, cwd = root) {
  const result = spawnSync(pnpm, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    windowsHide: true,
  });
  if (result.status !== 0) throw new Error(`PLUGIN_BUILD_COMMAND_FAILED: ${args.join(' ')}`);
}

function inside(parent, child) {
  const base = path.resolve(parent) + path.sep;
  return path.resolve(child).startsWith(base);
}

async function main() {
  run(['--filter', '@guyantools/plugin-sdk', 'run', 'build']);
  run(['--filter', '@guyantools/plugin-ui', 'run', 'build']);
  run(['--filter', '@guyantools/plugin-vite', 'run', 'build']);
  run(['--filter', '@guyantools/plugin-cli', 'run', 'build']);

  const cli = path.join(root, 'packages', 'plugin-cli', 'dist', 'index.js');
  const resolvedOutputRoot = path.resolve(outputRoot);
  if (!inside(path.join(root, 'desktop', 'resources'), resolvedOutputRoot))
    throw new Error('PLUGIN_OUTPUT_PATH_INVALID');
  await fs.rm(resolvedOutputRoot, { recursive: true, force: true });

  for (const name of plugins) {
    const pluginRoot = path.join(root, 'examples', name);
    const result = spawnSync(process.execPath, [cli, 'build'], {
      cwd: pluginRoot,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      windowsHide: true,
    });
    if (result.status !== 0) throw new Error(`PLUGIN_BUILD_FAILED: ${name}`);
    const output = path.join(resolvedOutputRoot, name);
    await fs.mkdir(output, { recursive: true });
    await fs.cp(path.join(pluginRoot, 'dist'), path.join(output, 'dist'), { recursive: true });
    await fs.copyFile(
      path.join(pluginRoot, 'guyantools.plugin.json'),
      path.join(output, 'guyantools.plugin.json')
    );
  }
  console.log(`knowledge plugins built: ${plugins.join(', ')}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
