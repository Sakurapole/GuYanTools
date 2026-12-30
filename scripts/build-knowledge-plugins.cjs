const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const plugins = ['knowledge-excalidraw', 'knowledge-drawio', 'knowledge-text'];

async function main() {
  if (!process.argv.includes('--prepared')) await require('./desktop-build.cjs').prepare('tools');
  const cli = path.join(root, 'packages', 'plugin-cli', 'dist', 'index.js');

  for (const name of plugins) {
    const pluginRoot = path.join(root, 'examples', name);
    const result = spawnSync(process.execPath, [cli, 'build'], {
      cwd: pluginRoot,
      stdio: 'inherit',
    });
    if (result.status !== 0) throw new Error('PLUGIN_BUILD_FAILED: ' + name);
    const output = path.join(root, 'desktop', 'resources', 'knowledge-plugins', name);
    const resolvedRoot = path.resolve(root, 'desktop', 'resources', 'knowledge-plugins');
    const resolvedOutput = path.resolve(output);
    if (!resolvedOutput.startsWith(resolvedRoot + path.sep)) throw new Error('PLUGIN_OUTPUT_PATH_INVALID');
    await fs.rm(output, { recursive: true, force: true });
    await fs.mkdir(output, { recursive: true });
    await fs.cp(path.join(pluginRoot, 'dist'), path.join(output, 'dist'), { recursive: true });
    await fs.copyFile(path.join(pluginRoot, 'guyantools.plugin.json'), path.join(output, 'guyantools.plugin.json'));
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
